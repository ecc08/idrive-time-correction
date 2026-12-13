'use strict';
const C = require('./controls');
const G = require('./kit/gauges');
const DSP = require('./kit/dsp-client');

// Same filter math as the DSP service (peaking and shelving bands).
function response(config, rate, hz, preamp) { return DSP.response(config, rate, hz) + (preamp || 0); }
const TYPE_SHORT = { peak: 'Peak', lowshelf: 'Low', highshelf: 'High' };
const TYPE_LONG = { peak: 'Peak', lowshelf: 'Low-Shelf', highshelf: 'High-Shelf' };
function recentPcm(s) {
    return s.dspOnline && s.dspStatus && (s.dspStatus.streams || []).filter((stream) =>
        stream.lastFrameAt && Date.now() - stream.lastFrameAt < 3000) || [];
}

const WHITE = '#eef3fc', DIM = '#909eaf', AMBER = '#ffbd69';
function fit(r, text, width, size) {
    let s = String(text).replace(/ß/g, 'ss'); if (r.textWidth(s, size) <= width) return s;
    while (s.length && r.textWidth(s + '…', size) > width) s = s.slice(0, -1);
    return s + '…';
}
function draw(r, t, s, a) {
    const BLUE = t.accent2 || '#7bc6ff';
    r.clear('#050910');
    const targets = [], focusTargets = [], B = s.store.state.bindings;
    const target = (key, x, y, w, h, act, focus) => {
        const q = { key, x, y, w, h, act, run: () => { if (!s.busy) return act(x + w / 2, y + h / 2); } };
        targets.push(q); if (focus !== false) focusTargets.push(q);
    };
    const text = (v, x, y, size, color, options) => r.text(String(v).replace(/ß/g, 'ss'), x, y, size || 25, color || WHITE, options);
    function button(key, x, y, w, label, fn, on) {
        r.roundRect(x, y, w, 52, 12, on ? '#25527a' : '#192330');
        r.strokeRoundRect(x, y, w, 52, 12, 1, on ? BLUE : '#334053');
        text(fit(r, label, w - 28, 22), x + w / 2, y + 34, 22, WHITE, { align: 'center' });
        target(key, x, y, w, 52, fn);
    }
    function panel(x, y, w, h) { r.roundRect(x, y, w, h, 18, '#0e1724'); r.strokeRoundRect(x, y, w, h, 18, 1, '#202d3f'); }
    const raw = (id) => id in s.draft ? s.draft[id] : s.current[id];
    const ready = (id) => C.validBinding(B[id]) && C.normalized(B[id], s.current[id]) !== null;
    const value = (id) => ready(id) ? C.percent(B[id], raw(id)) : '--';
    const selected = s.page === 1 ? C.CONTROLS.filter((c) => c.group === 'tone')[s.selected.tone] : C.CONTROLS[s.selected.eq];
    if (s.page === 0) {
        const config = s.dspDraft || s.dspConfig, n = config.bands.length, sel = Math.min(s.selected.eq, n - 1), chosen = config.bands[sel];
        const hz = (v) => v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + ' kHz' : (v % 1 ? v.toFixed(1) : v) + ' Hz';
        const short = (v) => v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + 'k' : String(v % 1 ? v.toFixed(1) : v);
        const db = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
        text('PARAMETRIC EQ · ' + n + ' BANDS', 44, 89, 21, DIM, { spacing: 2 });
        const pitch = 1080 / n, w = Math.floor(pitch) - 6;
        config.bands.forEach((b, i) => {
            const x = Math.round(42 + i * pitch), on = i === sel, type = b.type || 'peak';
            panel(x, 114, w, 326);
            if (on) r.strokeRoundRect(x, 114, w, 326, 14, 2, BLUE);
            text(short(b.frequencyHz), x + w / 2, 146, 19, on ? BLUE : WHITE, { align: 'center' });
            text((b.gainDb > 0 ? '+' : '') + b.gainDb.toFixed(1), x + w / 2, 176, 19, s.dspDraft ? AMBER : b.gainDb ? BLUE : DIM, { align: 'center', font: 'num' });
            const cy = 290, span = 82, g = b.gainDb / 12, cx = x + w / 2;
            r.line(cx, cy - span, cx, cy + span, 5, '#263245');
            for (const u of [-1, -0.5, 0, 0.5, 1]) r.line(x + 12, cy - u * span, x + w - 12, cy - u * span, u === 0 ? 2 : 1, '#38465a');
            r.line(cx, cy, cx, cy - g * span, 5, BLUE);
            r.roundRect(x + 10, cy - g * span - 8, w - 20, 16, 6, '#d4ebff');
            target('band-' + i + '-track', x + 4, 196, w - 8, 190, (px, py) => { a.band(i); a.gain(i, C.clamp((cy - py) / span, -1, 1) * 12); }, false);
            text(TYPE_SHORT[type], cx, 400, 15, type === 'peak' ? DIM : AMBER, { align: 'center' });
            text('Q ' + b.q.toFixed(1), cx, 424, 15, DIM, { align: 'center' });
            target('band-' + i, x, 114, w, 80, () => a.band(i));
        });
        panel(1160, 114, 398, 326);
        // Highlight the *committed* state, not an unsaved EQ draft.
        button('dsp-on', 1184, 130, 168, 'EQ ON', a.dspOn, s.eqOn(s.dspConfig));
        button('dsp-bypass', 1363, 130, 169, 'EQ OFF', a.dspBypass, !s.eqOn(s.dspConfig));
        const effective = DSP.headroom(Object.assign({}, config, { eq: true }));
        const paramNames = ['Gain', 'Frequency', 'Q', 'Type', 'Vorverst.'];
        const paramValue = [db(chosen.gainDb), hz(chosen.frequencyHz), chosen.q.toFixed(1), TYPE_LONG[chosen.type || 'peak'], db(config.preampDb)][s.dspParameter];
        button('dsp-param', 1184, 194, 348, paramNames[s.dspParameter] + ': ' + paramValue, a.parameter);
        button('minus', 1184, 258, 103, '−', () => a.adjust(-1));
        button('plus', 1300, 258, 103, '+', () => a.adjust(1));
        button('center', 1416, 258, 116, '0 dB', a.neutral);
        button('apply', 1184, 322, 348, s.dspDraft ? 'Apply changes' : 'No changes to apply', a.apply, !!s.dspDraft);
        button('dsp-headroom', 1184, 382, 348, config.autoHeadroom ? 'Distortion guard ' + db(effective) : 'Distortion guard OFF', a.headroom);
        const streams = recentPcm(s);
        const cp = s.dspStatus && s.dspStatus.carplay, cpRate = cp && cp.filter && cp.filter.rate;
        const rate = (streams.length === 1 && streams[0].sampleRate) || cpRate || 48000;
        const mid = 94, curveTop = 74, curveBottom = 109;
        r.line(44, mid, 1122, mid, 1, '#38465a');
        let last = mid;
        for (let i = 0; i <= 120; i++) {
            const f = 20 * Math.pow(1000, i / 120);
            const y = C.clamp(mid - response(config, rate, f, effective) * 0.8, curveTop, curveBottom);
            if (i) r.line(44 + 8.983 * (i - 1), last, 44 + 8.983 * i, y, 2, BLUE);
            last = y;
        }
        text('EQ curve · ' + rate / 1000 + ' kHz', 1157, 94, 17, DIM);
        button('band-reset', 44, 445, 330, 'Reset band', a.resetBand);
        button('bands-flat', 390, 445, 330, 'All bands 0 dB', a.flat);
        text(s.dspDraft ? 'Changes are not playing yet.' : 'Use this or the BMW equalizer,', 744, 466, 19, s.dspDraft ? AMBER : DIM);
        text(s.dspDraft ? 'Press Apply changes.' : 'and leave the other one flat.', 744, 490, 19, s.dspDraft ? AMBER : DIM);
        text(fit(r, 'Band ' + (sel + 1) + ': ' + hz(chosen.frequencyHz) + ' · ' + TYPE_LONG[chosen.type || 'peak'] + ' · Q ' + chosen.q.toFixed(1) + ' · ' + db(chosen.gainDb), 374, 18), 1184, 476, 18, DIM);
    } else if (s.page === 1) {
        text('BASS, TREBLE AND BALANCE', 44, 90, 23, DIM, { spacing: 2 });
        C.CONTROLS.filter((c) => c.group === 'tone').forEach((c, i) => {
            const x = 44 + (i % 2) * 772, y = 117 + Math.floor(i / 2) * 163, w = 740, active = ready(c.id), sel = i === s.selected.tone;
            panel(x, y, w, 144);
            if (sel) r.strokeRoundRect(x, y, w, 144, 18, 2, BLUE);
            text(c.label, x + 26, y + 41, 28);
            text(active ? value(c.id) : 'Setup', x + w - 25, y + 41, 24, c.id in s.draft ? AMBER : active ? BLUE : DIM, { align: 'right' });
            const left = x + 52, right = x + w - 52, center = (left + right) / 2, n = active ? C.normalized(B[c.id], raw(c.id)) : 0;
            r.line(left, y + 90, right, y + 90, 5, '#29364a'); r.line(center, y + 76, center, y + 104, 2, '#4b5d73');
            if (active) { r.line(center, y + 90, center + n * (right - left) / 2, y + 90, 5, BLUE); r.circle(center + n * (right - left) / 2, y + 90, 12, '#d4ebff'); }
            text(c.id === 'balance' ? 'Left' : '−', left, y + 126, 17, DIM);
            text(c.id === 'balance' ? 'Right' : '+', right, y + 126, 17, DIM, { align: 'right' });
            target(c.id, x, y, w, 56, () => a.select(c.id));
            target(c.id + '-track', x, y + 56, w, 88, active ? (px) => { a.select(c.id); a.set(c.id, C.clamp((px - center) / ((right - left) / 2), -1, 1)); } : () => a.select(c.id), false);
        });
        button('tone-reset', 44, 435, 220, 'Center selected', a.neutral);
        button('tone-minus', 280, 435, 116, '−', () => a.adjust(-1));
        button('tone-plus', 412, 435, 116, '+', () => a.adjust(1));
        button('tone-apply', 1240, 435, 316, 'Apply', a.apply, true);
    } else if (s.page === 2 && s.profileEdit) {
        const edit = s.profileEdit;
        panel(44, 95, 1514, 300);
        text('Edit preset name', 77, 151, 30);
        edit.chars.forEach((char, i) => {
            const x = 77 + i * 78, selected = i === edit.cursor;
            r.roundRect(x, 186, 67, 81, 8, selected ? '#25527a' : '#192330');
            text(char, x + 33, 238, 30, selected ? BLUE : WHITE, { align: 'center' });
        });
        button('cursor', 72, 309, 286, 'Next character', a.next);
        button('char-down', 375, 309, 155, '−', () => a.adjust(-1));
        button('char-up', 547, 309, 155, '+', () => a.adjust(1));
        button('save-name', 1238, 310, 277, 'Save name', a.profileName, true);
        button('delete-profile', 44, 410, 335, 'Delete EQ preset', a.profileDelete);
        button('cancel-name', 396, 410, 255, 'Cancel', a.profileCancel);
    } else if (s.page === 2) {
        text('EQ PRESETS · YOUR DELAYS STAY THE SAME', 44, 89, 23, DIM, { spacing: 2 });
        s.profiles.forEach((p, i) => {
            const x = 44 + (i % 3) * 513, y = 119 + Math.floor(i / 3) * 141, on = i === s.selected.profile, saved = s.store.state.dspProfiles[p[0]], old = s.store.state.profiles[p[0]];
            panel(x, y, 487, 120); if (on) r.strokeRoundRect(x, y, 487, 120, 18, 2, BLUE);
            text(saved && saved.name || p[1], x + 27, y + 44, 28, on ? BLUE : WHITE);
            text(i < 3 ? ['All EQ bands at 0 dB', 'More low bass', 'Clearer voices'][i] : saved ? 'EQ bands saved' : old ? 'Older BMW preset saved' : 'Empty slot', x + 27, y + 84, 20, DIM);
            target('profile-' + i, x, y, 487, 120, () => a.profile(i));
        });
        button('load', 44, 415, 300, 'Load preview', a.load);
        button('save', 366, 415, 300, s.overwrite && Date.now() - s.overwrite.at < 8000 ? 'Tap to replace' : 'Save to selected', a.save);
        button('profile-edit', 688, 415, 300, 'Edit preset', a.profileEdit);
        button('profile-apply', 1115, 415, 442, 'Apply loaded preset', a.apply, true);
    } else if (s.page === 3) {
        panel(44, 92, 414, 358); panel(482, 92, 1075, 358);
        text('BMW SOUND CONTROLS', 72, 136, 22, DIM, { spacing: 1 });
        C.DETECT_ORDER.forEach((id, i) => {
            const c = C.CONTROLS.find((x) => x.id === id), b = B[id];
            text(c.label, 72, 190 + i * 52, 27);
            text(b ? 'eingerichtet' : '—', 430, 190 + i * 52, 22, b ? BLUE : DIM, { align: 'right' });
        });
        const rec = s.detect, result = s.detectResult;
        if (result) {
            text('Found · please check', 516, 140, 31);
            result.forEach((b, i) => {
                const c = C.CONTROLS.find((x) => x.id === b.control);
                const where = b.kind === 'sink' ? 'Output ' + b.entity : b.kind === 'system' ? 'System' : 'Car EQ ' + b.entity;
                text(fit(r, c.label + ':  ' + where + ' · value ' + b.key + ' · range ' + b.low + ' … ' + b.high, 1005, 23), 516, 196 + i * 40, 23, WHITE);
            });
            if (result.length < 4) text('Controls you did not move stay unchanged.', 516, 196 + result.length * 40, 21, DIM);
            button('detect-save', 830, 380, 374, 'Save', a.detectSave, true);
            button('detect-cancel', 1225, 380, 294, 'Discard', a.detectCancel);
        } else if (rec) {
            text('Detecting', 516, 140, 31, AMBER);
            [rec.observed + ' BMW audio values watched · ' + (s.detectFound || 0) + ' controls moved',
             'Now open the BMW sound menu (do not change the volume) and move, one at a time:',
             'Bass fully left and fully right, then treble, balance and fader the same way.',
             'The app may stay in the background. Then come back and evaluate.'].forEach((v, i) => text(fit(r, v, 1005, 23), 516, 196 + i * 40, 23, i ? DIM : WHITE));
            button('detect-evaluate', 830, 380, 374, 'Evaluate', a.detectEvaluate, true);
            button('detect-cancel', 1225, 380, 294, 'Cancel', a.detectCancel);
        } else {
            text('Automatic setup', 516, 140, 31);
            ['1 · Start detection.',
             '2 · In the BMW sound menu, move bass fully left and fully right.',
             '3 · Do the same for treble, balance and fader (if your BMW has them).',
             '4 · Come back and evaluate. This only reads values and writes nothing.'].forEach((v, i) => text(fit(r, v, 1005, 23), 516, 196 + i * 40, 23, DIM));
            button('detect-start', 830, 380, 374, 'Start detection', a.detectStart, true);
        }
        text('Time correction and the EQ bands do not need this setup.', 44, 483, 22, DIM);
    } else if (s.page === 5) {
        const cp = s.dspStatus && s.dspStatus.carplay, f = cp && cp.filter;
        panel(44, 92, 760, 330); panel(828, 92, 730, 330);
        text('CARPLAY FILTER', 73, 136, 23, DIM, { spacing: 1 });
        const phase = !cp ? 'DSP service 0.6.0 missing' : cp.busy ? 'Switching …' : { active: 'Active', starting: 'Starting …', pending: 'Waiting for restart', error: 'Error', off: 'Off' }[cp.phase] || cp.phase;
        const secs = f && f.rate ? Math.round(f.processed_frames / f.rate) + ' s filtered · ' + Math.round(f.bypassed_frames / f.rate) + ' s bypassed' : '--';
        const check = !cp ? '--' : cp.autoOffAt ? 'SWITCHED OFF BY SAFETY CHECK' : !cp.enabled ? 'Off' : cp.bootAttempts ? 'Checking · start ' + cp.bootAttempts + ' of ' + cp.maxBootAttempts : 'No problems so far';
        [['State', cp && cp.enabled ? 'On · ' + phase : phase], ['Safety check', check],
         ['Filter in CarPlay', cp && cp.phase === 'active' ? 'Loaded (PID ' + cp.pid + ')' : 'Not loaded'],
         ['Music', f ? (f.armed ? 'DSP active · ' : 'Bypass · ') + (f.rate ? f.rate / 1000 + ' kHz' : 'not playing') : '--'], ['Run time', secs],
         ['Processing per block', f && f.dsp_blocks ? (f.dsp_avg_us / 1000).toFixed(2) + ' ms average · ' + (f.dsp_max_us / 1000).toFixed(2) + ' ms max' : '--'],
         ['Applied / rejected', f ? f.applies + ' / ' + f.rejects : '--']].forEach((v, i) => {
            text(v[0], 73, 176 + i * 34, 21, DIM);
            text(fit(r, v[1], 400, 20), 774, 176 + i * 34, 20, cp && cp.autoOffAt && v[0] === 'Safety check' ? AMBER : WHITE, { align: 'right' });
        });
        text('HOW IT WORKS', 856, 136, 23, DIM, { spacing: 1 });
        const note = cp && (cp.reason || cp.error || '').replace('Switched off automatically: ', '');
        (note ? [note] : []).concat(['The filter is loaded before CarPlay at every start',
            'and stays on until you switch it off.', 'Only on/off restarts CarPlay once (about 10 s).',
            'Delay and EQ changes then act at once.', 'Calls, Siri and navigation are not touched. If',
            'CarPlay crashes, the filter switches itself off.']).slice(0, 7).forEach((v, i) => text(fit(r, v, 672, 21), 856, 176 + i * 34, 21, i === 0 && note ? AMBER : DIM));
        const confirm = s.carplayConfirm && Date.now() - s.carplayConfirm.at < 8000;
        button('carplay-toggle', 44, 435, 360, confirm ? 'Tap to confirm' : cp && cp.enabled ? 'Switch CarPlay filter off' : 'Switch CarPlay filter on', a.carplayToggle, !!(cp && cp.enabled) || confirm);
        if (cp && cp.enabled && cp.phase !== 'active') button('carplay-activate', 420, 435, 300, 'Activate now', a.carplayActivate);
        button('carplay-refresh', 736, 435, 240, 'Read status', a.carplayRefresh);
        text('Only while parked', 1000, 468, 20, DIM);
    } else if (s.page === 6) {
        const a0 = Object.assign(DSP.alignDefaults(), (s.dspDraft || s.dspConfig).align), cp = s.dspStatus && s.dspStatus.carplay;
        const filter = !!(cp && cp.phase === 'active'), on = a0.enabled && s.dspConfig.enabled, running = on && filter;
        const inch = (us) => (Math.abs(us) * 0.0135).toFixed(1) + ' in', num = (us) => (us / 1000).toFixed(2);
        // ---- Status: one line that says what is heard now; tapping a problem leads to its tab ----
        const tripped = cp && cp.autoOffAt && !cp.enabled;
        const state = tripped ? ['Safety check switched the filter off on ' + cp.autoOffAt.slice(0, 10) + ': ' + cp.reason.replace('Switched off automatically: ', ''), 5]
            : !s.dspOnline ? ['The DSP service is not answering', 4] : !filter ? ['Not playing yet: the CarPlay filter is off', 5]
            : !on ? ['Time correction is off: you hear the original timing', 0] : ['Time correction is playing in CarPlay music', 0];
        const warn = state[1] > 0;
        r.roundRect(44, 50, 1514, 44, 12, warn ? '#3a2a12' : running ? '#10283c' : '#0e1724');
        r.strokeRoundRect(44, 50, 1514, 44, 12, 1, warn ? AMBER : running ? BLUE : '#202d3f');
        r.circle(70, 72, 7, warn ? AMBER : running ? BLUE : DIM);
        text(fit(r, state[0], warn ? 1190 : 1430, 22), 92, 80, 22, warn ? AMBER : WHITE);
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
        [['Left speakers', a0.leftUs, 0, max, inch(a0.leftUs)], ['Right speakers', a0.rightUs, 0, max, inch(a0.rightUs)],
         ['Subwoofer', a0.subUs, -max, max, a0.subUs > 0 ? 'speakers wait ' + inch(a0.subUs) : a0.subUs < 0 ? 'bass waits ' + inch(a0.subUs) : 'no shift'],
         ['Crossover', a0.crossoverHz, 40, 250, 'bass / speaker split']].forEach((v, i) => {
            const y = 106 + i * 82, sel = i === s.timeSelected, left = 812, right = 1260, at = (n) => left + (n - v[2]) / (v[3] - v[2]) * (right - left);
            panel(460, y, 1098, 76);
            if (sel) r.strokeRoundRect(460, y, 1098, 76, 18, 2, BLUE);
            text(v[0], 484, y + 34, 25, sel ? BLUE : WHITE); text(v[4], 484, y + 61, 18, DIM);
            target('time-' + i, 460, y, 220, 76, () => a.timeSelect(i));
            button('time-minus-' + i, 700, y + 12, 76, '', () => a.timeStep(-1, i));
            button('time-plus-' + i, 1296, y + 12, 76, '', () => a.timeStep(1, i));
            r.line(726, y + 38, 750, y + 38, 4, WHITE); r.line(1322, y + 38, 1346, y + 38, 4, WHITE); r.line(1334, y + 26, 1334, y + 50, 4, WHITE);
            const zero = at(i === 2 ? 0 : v[2]), knob = at(v[1]);
            r.line(left, y + 38, right, y + 38, 6, '#29364a');
            if (i === 2) r.line(zero, y + 24, zero, y + 52, 2, '#4b5d73');
            if (Math.abs(knob - zero) > 1) r.line(zero, y + 38, knob, y + 38, 6, on ? BLUE : '#4b5d73');
            r.circle(knob, y + 38, 13, on ? '#d4ebff' : '#909eaf');
            target('time-track-' + i, left - 16, y, right - left + 32, 76, (px) => a.timeSlide(i, v[2] + C.clamp((px - left) / (right - left), 0, 1) * (v[3] - v[2])), false);
            text(i === 3 ? String(v[1]) : (i === 2 && v[1] > 0 ? '+' : '') + num(v[1]), 1494, y + 50, 34, on ? WHITE : DIM, { align: 'right', font: 'num' });
            text(i === 3 ? 'Hz' : 'ms', 1504, y + 50, 20, DIM);
        });
        button('time-toggle', 44, 440, 400, on ? 'Time correction ON' : 'Time correction OFF', a.timeToggle, on);
        button('time-step', 460, 440, 316, 'Step: ' + s.timeSteps[s.timeStepIndex][1], a.timeStepSize);
        button('time-zero', 792, 440, 316, s.timeUndo ? 'Undo reset' : 'Reset delays', a.timeZero);
        text(['Delay the side closer to you until voices are centered.', 'Same for the right side, if you sit there.',
            'Go for the tightest, loudest bass.', 'Match the low-pass on your sub amp.'][s.timeSelected], 1132, 473, 18, DIM);
    } else {
        const shot = s.snapshot || { points: [], scopes: [], errors: [] };
        panel(44, 92, 760, 310); panel(828, 92, 730, 310);
        text('CONNECTION & VALUES', 73, 136, 23, DIM, { spacing: 1 });
        const streams = recentPcm(s);
        const processing = streams.filter((stream) => stream.lastFilteredAt && Date.now() - stream.lastFilteredAt < 3000);
        [['BMW media source', s.bmwSource], ['DSP service', s.dspOnline ? (s.dspConfig.enabled ? 'Connected · filter on' : 'Connected · bypass') : 'Not available'],
         ['Audio now', processing.length ? processing.map((x) => x.source).join(', ') : streams.length ? 'Audio without confirmed filtering' : 'No audio detected'],
         ['Audio frames total', s.dspOnline ? s.dspStatus.frames : '--'], ['BMW sound values', shot.points.length],
         ['CarPlay filter', (() => { const cp = s.dspStatus && s.dspStatus.carplay; return !cp ? 'Service too old' : cp.phase === 'active' ? 'Active' : cp.enabled ? 'On · ' + cp.phase : 'Off'; })()],
         ['Radio / Bluetooth', 'Not supported']].forEach((v, i) => {
            text(v[0], 73, 171 + i * 32, 21, DIM);
            text(fit(r, v[1], 365, 19), 774, 171 + i * 32, 19, WHITE, { align: 'right' });
        });
        text('LATEST MESSAGES', 856, 136, 23, DIM, { spacing: 1 });
        const errors = [s.dspError, s.diagnostics].filter(Boolean).concat(shot.errors, s.audio.errors).slice(0, 5);
        (errors.length ? errors : ['No errors reported', 'Reading back confirms the number only.', 'Judge the sound itself in the car.']).forEach((v, i) => text(fit(r, v, 672, 21), 856, 185 + i * 40, 21, errors.length ? AMBER : DIM));
        button('export', 44, 425, 365, 'Export diagnostics', a.export);
        button('discard', 432, 425, 365, 'Discard draft', a.discard);
        text('Export: equalizer-diagnostics.json in the app data folder', 828, 459, 21, DIM);
    }
    r.fillRect(0, 499, 1600, 21, '#0a111c');
    text(fit(r, (s.busy ? '● ' : '') + s.status, 1490, 17), 44, 516, 17, s.busy ? AMBER : DIM);
    // Native HMI bar remains available without touch routing or the GPU renderer.
    s.targets = targets; r.targets = focusTargets;
    const live = recentPcm(s).some((x) => x.lastFilteredAt && Date.now() - x.lastFilteredAt < 3000);
    const cpLive = s.dspStatus && s.dspStatus.carplay && s.dspStatus.carplay.phase === 'active';
    const badge = s.page === 0 ? !s.dspOnline ? 'DSP OFFLINE' : s.eqOn(s.dspConfig) ? live || cpLive ? 'EQ PLAYING' : 'EQ ON' : 'EQ OFF'
        : s.page === 5 || s.page === 6 ? cpLive ? 'FILTER ON' : 'FILTER OFF' : s.connected ? 'BMW AUDIO' : 'BMW OFFLINE';
    G.frame(r, t, s.tabOrder.map((i) => s.tabs[i]), s.tabOrder.indexOf(s.page), [{ text: s.busy ? 'WORKING' : badge, color: s.dspOnline || s.connected ? BLUE : DIM }]);
}
module.exports = { draw, response };
