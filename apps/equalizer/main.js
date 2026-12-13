'use strict';
// Time correction for CarPlay music. The delays run in the mgu-equalizer-dsp service and its
// CarPlay filter; that service can also equalize, which this app always keeps flat.
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { draw } = require('./view');
const DSP = require('./kit/dsp-client');

const TABS = ['Time', 'CarPlay', 'Diagnostics'];
const TIME_STEP_US = 1e6 / 48000;   // one sample of CarPlay music
const TIME_STEPS = [[1, '0.02 ms / 1 Hz'], [5, '0.10 ms / 5 Hz'], [24, '0.50 ms / 10 Hz']], HZ_STEPS = [1, 5, 10];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

mgu.run({
    start(ctx) {
        const { ui, log } = ctx;
        const s = { page: 0, tabs: TABS, version: ctx.spec.version, status: 'Connecting to the audio service …', busy: false,
            targets: [], timeSelected: 0, timeSteps: TIME_STEPS, timeStepIndex: 1, timeUndo: null,
            dspOnline: false, dspStatus: null, dspConfig: DSP.defaults(), dspError: '', diagnostics: '', carplayConfirm: null };
        const dspOpts = { runtime: ctx.dspRuntime || process.env.MGU_DSP_RUNTIME || DSP.RUNTIME };
        const dspRequest = ctx.dspRequest || DSP.request;
        let renderLoop, lastRefresh = 0, statusTimer, standstillAt = 0, closing = false, statusReading = null;
        ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
            statusCarSpeed2(info) { standstillAt = info && info.speedVehicleCentreOfGravity === 0 ? Date.now() : 0; }
        }, null, { pollMs: 2000 }).catch(() => {});
        const kick = () => { if (renderLoop) renderLoop.kick(); };
        function message(text) { s.status = text; if (ctx.onStatusText) ctx.onStatusText(text); kick(); }
        async function run(fn) {
            if (s.busy) return;
            s.busy = true; kick();
            try { return await fn(); } catch (e) { s.diagnostics = String(e.message || e); message(s.diagnostics); log.warn(s.diagnostics); }
            finally { s.busy = false; kick(); }
        }
        function readDsp() {
            if (statusReading) return statusReading;
            statusReading = Promise.resolve().then(async () => {
                try {
                    s.dspStatus = await dspRequest({ op: 'status' }, dspOpts);
                    s.dspConfig = DSP.migrate(s.dspStatus.config); s.dspOnline = true; s.dspError = '';
                } catch (e) { s.dspOnline = false; s.dspError = String(e.message || e); }
                finally { statusReading = null; lastRefresh = Date.now(); }
            });
            return statusReading;
        }
        // Every write carries a flat EQ: an equalizer setting from an older version can never keep playing.
        async function write(align) {
            const next = DSP.defaults();
            next.enabled = align.enabled; next.align = align; next.eq = false;
            s.dspStatus = await dspRequest({ op: 'set', config: next, expectedRevision: s.dspStatus.revision }, dspOpts);
            s.dspConfig = DSP.migrate(s.dspStatus.config);
        }
        async function retireEq() {
            const c = s.dspConfig;
            if (!s.dspOnline || !c.enabled || c.eq === false) return;
            await write(timeConfig()); log.info('equalizer settings of an older version switched off');
        }
        // ---- Time correction: every step is applied at once so it can be tuned by ear ----
        const timeConfig = () => Object.assign(DSP.alignDefaults(), s.dspConfig.align);
        async function timeSet(fn, keepUndo) {
            if (statusReading) await statusReading;
            if (!s.dspOnline || !s.dspStatus) throw new Error('Audio service not connected. Check Diagnostics.');
            const align = timeConfig(); fn(align);
            if (!keepUndo) s.timeUndo = null;
            await write(align);
            const cp = s.dspStatus.carplay;
            message(!align.enabled ? 'Time correction OFF · settings are kept'
                : cp && cp.phase === 'active' ? 'Time correction ON for CarPlay music' : 'Saved · switch on the filter in the CarPlay tab to hear it');
        }
        const timeGrid = (us, lo) => clamp(Math.round(Math.round(us / TIME_STEP_US) * TIME_STEP_US * 100) / 100, lo, DSP.ALIGN_MAX_US);
        function timePut(a, i, v) {
            if (i === 0) a.leftUs = timeGrid(v, 0);
            else if (i === 1) a.rightUs = timeGrid(v, 0);
            else if (i === 2) a.subUs = timeGrid(v, -DSP.ALIGN_MAX_US);
            else a.crossoverHz = clamp(Math.round(v), 40, 250);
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
        // ---- CarPlay filter ----
        const carplayStatus = () => s.dspStatus && s.dspStatus.carplay;
        async function carplayRequest(action) {
            if (!s.dspOnline || !carplayStatus()) throw new Error('Audio service not connected. Update it in MGU Store.');
            if (Date.now() - standstillAt > 4500) throw new Error('Only while parked: CarPlay has to restart briefly.');
            if (!s.carplayConfirm || s.carplayConfirm.action !== action || Date.now() - s.carplayConfirm.at > 8000) {
                s.carplayConfirm = { action, at: Date.now() };
                return message('Tap again to confirm · CarPlay restarts, about 10 seconds without sound and picture');
            }
            s.carplayConfirm = null;
            message('Switching the CarPlay filter ' + (action === 'disable' ? 'off' : 'on') + ' · CarPlay is restarting …');
            s.dspStatus = await dspRequest({ op: 'carplay', action }, Object.assign({}, dspOpts, { timeout: 60000 }));
            const cp = carplayStatus();
            message(cp.phase === 'active' ? 'CarPlay filter active · delay changes now act at once'
                : cp.enabled ? 'CarPlay filter on · ' + (cp.error || 'waiting') : 'CarPlay filter off · CarPlay runs unmodified');
        }
        const carplayToggle = () => { const cp = carplayStatus(); return carplayRequest(cp && cp.enabled ? 'disable' : 'enable'); };
        async function refresh() { await readDsp(); await retireEq(); message(s.dspOnline ? 'Status read' : 'Audio service not available · check it in MGU Store'); }
        async function report() {
            const file = path.join(ctx.dataDir, 'time-correction-diagnostics.json');
            fs.writeFileSync(file + '.tmp', JSON.stringify({ app: 'time-correction', version: s.version, created: new Date().toISOString(),
                online: s.dspOnline, status: s.dspStatus, error: s.dspError, lastMessage: s.diagnostics }, null, 2), { mode: 0o600 });
            fs.renameSync(file + '.tmp', file); message('Report saved: time-correction-diagnostics.json');
        }
        function page(i) { s.page = (i + TABS.length) % TABS.length; labels(); kick(); }
        function labels() {
            const cp = carplayStatus();
            [['BTN_APPLY', s.page === 0 ? 'Time correction on/off' : s.page === 1 ? cp && cp.enabled ? 'CarPlay filter off' : 'CarPlay filter on' : 'Save report'],
             ['BTN_PAGE', 'Next tab'], ['BTN_REFRESH', 'Read status']].forEach((x) => ui.text(x[0], x[1]));
        }
        const actions = {
            timeSelect(i) { if (!s.busy) { s.timeSelected = i; kick(); } },
            timeStep: (d, i) => run(async () => { s.timeSelected = i; await timeStep(d); }),
            // Tap on a slider: 0.1 ms or 5 Hz grid; the buttons do the fine work.
            timeSlide: (i, v) => run(async () => { s.timeSelected = i; await timeSet((a) => timePut(a, i, i === 3 ? Math.round(v / 5) * 5 : Math.round(v / 100) * 100)); }),
            timeStepSize() { s.timeStepIndex = (s.timeStepIndex + 1) % TIME_STEPS.length; kick(); },
            timeToggle: () => run(timeToggle), timeZero: () => run(timeReset),
            open: (i) => { if (!s.busy) page(i); },
            carplayToggle: () => run(carplayToggle), carplayActivate: () => run(() => carplayRequest('activate')),
            carplayRefresh: () => run(refresh), refresh: () => run(refresh), export: () => run(report),
        };
        ui.onClick('BTN_NEXT', () => { if (s.page === 0) actions.timeSelect((s.timeSelected + 1) % 4); });
        ui.onClick('BTN_STEP', () => { if (s.page === 0) actions.timeStepSize(); });
        ui.onClick('BTN_DEC', () => { if (s.page === 0) return run(() => timeStep(-1)); });
        ui.onClick('BTN_INC', () => { if (s.page === 0) return run(() => timeStep(1)); });
        ui.onClick('BTN_APPLY', () => run(async () => { await (s.page === 0 ? timeToggle() : s.page === 1 ? carplayToggle() : report()); labels(); }));
        ui.onClick('BTN_PAGE', () => page(s.page + 1));
        ui.onClick('BTN_REFRESH', () => run(refresh));
        ctx.onTab((i) => page(i));
        ctx.onTap((x, y) => {
            if (s.busy) return;
            const hit = s.targets.slice().reverse().find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
            if (hit) Promise.resolve().then(() => hit.act(x, y)).catch((e) => message(String(e.message || e)));
        });
        async function render() {
            const cv = ctx.canvas(1600, 520);
            draw(cv, ctx.theme(), s, actions); await ui.image('MAIN_GFX', cv);
        }
        renderLoop = ctx.loop('MAIN', 3, render);
        ui.onVisible((name, visible) => {
            if (name !== 'MAIN') return;
            clearInterval(statusTimer);
            if (visible) {
                statusTimer = setInterval(() => { if (!s.busy && !closing) readDsp().then(kick); }, 1800);
                if (Date.now() - lastRefresh > 3000 && !s.busy) run(readDsp);
            }
        });
        async function shutdown() { closing = true; clearInterval(statusTimer); }
        if (ctx.onShutdown) ctx.onShutdown(shutdown);
        for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => shutdown().then(() => process.exit(0)));
        labels(); render().catch((e) => log.warn(e));
        setImmediate(() => run(async () => {
            await readDsp(); await retireEq();
            const cp = carplayStatus();
            message(!s.dspOnline ? 'Audio service not available · check it in MGU Store' : cp && cp.autoOffAt && !cp.enabled ? cp.reason : 'Ready');
        }));
    },
});
