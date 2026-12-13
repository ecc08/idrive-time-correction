/* Time correction: delays, crossover flatness, transitions, snapshot v3. */
#include "eq_dsp.h"
#include "eq_snapshot.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif
#define N 48000
static int16_t in[N * 2], out[N * 2];

static MguEqConfig setup(double lowL, double lowR, double highL, double highR) {
    MguEqConfig c; mgu_eq_defaults(&c);
    c.enabled = 1; c.align.enabled = 1;
    c.align.low_us[0] = lowL; c.align.low_us[1] = lowR;
    c.align.high_us[0] = highL; c.align.high_us[1] = highR;
    return c;
}
static void run(const MguEqConfig *c) {
    MguEqDsp d; assert(mgu_eq_init(&d, 48000, 2, c) == 0);
    for (unsigned i = 0; i < N; i += 1024) {
        const unsigned n = N - i < 1024 ? N - i : 1024;
        assert(mgu_eq_process_s16le(&d, in + 2 * i, out + 2 * i, n) == 0);
    }
}
static void sine(double hz, double amp) {
    for (int i = 0; i < N; ++i) in[2 * i] = in[2 * i + 1] = (int16_t)lround(amp * 32767 * sin(2 * M_PI * hz * i / 48000));
}
/* Amplitude (dB re input) and phase over the last half second. */
static double level(int ch, double hz, double amp, double *phase) {
    double s = 0, c = 0;
    for (int i = N / 2; i < N; ++i) { const double w = 2 * M_PI * hz * i / 48000; s += out[2 * i + ch] * sin(w); c += out[2 * i + ch] * cos(w); }
    if (phase) *phase = atan2(c, s);
    return 20 * log10(hypot(s, c) * 2 / (N / 2) / (amp * 32767));
}
int main(void) {
    /* Pure delay: 1 ms left, 2.5 ms right, bit-exact. */
    srand(1);
    for (int i = 0; i < 2 * N; ++i) in[i] = (int16_t)(rand() % 60000 - 30000);
    MguEqConfig c = setup(1000, 2500, 1000, 2500);
    run(&c);
    for (int i = 0; i < N; ++i) {
        assert(out[2 * i] == (i < 48 ? 0 : in[2 * (i - 48)]));
        assert(out[2 * i + 1] == (i < 120 ? 0 : in[2 * (i - 120) + 1]));
    }
    /* Split with (almost) equal delays adds back to flat; -2 dB is the safety headroom. */
    c = setup(5, 5, 0, 0);
    double worst = 0;
    for (double step = 20; step < 18000; step *= 1.25) {
        const double hz = 2 * round(step / 2);   /* whole cycles in the half-second window */
        sine(hz, 0.5); run(&c);
        const double db = level(0, hz, 0.5, NULL) + MGU_ALIGN_HEADROOM_DB;
        if (fabs(db) > worst) worst = fabs(db);
    }
    printf("crossover sum: worst deviation %.3f dB\n", worst); assert(worst < 0.01);
    /* Only highs delayed by 4 ms: compare against zero delay split. */
    MguEqConfig ref = setup(0, 5, 0, 0), hi = setup(0, 0, 4000, 4000);
    const double hz[] = {26, 1010}, want[] = {0, 4.0};
    for (int k = 0; k < 2; ++k) {
        double p0, p1; sine(hz[k], 0.5);
        run(&ref); level(0, hz[k], 0.5, &p0); run(&hi); const double db = level(0, hz[k], 0.5, &p1);
        double cyc = fmod((p0 - p1) / (2 * M_PI) + 8, 1.0); if (cyc > 0.9) cyc -= 1;
        const double turns = want[k] * hz[k] / 1000, expect = turns - floor(turns);
        printf("%g Hz: delay %.3f cycles (expected %.3f), level %.2f dB\n", hz[k], cyc, expect, db + 2);
        assert(fabs(cyc - expect) < 0.02 && fabs(db + 2) < 0.3);
    }
    /* Changing delays while playing must not click: step between samples stays sine-like. */
    MguEqDsp d; MguEqConfig off; mgu_eq_defaults(&off);
    assert(mgu_eq_init(&d, 48000, 2, &off) == 0); sine(100, 0.5);
    const MguEqConfig steps[] = {setup(0, 0, 4000, 4000), setup(3000, 0, 0, 1000), setup(0, 9000, 0, 9000), off};
    for (unsigned i = 0, n = 0; i + 1024 <= N; i += 1024, ++n) {
        if (n % 6 == 3 && n / 6 < 4) assert(mgu_eq_configure(&d, &steps[n / 6]) == 0);
        assert(mgu_eq_process_s16le(&d, in + 2 * i, out + 2 * i, 1024) == 0);
    }
    int step = 0; for (int i = 1; i < 45000; ++i) for (int ch = 0; ch < 2; ++ch) { const int v = abs(out[2 * i + ch] - out[2 * (i - 1) + ch]); if (v > step) step = v; }
    printf("largest sample step while changing delays: %d (plain sine: 215)\n", step); assert(step < 450);
    /* Limits */
    c = setup(10001, 0, 0, 0); assert(!mgu_eq_valid(&c, 48000));
    c = setup(-1, 0, 0, 0); assert(!mgu_eq_valid(&c, 48000));
    c = setup(NAN, 0, 0, 0); assert(!mgu_eq_valid(&c, 48000));
    c = setup(0, 0, 10000, 10000); assert(mgu_eq_valid(&c, 96000)); assert(mgu_eq_init(&d, 96000, 2, &c) == 0);
    c.align.crossover_hz = 300; assert(!mgu_eq_valid(&c, 48000));
    /* Snapshot v3 round trip, corruption, and v2 when off */
    unsigned char b[MGU_EQ_SNAPSHOT_MAX_SIZE]; MguEqSnapshot s;
    c = setup(100, 200, 300, 400); c.align.crossover_hz = 90;
    assert(mgu_eq_snapshot_encode(&c, 7, b) == 0 && b[8] == 3);
    assert(mgu_eq_snapshot_parse(b, MGU_EQ_SNAPSHOT_V3_SIZE, &s) == 0 && s.revision == 7);
    assert(memcmp(&s.config.align, &c.align, sizeof c.align) == 0);
    b[560] ^= 1; assert(mgu_eq_snapshot_parse(b, MGU_EQ_SNAPSHOT_V3_SIZE, &s) == MGU_EQ_SNAP_ECRC);
    c.align.enabled = 0; assert(mgu_eq_snapshot_encode(&c, 7, b) == 0 && b[8] == 2);
    assert(mgu_eq_snapshot_parse(b, MGU_EQ_SNAPSHOT_V2_SIZE, &s) == 0 && !s.config.align.enabled);
    puts("PASS: time correction");
    return 0;
}
