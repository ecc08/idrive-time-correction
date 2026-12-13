'use strict';
const G = require('./kit/gauges');
const DSP = require('./kit/dsp-client');
const Dist = require('./distances');

const WHITE = '#eef3fc', DIM = '#909eaf', AMBER = '#ffbd69';
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
function fit(r, text, width, size) {
    let s = String(text); if (r.textWidth(s, size) <= width) return s;
    while (s.length && r.textWidth(s + '…', size) > width) s = s.slice(0, -1);
    return s + '…';
}
// Pages: 0 Time, 1 CarPlay, 2 Diagnostics.
function draw(r, t, s, a) {
    const BLUE = t.accent2 || '#7bc6ff';
    r.clear('#050910');
    const targets = [], focusTargets = [];
    const target = (key, x, y, w, h, act, focus) => {
        const q = { key, x, y, w, h, act, run: () => { if (!s.busy) return act(x + w / 2, y + h / 2); } };
        targets.push(q); if (focus !== false) focusTargets.push(q);
    };
    const text = (v, x, y, size, color, options) => r.text(String(v), x, y, size || 25, color || WHITE, options);
    function button(key, x, y, w, label, fn, on) {
        r.roundRect(x, y, w, 52, 12, on ? '#25527a' : '#192330');
        r.strokeRoundRect(x, y, w, 52, 12, 1, on ? BLUE : '#334053');
        text(fit(r, label, w - 28, 22), x + w / 2, y + 34, 22, WHITE, { align: 'center' });
        target(key, x, y, w, 52, fn);
    }
    function panel(x, y, w, h) { r.roundRect(x, y, w, h, 18, '#0e1724'); r.strokeRoundRect(x, y, w, h, 18, 1, '#202d3f'); }
    if (s.page === 0) {
        const a0 = Object.assign(DSP.alignDefaults(), s.dspConfig.align), cp = s.dspStatus && s.dspStatus.carplay;
        const filter = !!(cp && cp.phase === 'active'), on = a0.enabled && s.dspConfig.enabled, running = on && filter;
        const inch = (us) => (Math.abs(us) * 0.0135).toFixed(1) + ' in', num = (us) => (us / 1000).toFixed(2);
        // ---- Status: one line that says what is heard now; tapping a problem leads to its tab ----
        const tripped = cp && cp.autoOffAt && !cp.enabled;
        const state = !s.dspOnline ? ['The audio service is not answering', 2] : tripped ? ['Safety check disconnected the app on ' + cp.autoOffAt.slice(0, 10) + ': ' + cp.reason.replace('Switched off automatically: ', ''), 1]
            : !filter ? ['Not playing yet: the app is not connected to CarPlay', 1]
            : !on ? ['Time correction is off: you hear the original timing', 0] : ['Time correction is playing in CarPlay music', 0];
        const byDist = s.dist.mode !== 'manual', missing = s.dist.set.filter((x) => !x).length;
        if (byDist && missing && !state[1]) state[0] = missing === 3 ? 'Enter your three distances and the delays are set for you' : missing + ' more to measure';
        const warn = state[1] > 0;
        r.roundRect(44, 50, 1514, 44, 12, warn ? '#3a2a12' : running ? '#10283c' : '#0e1724');
        r.strokeRoundRect(44, 50, 1514, 44, 12, 1, warn ? AMBER : running ? BLUE : '#202d3f');
        r.circle(70, 72, 7, warn ? AMBER : running ? BLUE : DIM);
        text(fit(r, state[0], warn ? 1190 : 980, 22), 92, 80, 22, warn ? AMBER : WHITE);
        if (warn) {
            text('Open ' + s.tabs[state[1]], 1534, 80, 22, WHITE, { align: 'right' });
            target('time-status', 44, 50, 1514, 44, () => a.open(state[1]));
        }
        // ---- Car from above, front at the top ----
        panel(44, 106, 400, 322);
        const lit = (i) => s.timeSelected === i ? '#d4ebff' : on ? BLUE : '#4b5d73';
        r.strokeRoundRect(142, 118, 204, 298, 52, 2, '#38465a');
        r.line(164, 178, 324, 178, 2, '#38465a');                                        // windscreen
        r.line(164, 336, 324, 336, 2, '#38465a');                                        // rear window
        for (const x of [174, 256]) { r.roundRect(x, 212, 58, 54, 14, '#1b2838'); r.roundRect(x + 8, 270, 42, 12, 6, '#1b2838'); }
        r.roundRect(174, 296, 140, 28, 12, '#1b2838');
        [[160, 'L', 0], [328, 'R', 1]].forEach((v) => {
            if (s.timeSelected === v[2]) r.circle(v[0], 200, 19, '#25527a');
            r.circle(v[0], 200, 13, lit(v[2])); r.circle(v[0], 200, 5, '#0e1724');
        });
        for (const x of [218, 270]) {
            if (s.timeSelected === 2) r.circle(x, 372, 27, '#25527a');
            r.circle(x, 372, 21, lit(2)); r.circle(x, 372, 8, '#0e1724');
        }
        text(num(a0.leftUs + Math.max(0, a0.subUs)), 94, 208, 26, on ? WHITE : DIM, { align: 'center', font: 'num' });
        text(num(a0.rightUs + Math.max(0, a0.subUs)), 394, 208, 26, on ? WHITE : DIM, { align: 'center', font: 'num' });
        text(num(Math.max(0, -a0.subUs)), 394, 381, 26, on ? WHITE : DIM, { align: 'center', font: 'num' });
        text('ms wait', 94, 234, 16, DIM, { align: 'center' }); text('ms wait', 394, 234, 16, DIM, { align: 'center' }); text('ms wait', 394, 407, 16, DIM, { align: 'center' });
        target('car-left', 60, 150, 120, 100, () => a.timeSelect(0), false);
        target('car-right', 308, 150, 120, 100, () => a.timeSelect(1), false);
        target('car-sub', 180, 340, 248, 80, () => a.timeSelect(2), false);
        // ---- One row per setting: name, minus, slider, plus, value ----
        const max = DSP.ALIGN_MAX_US;
        const far = (i) => s.dist.set[i] ? 'from your head' : 'not measured yet';
        const cross = ['Crossover', a0.crossoverHz, 40, 250, 'same as amp low-pass'];
        (byDist ? [['Left speaker', s.dist.values[0], Dist.MIN, Dist.MAX, far(0)], ['Right speaker', s.dist.values[1], Dist.MIN, Dist.MAX, far(1)],
            ['Subwoofers', s.dist.values[2], Dist.MIN, Dist.MAX, far(2)], cross]
            : [['Left speakers', a0.leftUs, 0, max, inch(a0.leftUs)], ['Right speakers', a0.rightUs, 0, max, inch(a0.rightUs)],
                ['Subwoofer', a0.subUs, -max, max, a0.subUs > 0 ? 'speakers wait ' + inch(a0.subUs) : a0.subUs < 0 ? 'bass waits ' + inch(a0.subUs) : 'no shift'], cross]
        ).forEach((v, i) => {
            const y = 106 + i * 82, sel = i === s.timeSelected, inches = byDist && i < 3, todo = inches && !s.dist.set[i], live = inches ? !todo : on, left = 812, right = 1260, at = (n) => left + (n - v[2]) / (v[3] - v[2]) * (right - left);
            panel(460, y, 1098, 76);
            if (sel) r.strokeRoundRect(460, y, 1098, 76, 18, 2, BLUE);
            text(v[0], 484, y + 34, 25, sel ? BLUE : WHITE); text(v[4], 484, y + 61, 18, todo ? AMBER : DIM);
            target('time-' + i, 460, y, 220, 76, () => a.timeSelect(i));
            button('time-minus-' + i, 700, y + 12, 76, '', () => a.timeStep(-1, i));
            button('time-plus-' + i, 1296, y + 12, 76, '', () => a.timeStep(1, i));
            r.line(726, y + 38, 750, y + 38, 4, WHITE); r.line(1322, y + 38, 1346, y + 38, 4, WHITE); r.line(1334, y + 26, 1334, y + 50, 4, WHITE);
            const zero = at(i === 2 && !inches ? 0 : v[2]), knob = at(v[1]);
            r.line(left, y + 38, right, y + 38, 6, '#29364a');
            if (i === 2 && !inches) r.line(zero, y + 24, zero, y + 52, 2, '#4b5d73');
            if (Math.abs(knob - zero) > 1) r.line(zero, y + 38, knob, y + 38, 6, live ? BLUE : '#4b5d73');
            r.circle(knob, y + 38, 13, live ? '#d4ebff' : '#909eaf');
            target('time-track-' + i, left - 16, y, right - left + 32, 76, (px) => a.timeSlide(i, v[2] + clamp((px - left) / (right - left), 0, 1) * (v[3] - v[2])), false);
            text(i === 3 ? String(v[1]) : inches ? v[1].toFixed(1) : (i === 2 && v[1] > 0 ? '+' : '') + num(v[1]), 1494, y + 50, 34, live ? WHITE : DIM, { align: 'right', font: 'num' });
            text(i === 3 ? 'Hz' : inches ? 'in' : 'ms', 1504, y + 50, 20, DIM);
        });
        button('time-toggle', 44, 440, 400, on ? 'Time correction ON' : 'Time correction OFF', a.timeToggle, on);
        button('mode-distance', 460, 440, 190, 'Distances', () => a.mode('distance'), byDist);
        button('mode-manual', 658, 440, 190, 'Fine-tune', () => a.mode('manual'), !byDist);
        button('time-step', 872, 440, 330, 'Step: ' + s.timeSteps[s.timeStepIndex][byDist ? 2 : 1], a.timeStepSize);
        button('time-zero', 1218, 440, 340, s.timeUndo ? 'Undo' : byDist ? 'Clear distances' : 'Reset delays', a.timeZero);
        const hint = byDist ? ['Head to the left door speaker', 'Head to the right door speaker', 'Head to the sub cones', 'Match the low-pass on your sub amp']
            : ['Add until voices are centered', 'Only if you sit on the right', 'Go for the tightest, loudest bass', 'Match the low-pass on your sub amp'];
        if (!warn) text(hint[s.timeSelected], 1534, 80, 20, DIM, { align: 'right' });
    } else if (s.page === 1) {
        const cp = s.dspStatus && s.dspStatus.carplay, f = cp && cp.filter;
        panel(44, 92, 760, 330); panel(828, 92, 730, 330);
        text('CONNECTION TO CARPLAY', 73, 136, 23, DIM, { spacing: 1 });
        const phase = !cp ? 'Audio service missing' : cp.busy ? 'Switching …' : { active: 'Connected', starting: 'Connecting …', pending: 'Waiting for restart', error: 'Error', off: 'Not connected' }[cp.phase] || cp.phase;
        const secs = f && f.rate ? Math.round(f.processed_frames / f.rate) + ' s corrected · ' + Math.round(f.bypassed_frames / f.rate) + ' s original' : '--';
        const check = !cp ? '--' : cp.autoOffAt ? 'DISCONNECTED BY SAFETY CHECK' : !cp.enabled ? 'Off' : cp.bootAttempts ? 'Checking · start ' + cp.bootAttempts + ' of ' + cp.maxBootAttempts : 'No problems so far';
        [['State', phase], ['Safety check', check],
         ['Inside CarPlay', cp && cp.phase === 'active' ? 'Loaded (PID ' + cp.pid + ')' : 'Not loaded'],
         ['Music', f ? (f.armed ? 'Corrected · ' : 'Original · ') + (f.rate ? f.rate / 1000 + ' kHz' : 'not playing') : '--'], ['Run time', secs],
         ['Processing per block', f && f.dsp_blocks ? (f.dsp_avg_us / 1000).toFixed(2) + ' ms average · ' + (f.dsp_max_us / 1000).toFixed(2) + ' ms max' : '--'],
         ['Applied / rejected', f ? f.applies + ' / ' + f.rejects : '--']].forEach((v, i) => {
            text(v[0], 73, 176 + i * 34, 21, DIM);
            text(fit(r, v[1], 400, 20), 774, 176 + i * 34, 20, cp && cp.autoOffAt && v[0] === 'Safety check' ? AMBER : WHITE, { align: 'right' });
        });
        text('HOW IT WORKS', 856, 136, 23, DIM, { spacing: 1 });
        const note = cp && (cp.reason || cp.error || '').replace('Switched off automatically: ', '');
        (note ? [note] : []).concat(['Connecting lets this app delay your CarPlay music.',
            'It reconnects by itself every time the car starts.', 'Connecting restarts CarPlay once (about 10 s).',
            'After that, delay changes act at once.', 'Calls, Siri and navigation are not touched. If',
            'CarPlay crashes, the app disconnects itself.']).slice(0, 7).forEach((v, i) => text(fit(r, v, 672, 21), 856, 176 + i * 34, 21, i === 0 && note ? AMBER : DIM));
        const confirm = s.carplayConfirm && Date.now() - s.carplayConfirm.at < 8000;
        button('carplay-toggle', 44, 435, 360, confirm ? 'Tap to confirm' : cp && cp.enabled ? 'Disconnect from CarPlay' : 'Connect to CarPlay', a.carplayToggle, !!(cp && cp.enabled) || confirm);
        if (cp && cp.enabled && cp.phase !== 'active') button('carplay-activate', 420, 435, 300, 'Connect now', a.carplayActivate);
        button('carplay-refresh', 736, 435, 240, 'Read status', a.carplayRefresh);
        text('Only while parked', 1000, 468, 20, DIM);
    } else {
        const cp = s.dspStatus && s.dspStatus.carplay;
        panel(44, 92, 760, 310); panel(828, 92, 730, 310);
        text('CONNECTION', 73, 136, 23, DIM, { spacing: 1 });
        [['App', s.version], ['Audio service', s.dspOnline ? 'Connected · ' + s.dspStatus.version : 'Not available'],
         ['CarPlay', !cp ? '--' : cp.phase === 'active' ? 'Connected' : 'Not connected'],
         ['CarPlay add-on', !cp ? '--' : cp.libraryPresent === false ? 'Missing' : 'Installed'],
         ['Settings number', s.dspOnline ? s.dspStatus.revision : '--'], ['Radio / Bluetooth / USB', 'Not supported']].forEach((v, i) => {
            text(v[0], 73, 176 + i * 36, 21, DIM);
            text(fit(r, v[1], 400, 20), 774, 176 + i * 36, 20, WHITE, { align: 'right' });
        });
        text('LATEST MESSAGES', 856, 136, 23, DIM, { spacing: 1 });
        const errors = [s.dspError, cp && cp.reason, cp && cp.error !== cp.reason && cp.error, s.diagnostics].filter(Boolean);
        (errors.length ? errors : ['No errors reported']).slice(0, 5).forEach((v, i) => text(fit(r, v, 672, 21), 856, 185 + i * 40, 21, errors.length ? AMBER : DIM));
        button('refresh', 44, 425, 365, 'Check again', a.refresh);
        button('export', 432, 425, 372, 'Save report', a.export);
        text('Report: time-correction-diagnostics.json in the app data folder', 828, 459, 21, DIM);
    }
    r.fillRect(0, 499, 1600, 21, '#0a111c');
    text(fit(r, s.status, 1490, 17), 44, 516, 17, s.busy ? AMBER : DIM);
    s.targets = targets; r.targets = focusTargets;
    const active = s.dspStatus && s.dspStatus.carplay && s.dspStatus.carplay.phase === 'active';
    G.frame(r, t, s.tabs, s.page, [{ text: s.busy ? 'WORKING' : !s.dspOnline ? 'OFFLINE' : active ? 'CONNECTED' : 'NOT CONNECTED', color: active ? BLUE : DIM }]);
}
module.exports = { draw };
