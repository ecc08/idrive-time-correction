/* Time correction through the real interposer, the way CarPlay runs it: 1024-frame
 * writes from a thread with a small stack, including short writes and a switch-off.
 * Usage: test_cp_align WORKDIR  (with LD_PRELOAD=libmgu_cp_live.so) */
#define _GNU_SOURCE
#include "carplay_live_filter.h"
#include "eq_snapshot.h"
#include <assert.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct _snd_pcm snd_pcm_t;
typedef struct _snd_pcm_hw_params {int format; unsigned channels, rate; int access;} snd_pcm_hw_params_t;
int snd_pcm_open(snd_pcm_t **, const char *, int, int);
int snd_pcm_hw_params(snd_pcm_t *, snd_pcm_hw_params_t *);
long snd_pcm_writei(snd_pcm_t *, const void *, unsigned long);
int snd_pcm_close(snd_pcm_t *);
void fake_alsa_partial(int);
const int16_t *fake_alsa_last_s16(void);
#define N 96000
static int16_t in[N * 2], out[N * 2];
static char path[512];
static void publish(const MguEqConfig *c, uint32_t rev) {
    unsigned char b[MGU_EQ_SNAPSHOT_MAX_SIZE];
    assert(mgu_eq_snapshot_encode(c, rev, b) == MGU_EQ_SNAP_OK);
    const size_t n = c->align.enabled ? MGU_EQ_SNAPSHOT_V3_SIZE : MGU_EQ_SNAPSHOT_V2_SIZE;
    FILE *f = fopen(path, "wb"); assert(f && fwrite(b, 1, n, f) == n); fclose(f);
    assert(mgu_cp_live_bridge_poll(path) == MGU_EQ_SNAP_OK);
}
static void *audio(void *arg) {
    (void)arg;
    static snd_pcm_hw_params_t hw = {2, 2, 48000, 3};
    snd_pcm_t *pcm = 0;
    assert(snd_pcm_open(&pcm, "smartx:CarPlayMain_CF_48_STEREO", 0, 0) == 0 && snd_pcm_hw_params(pcm, &hw) == 0);
    MguEqConfig c; mgu_eq_defaults(&c); c.enabled = 1; c.align.enabled = 1;
    c.align.low_us[0] = c.align.low_us[1] = 0; c.align.high_us[0] = 3000; c.align.high_us[1] = 2000;
    for (long i = 0, n = 0; i < N; ++n) {
        if (n == 5) publish(&c, 1);
        if (n == 70) { c.enabled = 0; publish(&c, 2); }
        fake_alsa_partial(n % 7 == 6);
        const long want = N - i < 1024 ? N - i : 1024, got = snd_pcm_writei(pcm, in + 2 * i, (unsigned long)want);
        assert(got > 0);
        memcpy(out + 2 * i, fake_alsa_last_s16(), (size_t)got * 4);
        i += got;
    }
    snd_pcm_close(pcm);
    return NULL;
}
int main(int argc, char **argv) {
    assert(argc == 2); snprintf(path, sizeof path, "%s/align.snapshot", argv[1]);
    for (int i = 0; i < N; ++i) in[2 * i] = in[2 * i + 1] = (int16_t)lround(9000 * sin(2 * 3.141592653589793 * 5003 * i / 48000.0));
    pthread_attr_t a; pthread_t t; pthread_attr_init(&a);
    assert(pthread_attr_setstacksize(&a, 128 * 1024) == 0);   /* 32 KiB of it is the filter's thread-local buffer */
    assert(pthread_create(&t, &a, audio, NULL) == 0); pthread_join(t, NULL);
    for (int i = 0; i < 4000; ++i) assert(!memcmp(out + 2 * i, in + 2 * i, 4));                 /* before: untouched */
    /* Reference: the same settings from the start, one uninterrupted run (test_align.c checks that math). */
    static int16_t ref[N * 2]; static MguEqDsp d;
    MguEqConfig c; mgu_eq_defaults(&c); c.enabled = 1; c.align.enabled = 1; c.align.high_us[0] = 3000; c.align.high_us[1] = 2000;
    assert(mgu_eq_init(&d, 48000, 2, &c) == 0);
    for (int i = 0; i < N; i += 1000) assert(mgu_eq_process_s16le(&d, in + 2 * i, ref + 2 * i, 1000) == 0);
    int worst = 0, sides = 0;
    for (int i = 12000; i < 60000; ++i) {
        for (int ch = 0; ch < 2; ++ch) { const int e = abs(out[2 * i + ch] - ref[2 * i + ch]); if (e > worst) worst = e; }
        const int e = abs(out[2 * i] - out[2 * (i - 48) + 1]); if (e > sides) sides = e;        /* left exactly 48 samples after right */
    }
    printf("through the filter: largest difference %d to the reference, %d between the sides (of 9000)\n", worst, sides);
    fflush(stdout); assert(worst <= 1 && sides <= 1);
    for (int i = 85000; i < N; ++i) assert(!memcmp(out + 2 * i, in + 2 * i, 4));                 /* after switch-off: untouched */
    puts("PASS: time correction in the CarPlay filter, short writes, small stack, switch-off");
    return 0;
}
