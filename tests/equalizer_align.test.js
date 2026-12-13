'use strict';
// Time correction in the DSP service: validation, math shared with the app, PCM path, snapshot v3.
const assert = require('assert');
const Core = require('../native/equalizer-dsp/core');
const Snapshot = require('../native/equalizer-dsp/snapshot');
const Client = require('../kit/runtime/dsp-client');
const withAlign = (a) => Object.assign(Core.defaults(), { enabled: true, align: Object.assign(Core.alignDefaults(), { enabled: true }, a) });
const run = (config, input) => { const p = new Core.Processor(48000, 2, config), out = []; for (let i = 0; i < input.length; i += 4096) out.push(p.process(input.slice(i, i + 4096))); return Buffer.concat(out); };

assert.deepStrictEqual(Core.alignDefaults(), Client.alignDefaults());
assert.strictEqual(Core.validate(Core.defaults()).align, undefined);
for (const bad of [{ leftUs: -1 }, { rightUs: 5001 }, { subUs: -5001 }, { crossoverHz: 39 }, { leftUs: NaN }, { enabled: 1 }])
    assert.throws(() => Core.validate(withAlign(bad)), /time correction/);
for (const a of [{}, { leftUs: 1000 }, { subUs: 2000 }, { subUs: -2000, rightUs: 500 }]) {
    const v = withAlign(a);
    assert.deepStrictEqual(Core.alignDelays(v.align), Client.alignDelays(v.align));
    assert.strictEqual(Core.headroom(v), Client.headroom(v));
    assert.strictEqual(Core.headroom(v), Object.keys(a).length ? -2 : 0);
}
// Everything at zero: bit-exact.
const noise = Buffer.alloc(48000 * 4); for (let i = 0; i < 96000; i++) noise.writeInt16LE(((i * 7919) % 40001) - 20000, i * 2);
assert(run(withAlign({}), noise).equals(noise));
// High tone (5 kHz): left delayed by 48 samples, speakers by 96 more for the subwoofer.
const tone = Buffer.alloc(48000 * 4); for (let i = 0; i < 48000; i++) for (let c = 0; c < 2; c++) tone.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 5003 * i / 48000)), (i * 2 + c) * 2);
const base = run(withAlign({ rightUs: 21 }), tone), moved = run(withAlign({ leftUs: 1000, subUs: 2000, rightUs: 21 }), tone);
for (let i = 20000; i < 40000; i++) {
    assert(Math.abs(moved.readInt16LE((i + 144) * 4) - base.readInt16LE(i * 4)) <= 1);
    assert(Math.abs(moved.readInt16LE((i + 96) * 4 + 2) - base.readInt16LE(i * 4 + 2)) <= 1);
}
// Snapshot: v3 only while switched on.
const v = withAlign({ leftUs: 1000, subUs: 2000, crossoverHz: 90 }), b = Snapshot.encode(v, 9), d = Snapshot.decode(b);
assert.strictEqual(b.length, 600); assert.strictEqual(d.layout, 3); assert.deepStrictEqual(d.config.align, v.align);
const neg = withAlign({ rightUs: 700, subUs: -1500 }); assert.deepStrictEqual(Snapshot.decode(Snapshot.encode(neg, 1)).config.align, neg.align);
b[560] ^= 1; assert.throws(() => Snapshot.decode(b), /checksum/);
v.align.enabled = false; assert.strictEqual(Snapshot.encode(v, 9).length, 556);
// EQ off plays flat but keeps the delays and the stored bands.
const off = withAlign({ leftUs: 1000 }); off.bands[8].gainDb = 6; off.preampDb = -3; off.eq = false;
const flat = withAlign({ leftUs: 1000 });
assert(run(off, noise).equals(run(flat, noise))); assert.strictEqual(Core.validate(off).bands[8].gainDb, 6);
assert(Snapshot.encode(off, 3).equals(Snapshot.encode(flat, 3))); assert.strictEqual(Core.headroom(off), Client.headroom(off));
assert.throws(() => Core.validate(Object.assign({}, off, { eq: 1 })), /Invalid/);
console.log('PASS: time correction service');
