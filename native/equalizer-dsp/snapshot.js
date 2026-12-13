'use strict';
// Versioned binary DSP snapshot for native consumers (CarPlay live filter).
// The Node service writes it atomically; a native bridge thread polls and
// validates it outside the audio callback. Little endian.
//
// Layout v2 (written since service 0.3.0), 556 bytes:
//   0  char[8] magic "MGEQSNP1"
//   8  u32 layout (2)
//  12  u32 total size (556)
//  16  u32 revision (service revision, low 32 bits)
//  20  u32 flags: bit0 enabled, bit1 autoHeadroom; other bits must be 0
//  24  f64 preampDb
//  32  u32 band count (1..16)
//  36  u32 reserved (0)
//  40  16 x { f64 frequencyHz, f64 gainDb, f64 q, u32 type (0 peak, 1 low shelf,
//             2 high shelf), u32 reserved 0 }; slots >= count are all zero
// 552  u32 CRC-32 (IEEE) over bytes 0..551
//
// Layout v3 (service 0.5.0, only while time correction is on), 600 bytes: v2 up to
// 552 (u32 layout 3, u32 size 600), then
// 552  f64 crossoverHz, f64 low L, low R, high L, high R (microseconds)
// 592  u32 reserved (0)
// 596  u32 CRC-32 over bytes 0..595
//
// Layout v1 (service <= 0.2.3, still decoded), 204 bytes: same header up to 24,
//  32  7 x { f64 frequencyHz, f64 gainDb, f64 q } (peaking), 200 u32 CRC-32.
const fs = require('fs');
const path = require('path');
const Core = require('./core');

const MAGIC = 'MGEQSNP1';
const LAYOUT = 2;
const SIZE = 556;
const CRC_OFFSET = 552;
const V3_SIZE = 600;
const V3_CRC_OFFSET = 596;
const V1_SIZE = 204;
const V1_CRC_OFFSET = 200;
const FILE_NAME = 'carplay.snapshot';

const TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
function crc32(buf, start, end) {
    let c = 0xFFFFFFFF;
    for (let i = start; i < end; i++) c = TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function header(b, layout, size, v, revision) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid snapshot revision');
    b.write(MAGIC, 0, 8, 'latin1');
    b.writeUInt32LE(layout, 8);
    b.writeUInt32LE(size, 12);
    b.writeUInt32LE(revision % 0x100000000, 16);
    b.writeUInt32LE((v.enabled ? 1 : 0) | (v.autoHeadroom ? 2 : 0), 20);
    b.writeDoubleLE(v.preampDb, 24);
}
function encode(config, revision) {
    const v = Core.effective(Core.validate(config)), v3 = !!(v.align && v.align.enabled), size = v3 ? V3_SIZE : SIZE, b = Buffer.alloc(size);
    header(b, v3 ? 3 : LAYOUT, size, v, revision);
    b.writeUInt32LE(v.bands.length, 32);
    v.bands.forEach((band, i) => {
        const o = 40 + i * 32;
        b.writeDoubleLE(band.frequencyHz, o);
        b.writeDoubleLE(band.gainDb, o + 8);
        b.writeDoubleLE(band.q, o + 16);
        b.writeUInt32LE(Core.TYPES.indexOf(band.type), o + 24);
    });
    if (v3) {
        const d = Core.alignDelays(v.align);
        [v.align.crossoverHz].concat(d.low, d.high).forEach((x, i) => b.writeDoubleLE(x, 552 + i * 8));
    }
    const at = v3 ? V3_CRC_OFFSET : CRC_OFFSET;
    b.writeUInt32LE(crc32(b, 0, at), at);
    return b;
}
// Only for compatibility tests: the format the 0.2.x service wrote.
function encodeV1(config, revision) {
    const v = Core.validate(config), b = Buffer.alloc(V1_SIZE);
    if (v.bands.length !== 7 || v.bands.some((x) => x.type !== 'peak')) throw new Error('Layout v1 holds exactly 7 peaking bands');
    header(b, 1, V1_SIZE, v, revision);
    v.bands.forEach((band, i) => {
        const o = 32 + i * 24;
        b.writeDoubleLE(band.frequencyHz, o); b.writeDoubleLE(band.gainDb, o + 8); b.writeDoubleLE(band.q, o + 16);
    });
    b.writeUInt32LE(crc32(b, 0, V1_CRC_OFFSET), V1_CRC_OFFSET);
    return b;
}

function decode(b) {
    if (!Buffer.isBuffer(b) || (b.length !== SIZE && b.length !== V1_SIZE && b.length !== V3_SIZE)) throw new Error('Invalid snapshot size');
    const v1 = b.length === V1_SIZE, v3 = b.length === V3_SIZE, layout = v1 ? 1 : v3 ? 3 : LAYOUT;
    const crcAt = v1 ? V1_CRC_OFFSET : v3 ? V3_CRC_OFFSET : CRC_OFFSET;
    if (b.toString('latin1', 0, 8) !== MAGIC || b.readUInt32LE(8) !== layout || b.readUInt32LE(12) !== b.length) throw new Error('Unsupported snapshot layout');
    if (b.readUInt32LE(crcAt) !== crc32(b, 0, crcAt)) throw new Error('Snapshot checksum mismatch');
    const flags = b.readUInt32LE(20);
    if (flags & ~3) throw new Error('Unknown snapshot flags');
    const bands = [];
    if (v1) {
        for (let i = 0; i < 7; i++) {
            const o = 32 + i * 24;
            bands.push({ frequencyHz: b.readDoubleLE(o), gainDb: b.readDoubleLE(o + 8), q: b.readDoubleLE(o + 16), type: 'peak' });
        }
    } else {
        const count = b.readUInt32LE(32);
        if (count < 1 || count > Core.MAX_BANDS || b.readUInt32LE(36)) throw new Error('Invalid DSP band count');
        for (let i = 0; i < Core.MAX_BANDS; i++) {
            const o = 40 + i * 32;
            if (i >= count) {
                for (let k = 0; k < 32; k++) if (b[o + k]) throw new Error('Invalid DSP band slot');
                continue;
            }
            const type = Core.TYPES[b.readUInt32LE(o + 24)];
            if (!type || b.readUInt32LE(o + 28)) throw new Error('Invalid DSP band type');
            bands.push({ frequencyHz: b.readDoubleLE(o), gainDb: b.readDoubleLE(o + 8), q: b.readDoubleLE(o + 16), type });
        }
    }
    const config = { enabled: !!(flags & 1), autoHeadroom: !!(flags & 2), preampDb: b.readDoubleLE(24), bands };
    if (v3) {
        if (b.readUInt32LE(592)) throw new Error('Invalid time correction block');
        const [hz, lowL, lowR, highL, highR] = [0, 1, 2, 3, 4].map((i) => b.readDoubleLE(552 + i * 8));
        if (lowL !== lowR) throw new Error('Invalid time correction block');
        // The shared part of the high delays is the subwoofer shift; the sides keep the rest.
        const shared = lowL > 0 ? 0 : Math.max(Math.min(highL, highR), Math.max(highL, highR) - Core.ALIGN_MAX_US);
        config.align = { enabled: true, crossoverHz: hz, leftUs: Math.max(0, highL - shared), rightUs: Math.max(0, highR - shared), subUs: lowL > 0 ? -lowL : shared };
    }
    return { revision: b.readUInt32LE(16), layout, config: Core.validate(config) };
}

// Atomic replace: readers see either the previous or the complete new file.
// mode is applied explicitly because the service runs with umask 007.
function write(dir, config, revision, mode) {
    mode = mode || 0o640;
    const file = path.join(dir, FILE_NAME), tmp = file + '.tmp', data = encode(config, revision);
    const fd = fs.openSync(tmp, 'w', mode);
    try {
        fs.writeFileSync(fd, data);
        fs.fchmodSync(fd, mode);
        fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
    return file;
}

module.exports = { MAGIC, LAYOUT, SIZE, V1_SIZE, V3_SIZE, FILE_NAME, crc32, encode, encodeV1, decode, write };
