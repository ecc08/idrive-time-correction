/*
 * DSP snapshot v1/v2 reader (counterpart of native/equalizer-dsp/snapshot.js).
 * Copyright 2026 NamelsMissing contributors. SPDX-License-Identifier: MIT
 */
#define _GNU_SOURCE
#include "eq_snapshot.h"
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

static const char MAGIC[8] = {'M', 'G', 'E', 'Q', 'S', 'N', 'P', '1'};
#define V1_CRC 200
#define V2_CRC 552
#define V3_ALIGN_AT 552   /* f64 crossover, f64 low L, low R, high L, high R, u32 reserved, u32 CRC */
#define V3_CRC 596
#define V2_BANDS_AT 40
#define V2_BAND_SIZE 32

uint32_t mgu_eq_crc32(const unsigned char *data, size_t len) {
    uint32_t c = 0xFFFFFFFFu;
    for (size_t i = 0; i < len; ++i) {
        c ^= data[i];
        for (int k = 0; k < 8; ++k) c = (c & 1u) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
    }
    return c ^ 0xFFFFFFFFu;
}
static uint32_t get_u32(const unsigned char *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
static void put_u32(unsigned char *p, uint32_t v) {
    for (int i = 0; i < 4; ++i) p[i] = (unsigned char)(v >> (8 * i));
}
static double get_f64(const unsigned char *p) {
    uint64_t bits = 0;
    for (int i = 7; i >= 0; --i) bits = bits << 8 | p[i];
    double v;
    memcpy(&v, &bits, sizeof v);
    return v;
}
static void put_f64(unsigned char *p, double v) {
    uint64_t bits;
    memcpy(&bits, &v, sizeof bits);
    for (int i = 0; i < 8; ++i) p[i] = (unsigned char)(bits >> (8 * i));
}

int mgu_eq_snapshot_parse(const unsigned char *data, size_t len, MguEqSnapshot *out) {
    if (!data || !out || (len != MGU_EQ_SNAPSHOT_V1_SIZE && len != MGU_EQ_SNAPSHOT_V2_SIZE &&
                          len != MGU_EQ_SNAPSHOT_V3_SIZE)) return MGU_EQ_SNAP_ESIZE;
    const uint32_t layout = len == MGU_EQ_SNAPSHOT_V1_SIZE ? 1 : len == MGU_EQ_SNAPSHOT_V2_SIZE ? 2 : 3;
    const size_t crc_at = layout == 1 ? V1_CRC : layout == 2 ? V2_CRC : V3_CRC;
    if (memcmp(data, MAGIC, 8) || get_u32(data + 8) != layout ||
        get_u32(data + 12) != len) return MGU_EQ_SNAP_ELAYOUT;
    if (get_u32(data + crc_at) != mgu_eq_crc32(data, crc_at)) return MGU_EQ_SNAP_ECRC;
    const uint32_t flags = get_u32(data + 20);
    if (flags & ~3u) return MGU_EQ_SNAP_EFLAGS;
    MguEqSnapshot s;
    memset(&s, 0, sizeof s);
    s.revision = get_u32(data + 16);
    s.config.enabled = (flags & 1u) ? 1 : 0;
    s.config.auto_headroom = (flags & 2u) ? 1 : 0;
    s.config.preamp_db = get_f64(data + 24);
    if (layout == 1) {
        s.config.band_count = 7;
        for (int i = 0; i < 7; ++i) {
            const unsigned char *b = data + 32 + i * 24;
            s.config.bands[i].frequency_hz = get_f64(b);
            s.config.bands[i].gain_db = get_f64(b + 8);
            s.config.bands[i].q = get_f64(b + 16);
            s.config.bands[i].type = MGU_EQ_PEAK;
        }
    } else {
        const uint32_t count = get_u32(data + 32);
        if (count < 1 || count > MGU_EQ_MAX_BANDS || get_u32(data + 36)) return MGU_EQ_SNAP_ECONFIG;
        s.config.band_count = count;
        for (uint32_t i = 0; i < MGU_EQ_MAX_BANDS; ++i) {
            const unsigned char *b = data + V2_BANDS_AT + i * V2_BAND_SIZE;
            if (i >= count) {                     /* unused slots must be zero */
                for (int k = 0; k < V2_BAND_SIZE; ++k) if (b[k]) return MGU_EQ_SNAP_ECONFIG;
                continue;
            }
            if (get_u32(b + 28)) return MGU_EQ_SNAP_ECONFIG;
            s.config.bands[i].frequency_hz = get_f64(b);
            s.config.bands[i].gain_db = get_f64(b + 8);
            s.config.bands[i].q = get_f64(b + 16);
            s.config.bands[i].type = (int)get_u32(b + 24);
        }
    }
    if (layout == 3) {
        const unsigned char *a = data + V3_ALIGN_AT;
        if (get_u32(a + 40)) return MGU_EQ_SNAP_ECONFIG;
        s.config.align.enabled = 1;
        s.config.align.crossover_hz = get_f64(a);
        for (int ch = 0; ch < 2; ++ch) {
            s.config.align.low_us[ch] = get_f64(a + 8 + 8 * ch);
            s.config.align.high_us[ch] = get_f64(a + 24 + 8 * ch);
        }
    }
    /* Same limits as core.js; every band is far below Nyquist at 44.1 kHz and up. */
    if (!mgu_eq_valid(&s.config, 44100)) return MGU_EQ_SNAP_ECONFIG;
    *out = s;
    return MGU_EQ_SNAP_OK;
}

int mgu_eq_snapshot_encode(const MguEqConfig *config, uint32_t revision, unsigned char *out) {
    if (!config || !out || !mgu_eq_valid(config, 44100)) return MGU_EQ_SNAP_ECONFIG;
    const int v3 = config->align.enabled;
    const uint32_t size = v3 ? MGU_EQ_SNAPSHOT_V3_SIZE : MGU_EQ_SNAPSHOT_V2_SIZE, crc_at = v3 ? V3_CRC : V2_CRC;
    memset(out, 0, size);
    memcpy(out, MAGIC, 8);
    put_u32(out + 8, v3 ? 3 : 2);
    put_u32(out + 12, size);
    put_u32(out + 16, revision);
    put_u32(out + 20, (config->enabled ? 1u : 0u) | (config->auto_headroom ? 2u : 0u));
    put_f64(out + 24, config->preamp_db);
    put_u32(out + 32, config->band_count);
    for (unsigned i = 0; i < config->band_count; ++i) {
        unsigned char *b = out + V2_BANDS_AT + i * V2_BAND_SIZE;
        put_f64(b, config->bands[i].frequency_hz);
        put_f64(b + 8, config->bands[i].gain_db);
        put_f64(b + 16, config->bands[i].q);
        put_u32(b + 24, (uint32_t)config->bands[i].type);
    }
    if (v3) {
        put_f64(out + V3_ALIGN_AT, config->align.crossover_hz);
        for (int ch = 0; ch < 2; ++ch) {
            put_f64(out + V3_ALIGN_AT + 8 + 8 * ch, config->align.low_us[ch]);
            put_f64(out + V3_ALIGN_AT + 24 + 8 * ch, config->align.high_us[ch]);
        }
    }
    put_u32(out + crc_at, mgu_eq_crc32(out, crc_at));
    return MGU_EQ_SNAP_OK;
}

int mgu_eq_snapshot_read(const char *path, MguEqSnapshot *out) {
    if (!path || !out) return MGU_EQ_SNAP_EIO;
    const int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return errno == ENOENT ? MGU_EQ_SNAP_ENOENT : MGU_EQ_SNAP_EIO;
    unsigned char buf[MGU_EQ_SNAPSHOT_MAX_SIZE + 1];
    struct stat st;
    int rc = MGU_EQ_SNAP_EIO;
    /* Raw syscall: glibc 2.27 on the MGU exports no fstat symbol (only __fxstat). */
    if (syscall(SYS_fstat, fd, &st) == 0 && S_ISREG(st.st_mode)) {
        if (st.st_size != MGU_EQ_SNAPSHOT_V1_SIZE && st.st_size != MGU_EQ_SNAPSHOT_V2_SIZE &&
            st.st_size != MGU_EQ_SNAPSHOT_V3_SIZE) rc = MGU_EQ_SNAP_ESIZE;
        else {
            size_t got = 0;
            while (got < sizeof buf) {
                const ssize_t n = read(fd, buf + got, sizeof buf - got);
                if (n < 0 && errno == EINTR) continue;
                if (n <= 0) break;
                got += (size_t)n;
            }
            rc = mgu_eq_snapshot_parse(buf, got, out);
        }
    }
    close(fd);
    return rc;
}
