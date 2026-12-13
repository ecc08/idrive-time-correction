'use strict';
require('./glyphs').install();
const mgu = require('./kit/mgu');
const C = require('./controls');
const { Audio } = require('./audio');
const { Storage } = require('./storage');
const { draw } = require('./view');
const DSP = require('./kit/dsp-client');
const { sources, connections, connected } = require('./route');
const PROFILE_CHARS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const TABS = ['EQ', 'BMW Sound', 'Presets', 'Setup', 'Diagnostics', 'CarPlay', 'Time'];
// Tab order on screen (page numbers above stay as they are): Time and CarPlay first.
// BMW Sound and Setup repeat what iDrive's own sound menu does: only shown with Advanced tabs.
const TAB_ORDER = [6, 5, 0, 2, 4], TAB_ORDER_ADVANCED = [6, 5, 0, 1, 2, 3, 4];
const eqOn = (c) => c.enabled && c.eq !== false;
const TIME_STEP_US = 1e6 / 48000;   // one sample of CarPlay music
const TIME_STEPS = [[1, '0.02 ms / 1 Hz'], [5, '0.10 ms / 5 Hz'], [24, '0.50 ms / 10 Hz']], HZ_STEPS = [1, 5, 10];
const PARAMS = ['Gain in dB', 'Frequency in Hz', 'Q / bandwidth', 'Filter type', 'Preamp in dB'];
const PROFILE_GAINS = {
    bass: [4, 4, 3.5, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0.5, 1, 1],
    voice: [-3, -3, -2.5, -2, -1, 0, 0.5, 1, 2, 3, 3, 2, 1, 0, 0],
};
const PROFILES = [ ['neutral', 'Neutral'], ['bass', 'Bass'], ['voice', 'Voice'], ['1', 'My preset 1'], ['2', 'My preset 2'], ['3', 'My preset 3'] ];
const signature = (b) => JSON.stringify([b.id, b.low, b.center, b.high, b.direction]);

mgu.run({
    start(ctx) {
        const { ui, log } = ctx, store = new Storage(ctx.dataDir, log, ctx.spec.version), audio = new Audio(ctx.signals, log);
        const s = { page: 6, tabOrder: ctx.settings && ctx.settings.get('advanced') ? TAB_ORDER_ADVANCED : TAB_ORDER, eqOn, selected: { eq: 0, tone: 0, setup: 7, profile: 0 }, current: {}, draft: {}, base: {},
            snapshot: null, status: 'Connecting to audio …', busy: false, connected: false,
            store, audio, tabs: TABS, profiles: PROFILES, diagnostics: '', targets: [],
            dspOnline: false, dspStatus: null, dspConfig: DSP.defaults(), dspDraft: null, dspBaseRevision: null, dspParameter: 0, timeSelected: 0, timeSteps: TIME_STEPS, timeStepIndex: 1, timeUndo: null,
            bmwSource: 'Not verified', dspError: '', carplayConfirm: null, detect: null, detectResult: null };
        const dspOpts = { runtime: ctx.dspRuntime || process.env.MGU_DSP_RUNTIME || DSP.RUNTIME };
        const dspRequest = ctx.dspRequest || DSP.request;
        let renderLoop, eventTimer = null, lastRefresh = 0, statusTimer, standstillAt = 0;
        let closing = false, statusReading = null, routeReading = null;
        ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
            statusCarSpeed2(info) { standstillAt = info && info.speedVehicleCentreOfGravity === 0 ? Date.now() : 0; }
        }, null, { pollMs: 2000 }).catch(() => {});
        if (ctx.settings && ctx.settings.onChange) ctx.settings.onChange(() => {
            s.tabOrder = ctx.settings.get('advanced') ? TAB_ORDER_ADVANCED : TAB_ORDER;
            if (s.tabOrder.indexOf(s.page) < 0) page(6);
            renderLoop && renderLoop.kick();
        });
        const bindings = () => store.state.bindings;
        const controls = () => C.CONTROLS.filter((c) => c.group === (s.page === 1 ? 'tone' : 'eq'));
        const selected = () => s.page === 3 ? C.CONTROLS[s.selected.setup] : controls()[s.selected[s.page === 1 ? 'tone' : 'eq']];
        function message(text) { s.status = text; if (ctx.onStatusText) ctx.onStatusText(text); if (renderLoop) renderLoop.kick(); }
        function stepFrequency(hz, d) {
            let i = 0;
            DSP.FREQ_STEPS.forEach((f, k) => { if (Math.abs(Math.log(f / hz)) < Math.abs(Math.log(DSP.FREQ_STEPS[i] / hz))) i = k; });
            if (d > 0 && DSP.FREQ_STEPS[i] < hz) i--;
            if (d < 0 && DSP.FREQ_STEPS[i] > hz) i++;
            return DSP.FREQ_STEPS[C.clamp(i + d, 0, DSP.FREQ_STEPS.length - 1)];
        }
        function stepQ(q, d, type) {
            const next = d > 0 ? q + (q < 2 ? 0.1 : 0.5) : q - (q <= 2 ? 0.1 : 0.5);
            return C.clamp(Math.round(next * 10) / 10, 0.3, type && type !== 'peak' ? 2 : 10);
        }
        // Only code paths through applyDsp can change DSP state; BMW tone learning stays separate.
        async function run(fn) {
            if (s.busy) return;
            s.busy = true; renderLoop && renderLoop.kick();
            try { return await fn(); } catch (e) { s.diagnostics = String(e.message || e); message(s.diagnostics); log.warn(s.diagnostics); }
            finally { s.busy = false; renderLoop && renderLoop.kick(); }
        }
        async function read() {
            const shot = await audio.snapshot(); s.snapshot = shot; s.connected = shot.points.length > 0;
            const ix = C.index(shot.points); s.current = {};
            Object.keys(bindings()).forEach((id) => {
                const b = bindings()[id], p = ix[b.id];
                if (p && C.normalized(b, p.value) !== null) s.current[id] = p.value;
            });
            lastRefresh = Date.now();
            await Promise.all([readDsp(), readRoute()]);
            return shot;
        }
        function readDsp() {
            if (statusReading) return statusReading;
            statusReading = Promise.resolve().then(async () => {
                try {
                    s.dspStatus = await dspRequest({ op: 'status' }, dspOpts);
                    s.dspConfig = DSP.migrate(s.dspStatus.config); s.dspOnline = true; s.dspError = '';
                } catch (e) { s.dspOnline = false; s.dspError = String(e.message || e); }
                finally { statusReading = null; }
            });
            return statusReading;
        }
        function readRoute() {
            if (!audio.command) return Promise.resolve();
            if (routeReading) return routeReading;
            const call = (proxy, name) => ctx.signals.call(proxy, name, {}, 1500);
            routeReading = Promise.resolve().then(async () => {
                try {
                    const links = await connections(call, audio.command);
                    const names = await sources(call, audio.command);
                    const front = await ctx.signals.call(audio.command, 'getListMainSinks', {}, 1500);
                    const sinks = front && front.listMainSinks;
                    const matches = Array.isArray(sinks) ? sinks.filter((x) => x && x.name === 'MediaSink_Front') : [];
                    if (matches.length !== 1 || !Number.isInteger(matches[0].sinkID)) throw new Error('MediaSink_Front');
                    const active = links.filter((x) => x.sinkID === matches[0].sinkID && connected(x));
                    const source = active.length === 1 && names.find((x) => x.sourceID === active[0].sourceID);
                    s.bmwSource = source && typeof source.name === 'string' ? source.name.replace(/[^A-Za-z0-9_. -]/g, '_').slice(0, 48) :
                        active.length ? 'Several / unknown' : 'No active media source reported';
                } catch (_) { s.bmwSource = 'Not verified'; }
                finally { routeReading = null; }
            });
            return routeReading;
        }
        async function shutdown() {
            closing = true; clearInterval(detectTimer);
            clearInterval(statusTimer);
        }
        function editDsp(fn) {
            if (s.busy) return;
            // OEM tone calibration is unrelated to software DSP. Never block DSP editing.
            if (!s.dspDraft) { s.dspDraft = JSON.parse(JSON.stringify(s.dspConfig)); s.dspBaseRevision = s.dspStatus && s.dspStatus.revision; }
            fn(s.dspDraft);
            if (JSON.stringify(s.dspDraft) === JSON.stringify(s.dspConfig)) s.dspDraft = null;
            message(s.dspDraft ? 'EQ changes are not playing yet · press Apply changes' : 'No pending EQ changes');
        }
        async function applyDsp(asIs) {
            if (!s.dspDraft) return message('No EQ changes to apply.');
            // Applying an EQ change means wanting to hear it.
            if (asIs !== true) { s.dspDraft.enabled = true; delete s.dspDraft.eq; }
            if (!s.dspOnline || s.dspBaseRevision === null) throw new Error('DSP service not connected. Install it in MGU Store, then read again.');
            if (statusReading) await statusReading;
            const expected = s.dspBaseRevision;
            const result = await dspRequest({ op: 'set', config: s.dspDraft, expectedRevision: expected }, dspOpts);
            s.dspConfig = DSP.migrate(result.config); s.dspStatus = result; s.dspDraft = null; s.dspBaseRevision = null;
            await readDsp();
            if (!s.dspOnline || s.dspStatus.revision !== result.revision || JSON.stringify(s.dspConfig) !== JSON.stringify(DSP.migrate(result.config))) throw new Error('DSP did not confirm the settings. Check Diagnostics.');
            const live = (s.dspStatus.streams || []).some((x) => x.lastFilteredAt && Date.now() - x.lastFilteredAt < 3000);
            const carplay = s.dspStatus.carplay && s.dspStatus.carplay.phase === 'active';
            message(!eqOn(s.dspConfig) ? 'EQ off' + (s.dspConfig.enabled ? ' · time correction keeps playing' : '')
                : live || carplay ? 'EQ on' + (carplay ? ' · playing in CarPlay music' : '') : 'EQ on · switch on the filter in the CarPlay tab to hear it');
        }
        // ---- Time correction: every step is applied at once so it can be tuned by ear ----
        const timeConfig = () => Object.assign(DSP.alignDefaults(), (s.dspDraft || s.dspConfig).align);
        async function timeSet(fn, keepUndo) {
            if (statusReading) await statusReading;
            if (!s.dspOnline || !s.dspStatus) throw new Error('DSP service not connected. Check Diagnostics.');
            const align = timeConfig(); fn(align);
            if (!keepUndo) s.timeUndo = null;
            const next = JSON.parse(JSON.stringify(s.dspConfig)); next.align = align;
            // Time correction and EQ are switched separately; the DSP runs while either is on.
            const eq = eqOn(s.dspConfig); next.enabled = align.enabled || eq;
            if (eq) delete next.eq; else next.eq = false;
            const result = await dspRequest({ op: 'set', config: next, expectedRevision: s.dspStatus.revision }, dspOpts);
            s.dspStatus = result; s.dspConfig = DSP.migrate(result.config);
            // A pending EQ draft stays a draft and keeps the new delays.
            if (s.dspDraft) { s.dspDraft.align = align; s.dspDraft.enabled = next.enabled; s.dspBaseRevision = result.revision; }
            const cp = result.carplay;
            message(!align.enabled ? 'Time correction OFF · settings are kept' 
                : cp && cp.phase === 'active' ? 'Time correction ON for CarPlay music' : 'Saved · switch on the filter in the CarPlay tab to hear it');
        }
        const timeGrid = (us, lo) => C.clamp(Math.round(Math.round(us / TIME_STEP_US) * TIME_STEP_US * 100) / 100, lo, DSP.ALIGN_MAX_US);
        function timePut(a, i, v) {
            if (i === 0) a.leftUs = timeGrid(v, 0);
            else if (i === 1) a.rightUs = timeGrid(v, 0);
            else if (i === 2) a.subUs = timeGrid(v, -DSP.ALIGN_MAX_US);
            else a.crossoverHz = C.clamp(Math.round(v), 40, 250);
        }
        function timeStep(d) {
            const i = s.timeSelected, size = TIME_STEPS[s.timeStepIndex][0] * TIME_STEP_US;
            return timeSet((a) => timePut(a, i, i === 3 ? a.crossoverHz + d * HZ_STEPS[s.timeStepIndex] : [a.leftUs, a.rightUs, a.subUs][i] + d * size));
        }
        async function timeReset() {
            const undo = s.timeUndo, before = timeConfig();
            await timeSet((a) => {
                const from = undo || { leftUs: 0, rightUs: 0, subUs: 0 };
                a.leftUs = from.leftUs; a.rightUs = from.rightUs; a.subUs = from.subUs;
            }, true);
            s.timeUndo = undo ? null : before;
        }
        const timeToggle = () => timeSet((a) => { a.enabled = !(a.enabled && s.dspConfig.enabled); }, true);
        async function setBypass(enabled) {
            if (!s.dspOnline || !s.dspStatus) throw new Error('DSP service not connected. Check Diagnostics.');
            // Explicit bypass buttons commit in one step and include any prepared
            // EQ changes: no hidden second click on "DSP übernehmen" is required.
            const next = JSON.parse(JSON.stringify(s.dspDraft || s.dspConfig));
            if (enabled) delete next.eq; else next.eq = false;
            next.enabled = !!enabled || !!(next.align && next.align.enabled);
            if (!s.dspDraft && eqOn(s.dspConfig) === !!enabled)
                return message(enabled ? 'EQ is already on' : 'EQ is already off');
            s.dspDraft = next;
            if (s.dspBaseRevision === null || s.dspBaseRevision === undefined)
                s.dspBaseRevision = s.dspStatus.revision;
            await applyDsp(true);
        }
        function stage(id, raw) {
            if (s.busy || store.state.learning) return;
            const b = bindings()[id];
            if (!C.validBinding(b) || !C.rawValue(s.current[id])) return message('Set up and read this control first.');
            if (!C.rawValue(raw) || raw < b.low || raw > b.high) return;
            if (!(id in s.base)) s.base[id] = s.current[id];
            s.draft[id] = raw;
            if (raw === s.base[id]) { delete s.draft[id]; delete s.base[id]; }
            message(Object.keys(s.draft).length ? 'Changes ready · press Apply to use them' : 'No pending changes');
        }
        async function applyNative() {
            if (store.state.learning) throw new Error('Finish or cancel Setup first.');
            if (!Object.keys(s.draft).length) return message('No changes to apply.');
            message('Applying and checking the sound settings …');
            try {
                const result = await audio.apply(bindings(), s.draft, s.base);
                s.draft = {}; s.base = {}; await read();
                message(result.count + ' controls applied · values confirmed');
            } catch (e) {
                s.draft = {}; s.base = {};
                try { await read(); } catch (readError) { log.warn(readError); }
                throw e;
            }
        }
        async function apply() { return s.page === 0 || s.page === 2 && s.dspDraft ? applyDsp() : applyNative(); }
        function page(i) {
            const target = (i + TABS.length) % TABS.length;
            if (s.page !== target) s.profileEdit = null;
            s.page = target;
            labels(); renderLoop && renderLoop.kick();
        }
        function next() {
            if (s.busy) return;
            if (s.profileEdit) return profileCursor();
            if (s.page === 6) { s.timeSelected = (s.timeSelected + 1) % 4; renderLoop && renderLoop.kick(); return; }
            if (s.page === 3 && store.state.learning) return message('Finish or cancel the current measurement.');
            if (s.page >= 3) return;
            const key = s.page === 0 ? 'eq' : s.page === 1 ? 'tone' : 'profile';
            const size = s.page === 0 ? (s.dspDraft || s.dspConfig).bands.length : s.page === 1 ? 4 : 6;
            s.selected[key] = (s.selected[key] + 1) % size;
            renderLoop && renderLoop.kick();
        }
        function adjust(d) {
            if (s.profileEdit) return profileChar(d);
            if (s.page === 0) {
                return editDsp((v) => {
                    const b = v.bands[Math.min(s.selected.eq, v.bands.length - 1)];
                    if (s.dspParameter === 0) b.gainDb = C.clamp(Math.round((b.gainDb + d * 0.5) * 2) / 2, -12, 12);
                    else if (s.dspParameter === 1) b.frequencyHz = stepFrequency(b.frequencyHz, d);
                    else if (s.dspParameter === 2) b.q = stepQ(b.q, d, b.type);
                    else if (s.dspParameter === 3) {
                        b.type = DSP.TYPES[(DSP.TYPES.indexOf(b.type || 'peak') + d + DSP.TYPES.length) % DSP.TYPES.length];
                        if (b.type !== 'peak' && b.q > 2) b.q = 0.7;
                    } else v.preampDb = C.clamp(v.preampDb + d * 0.5, -24, 0);
                });
            }
            const c = selected(), b = bindings()[c.id];
            if (!b) return message('Assign this control in Setup.');
            const v = c.id in s.draft ? s.draft[c.id] : s.current[c.id];
            if (C.rawValue(v)) stage(c.id, C.clamp(v + d * b.direction, b.low, b.high));
        }
        function loadProfile() {
            const id = PROFILES[s.selected.profile][0];
            const savedDsp = store.state.dspProfiles[id];
            if (!/^[123]$/.test(id) || savedDsp) {
                const config = savedDsp ? JSON.parse(JSON.stringify(savedDsp.config)) : DSP.defaults();
                if (!savedDsp) {
                    config.enabled = true;
                    const gains = PROFILE_GAINS[id] || [];
                    config.bands.forEach((b, i) => { b.gainDb = gains[i] || 0; });
                }
                if (savedDsp) Object.assign(config, DSP.migrate(config));
                // Delays belong to the car, not to a sound profile.
                delete config.align; delete config.eq;
                if (s.dspConfig.align) config.align = JSON.parse(JSON.stringify(s.dspConfig.align));
                s.draft = {}; s.base = {}; s.dspBaseRevision = s.dspStatus && s.dspStatus.revision;
                s.dspDraft = config;
                return message((savedDsp && savedDsp.name || PROFILES[s.selected.profile][1]) + ' loaded as an EQ draft · press Apply to use it');
            }
            if (store.state.learning) throw new Error('Finish or cancel BMW Setup first.');
            const values = /^[123]$/.test(id) ? (() => {
                const p = store.state.profiles[id];
                if (!p) throw new Error('This preset slot is empty.');
                Object.keys(p.values).forEach((key) => {
                    if (!C.validBinding(bindings()[key]) || p.bindingIds[key] !== signature(bindings()[key])) throw new Error('This preset belongs to an older control setup. Save it again.');
                });
                return p.values;
            })() : C.preset(id, bindings());
            if (!Object.keys(values).length) throw new Error('Set up at least one sound control first.');
            Object.keys(values).forEach((key) => {
                if (!C.rawValue(s.current[key])) throw new Error('The preset controls cannot be read right now.');
                if (C.normalized(bindings()[key], values[key]) === null) throw new Error('The preset value is outside the learned range.');
            });
            // A profile replaces the complete pending edit; previously staged values never leak into it.
            s.draft = {}; s.base = {}; s.dspDraft = null;
            const busy = s.busy; s.busy = false;
            try { Object.keys(values).forEach((key) => stage(key, values[key])); } finally { s.busy = busy; }
            message(PROFILES[s.selected.profile][1] + ' ready · press Apply to use it');
        }
        function saveProfile() {
            // DSP profile save is independent of an OEM tone-control calibration.
            const slot = PROFILES[s.selected.profile][0];
            if (!/^[123]$/.test(slot)) throw new Error('Choose one of your own preset slots to save.');
            if (store.state.dspProfiles[slot] && !(s.overwrite && s.overwrite.slot === slot && Date.now() - s.overwrite.at < 8000)) {
                s.overwrite = { slot, at: Date.now() };
                return message('This slot already has a preset · save again to replace it');
            }
            s.overwrite = null;
            const config = JSON.parse(JSON.stringify(s.dspDraft || s.dspConfig));
            store.update((v) => { v.dspProfiles[slot] = { name: v.dspProfiles[slot] && v.dspProfiles[slot].name, at: new Date().toISOString(), config }; });
            message('EQ preset ' + slot + ' saved');
        }
        function editProfile() {
            const slot = PROFILES[s.selected.profile][0], profile = store.state.dspProfiles[slot];
            if (!profile) return message('Choose a saved EQ preset.');
            s.profileEdit = { slot, cursor: 0, chars: (profile.name || 'Preset ' + slot).padEnd(18).split('') };
            labels(); renderLoop.kick();
        }
        function profileCursor() {
            const edit = s.profileEdit; edit.cursor = (edit.cursor + 1) % edit.chars.length;
            renderLoop.kick();
        }
        function profileChar(direction) {
            const edit = s.profileEdit, index = PROFILE_CHARS.indexOf(edit.chars[edit.cursor]);
            edit.chars[edit.cursor] = PROFILE_CHARS[(index + direction + PROFILE_CHARS.length) % PROFILE_CHARS.length];
            renderLoop.kick();
        }
        function saveName() {
            const edit = s.profileEdit, name = edit.chars.join('').trim();
            if (!name) throw new Error('The preset name cannot be empty.');
            store.update((v) => { v.dspProfiles[edit.slot].name = name; });
            s.profileEdit = null; labels(); message('Preset name saved');
        }
        function deleteProfile() {
            const slot = s.profileEdit.slot;
            store.update((v) => { delete v.dspProfiles[slot]; });
            s.profileEdit = null; labels(); message('EQ preset deleted');
        }
        // ---- BMW sound: automatic detection (Einrichten) ----
        let detectTimer = null;
        function stopDetect() { clearInterval(detectTimer); detectTimer = null; }
        async function detectStart() {
            if (Object.keys(s.draft).length) throw new Error('Apply or discard the pending BMW sound changes first.');
            const shot = await audio.snapshot();
            if (!shot.points.length) throw new Error('No BMW sound values readable. Try Reconnect in Diagnostics.');
            s.detect = C.recorder(shot.points); s.detectResult = null; stopDetect();
            // Keeps polling while the app is in the background and the BMW menu is open.
            detectTimer = setInterval(() => {
                if (!s.detect || closing) return stopDetect();
                if (Date.now() - s.detect.startedAt > 300000) { stopDetect(); return message('Detection stopped after 5 minutes · evaluate or start again'); }
                audio.snapshot().then((x) => { if (s.detect) { C.observe(s.detect, x.points); s.detectFound = C.changedControls(s.detect).length; renderLoop && renderLoop.kick(); } }, () => {});
            }, 700);
            s.detectFound = 0;
            message('Detecting · in the BMW sound menu, move bass, treble, balance and fader one at a time, fully left and fully right');
            labels();
        }
        function detectEvaluate() {
            if (!s.detect) return detectStart();
            stopDetect();
            try { s.detectResult = C.detect(s.detect); }
            catch (e) { s.detectResult = null; s.detect = null; labels(); throw e; }
            s.detect = null; labels();
            message(s.detectResult.length + ' BMW controls found · check and save');
        }
        async function detectSave() {
            const result = s.detectResult;
            if (!result) return detectEvaluate();
            store.update((v) => {
                result.forEach((b) => {
                    Object.keys(v.bindings).forEach((k) => { if (v.bindings[k].id === b.id) delete v.bindings[k]; });
                    v.bindings[b.control] = b;
                });
                v.learning = null;
            });
            s.detectResult = null; labels(); await read();
            message('BMW sound is set up · use the controls in BMW Sound');
        }
        function detectCancel() { stopDetect(); s.detect = null; s.detectResult = null; labels(); message('Detection cancelled'); }
        // ---- CarPlay live EQ ----
        const carplayStatus = () => s.dspStatus && s.dspStatus.carplay;
        async function carplayRequest(action) {
            if (!s.dspOnline || !carplayStatus()) throw new Error('DSP service 0.6.0 not connected. Update it in MGU Store.');
            if (Date.now() - standstillAt > 4500) throw new Error('Only while parked: CarPlay has to restart briefly.');
            if (!s.carplayConfirm || s.carplayConfirm.action !== action || Date.now() - s.carplayConfirm.at > 8000) {
                s.carplayConfirm = { action, at: Date.now() };
                return message('Tap again to confirm · CarPlay restarts, about 10 seconds without sound and picture');
            }
            s.carplayConfirm = null;
            message(action === 'disable' ? 'Switching CarPlay filter off · CarPlay is restarting …' : 'Switching CarPlay filter on · CarPlay is restarting …');
            s.dspStatus = await dspRequest({ op: 'carplay', action }, Object.assign({}, dspOpts, { timeout: 60000 }));
            const cp = carplayStatus();
            message(cp.phase === 'active' ? 'CarPlay filter active · Time and EQ changes now act at once'
                : cp.enabled ? 'CarPlay filter on · ' + (cp.error || 'wartet') : 'CarPlay filter off · CarPlay runs unmodified');
        }
        function carplayToggle() { const cp = carplayStatus(); return carplayRequest(cp && cp.enabled ? 'disable' : 'enable'); }
        async function primary() {
            if (s.profileEdit) return saveName();
            if (s.page === 3) return s.detectResult ? detectSave() : s.detect ? detectEvaluate() : detectStart();
            if (s.page === 6) return timeToggle();
            if (s.page === 5) return carplayToggle();
            if (s.page === 4) {
                const file = store.export({ bindings: bindings(), learning: store.state.learning, snapshot: s.snapshot, errors: audio.errors,
                    dsp: s.dspStatus, dspOnline: s.dspOnline, bmwRoute: s.bmwSource, lastMessage: s.diagnostics });
                message('Diagnostics saved: equalizer-diagnostics.json'); log.info('diagnostic export ' + file); return;
            }
            return apply();
        }
        function labels() {
            ui.text('BTN_PROFILE_EDIT', s.profileEdit ? 'Cancel editing' : 'Edit preset');
            if (s.profileEdit) {
                [['BTN_NEXT', 'Next character'], ['BTN_DEC', 'Previous letter'], ['BTN_INC', 'Next letter'],
                 ['BTN_APPLY', 'Save name']].forEach((x) => ui.text(x[0], x[1]));
                return;
            }
            const cp = s.dspStatus && s.dspStatus.carplay;
            [['BTN_NEXT', s.page === 2 ? 'Choose preset' : s.page === 0 ? 'Choose band' : 'Choose control'],
             ['BTN_DEC', s.page === 2 ? 'Save' : s.page === 3 ? 'Cancel' : s.page === 4 ? 'Discard draft' : s.page === 5 ? 'Read status' : '−'],
             ['BTN_INC', s.page === 2 ? 'Load preview' : s.page === 3 ? 'Evaluate' : s.page === 4 ? 'Reconnect' : s.page === 5 ? 'Activate now' : '+'],
             ['BTN_APPLY', s.page === 3 ? s.detectResult ? 'Save detection' : s.detect ? 'Evaluate' : 'Start detection'
                : s.page === 4 ? 'Export diagnostics' : s.page === 5 ? cp && cp.enabled ? 'CarPlay filter off' : 'CarPlay filter on' : s.page === 6 ? 'Time correction on/off' : 'Apply'],
             ['BTN_PAGE', 'Next tab'], ['BTN_REFRESH', 'Read values']].forEach((x) => ui.text(x[0], x[1]));
        }
        const actions = {
            select(id) {
                if (s.busy || store.state.learning && s.page === 3) return;
                const i = C.CONTROLS.findIndex((c) => c.id === id); if (i < 0) return;
                if (s.page === 0 || s.page === 3 || s.page === 5) return;
                else if (!bindings()[id]) { s.selected.setup = i; page(3); }
                else s.selected[C.CONTROLS[i].group === 'eq' ? 'eq' : 'tone'] = C.CONTROLS.filter((c) => c.group === C.CONTROLS[i].group).findIndex((c) => c.id === id);
            },
            set(id, n) { if (bindings()[id]) stage(id, C.rawFromNormalized(bindings()[id], n)); },
            timeSelect(i) { if (!s.busy) { s.timeSelected = i; renderLoop && renderLoop.kick(); } },
            timeStep: (d, i) => run(async () => { s.timeSelected = i; await timeStep(d); }),
            // Tap on a slider: 0.1 ms or 5 Hz grid; the buttons do the fine work.
            timeSlide: (i, v) => run(async () => { s.timeSelected = i; await timeSet((a) => timePut(a, i, i === 3 ? Math.round(v / 5) * 5 : Math.round(v / 100) * 100)); }),
            timeStepSize() { s.timeStepIndex = (s.timeStepIndex + 1) % TIME_STEPS.length; renderLoop && renderLoop.kick(); },
            timeToggle: () => run(timeToggle), timeZero: () => run(timeReset),
            open: (i) => { if (!s.busy) page(i); },
            band(i) { if (!s.busy) { s.selected.eq = i; renderLoop && renderLoop.kick(); } },
            carplayToggle: () => run(carplayToggle),
            carplayActivate: () => run(async () => carplayRequest('activate')),
            carplayRefresh: () => run(async () => { await readDsp(); message('CarPlay status read'); }),
            detectStart: () => run(detectStart), detectEvaluate: () => run(async () => detectEvaluate()),
            detectSave: () => run(detectSave), detectCancel: () => run(async () => detectCancel()),
            gain(i, db) { editDsp((v) => { v.bands[i].gainDb = C.clamp(Math.round(db * 2) / 2, -12, 12); }); },
            parameter() { s.dspParameter = (s.dspParameter + 1) % PARAMS.length; message('EQ control: ' + PARAMS[s.dspParameter]); },
            toggleDsp() { return run(async () => setBypass(!eqOn(s.dspConfig))); },
            dspOn() { return run(async () => setBypass(true)); },
            dspBypass() { return run(async () => setBypass(false)); },
            profileEdit: editProfile, profileCancel() { s.profileEdit = null; labels(); renderLoop.kick(); }, profileName: () => run(async () => saveName()),
            profileDelete: () => run(async () => deleteProfile()),
            headroom() { editDsp((v) => { v.autoHeadroom = !v.autoHeadroom; }); },
            profile(i) { if (!s.busy) s.selected.profile = i; },
            apply: () => run(apply), next, adjust,
            flat() { editDsp((v) => { v.bands.forEach((b) => { b.gainDb = 0; }); }); },
            neutral() { if (s.page === 0) return editDsp((v) => { v.bands[Math.min(s.selected.eq, v.bands.length - 1)].gainDb = 0; }); const c = selected(); if (bindings()[c.id]) stage(c.id, bindings()[c.id].center); },
            resetBand() {
                editDsp((v) => {
                    const i = Math.min(s.selected.eq, v.bands.length - 1), d = DSP.defaults().bands[i];
                    if (d) v.bands[i] = d;
                });
            },
            discard() { if (s.busy) return; s.draft = {}; s.base = {}; s.dspDraft = null; message('Pending changes discarded'); },
            load: () => run(async () => loadProfile()),
            save: () => run(async () => saveProfile()), export: () => run(primary),
        };
        ui.onClick('BTN_NEXT', next);
        ui.onClick('BTN_PROFILE_EDIT', () => {
            if (s.page !== 2 || s.busy) return;
            if (s.profileEdit) actions.profileCancel(); else actions.profileEdit();
        });
        ui.onClick('BTN_DSP_ON', () => actions.dspOn());
        ui.onClick('BTN_BYPASS', () => actions.dspBypass());
        ui.onClick('BTN_PARAM', () => { if (s.page === 0 && !s.busy) actions.parameter(); });
        ui.onClick('BTN_DEC', () => run(async () => {
            if (s.profileEdit) profileChar(-1);
            else if (s.page === 2) saveProfile();
            else if (s.page === 3) detectCancel();
            else if (s.page === 6) await timeStep(-1);
            else if (s.page === 5) { await readDsp(); message('CarPlay status read'); }
            else if (s.page === 4) { s.draft = {}; s.base = {}; s.dspDraft = null; message('Pending changes discarded'); }
            else { s.busy = false; adjust(-1); s.busy = true; }
            labels();
        }));
        ui.onClick('BTN_INC', () => run(async () => {
            if (s.profileEdit) profileChar(1);
            else if (s.page === 2) { loadProfile(); }
            else if (s.page === 3) detectEvaluate();
            else if (s.page === 6) await timeStep(1);
            else if (s.page === 5) await carplayRequest('activate');
            else if (s.page === 4) { await audio.connect(); await read(); message(s.connected ? 'Audio connection ready' : 'No answer from audio · check Diagnostics'); }
            else { s.busy = false; adjust(1); s.busy = true; }
        }));
        ui.onClick('BTN_APPLY', () => run(primary));
        ui.onClick('BTN_PAGE', () => page(s.tabOrder[(s.tabOrder.indexOf(s.page) + 1) % s.tabOrder.length]));
        ui.onClick('BTN_REFRESH', () => run(async () => { await read(); message(s.page === 0 ? s.dspOnline ? 'EQ settings read' : 'DSP service not available · check it in MGU Store' : s.connected ? 'Current BMW sound values read' : 'No answer from BMW audio · check Diagnostics'); }));
        ctx.onTab((i) => page(s.tabOrder[i]));
        ctx.onTap((x, y) => {
            if (s.busy) return;
            const hit = s.targets.slice().reverse().find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
            if (hit) Promise.resolve().then(() => hit.act(x, y)).catch((e) => message(String(e.message || e)));
        });
        async function render() {
            const cv = ctx.canvas(1600, 520), theme = ctx.theme();
            draw(cv, theme, s, actions); await ui.image('MAIN_GFX', cv);
        }
        renderLoop = ctx.loop('MAIN', 3, render);
        ui.onVisible((name, visible) => {
            if (name !== 'MAIN') return;
            clearInterval(statusTimer);
            if (visible) {
                statusTimer = setInterval(() => {
                    if (s.busy || closing || (s.page !== 0 && s.page !== 4 && s.page !== 5 && s.page !== 6)) return;
                    Promise.all([readDsp(), readRoute()]).then(() => renderLoop.kick());
                }, 1800);
                if (Date.now() - lastRefresh > 3000 && !s.busy) run(read);
            }
        });
        if (ctx.onShutdown) ctx.onShutdown(shutdown);
        for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => shutdown().then(() => process.exit(0)));
        audio.onChange = () => {
            clearTimeout(eventTimer);
            eventTimer = setTimeout(() => { if (!s.busy && ui.isVisible('MAIN')) run(read); }, 450);
        };
        // The four-capture learning of 0.3.x is replaced by automatic detection.
        if (store.state.learning) { try { store.update((v) => { v.learning = null; }); } catch (e) { log.warn(e); } }
        labels(); render().catch((e) => log.warn(e));
        // Complete OAP initialization before trying audio services that may be absent.
        setImmediate(() => run(async () => {
            await audio.connect(); await read();
            const cp = s.dspStatus && s.dspStatus.carplay;
            message(cp && cp.autoOffAt && !cp.enabled ? cp.reason : s.dspOnline ? 'DSP service ready' : 'DSP service not available · check it in MGU Store');
        }));
    },
});
