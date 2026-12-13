'use strict';
// End-to-end UI flow with the real app and the real configuration service.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { headUnit } = require('./hu-stub');
const { Service } = require('../../native/equalizer-dsp/server');
const Core = require('../../native/equalizer-dsp/core');

async function main() {
    const root = path.resolve(__dirname, '../..'), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-ui-'));
    const out = path.resolve(root, '../qa/mapped'); fs.mkdirSync(out, { recursive: true });
    let image, speed = null, offline = false;
    const dsp = new Service({ runtime: path.join(dataDir, 'unused-run'), stateFile: path.join(dataDir, 'dsp-state.json'), carplay: false });
    // Left over from a version with an equalizer: loud bass, switched on.
    const old = Core.defaults(); old.enabled = true; old.bands[2].gainDb = 9; dsp.set(old, 0);
    const carplay = { enabled: false, phase: 'off', active: false, pid: 0, reason: '', error: '', filter: null, busy: false, bootAttempts: 0, maxBootAttempts: 2, autoOffAt: null };
    const calls = [], status = () => Object.assign(dsp.status(), { carplay: Object.assign({}, carplay) });
    const hu = headUnit(path.join(root, 'dist/equalizer'), { dataDir, sets: {}, log: { info() {}, warn() {}, error(e) { throw e; } }, image: async (n, cv) => { image = cv; } });
    hu.ui.text = async () => {};
    hu.ctx.signals = { watch: async (i, n, h) => { speed = h.statusCarSpeed2; return {}; } };
    hu.ctx.onStatusText = (t) => { hu.lastStatus = t; };
    hu.ctx.dataDir = dataDir;
    hu.ctx.dspRequest = async (q) => {
        if (offline) throw new Error('DSP service does not answer');
        if (q.op === 'set') { dsp.set(q.config, q.expectedRevision); return status(); }
        if (q.op === 'carplay') {
            calls.push(q.action); const on = q.action !== 'disable';
            Object.assign(carplay, { enabled: on, phase: on ? 'active' : 'off', active: on, pid: on ? 4242 : 0, autoOffAt: null, reason: '',
                filter: on ? { armed: 1, rate: 48000, processed_frames: 480000, bypassed_frames: 96000, dsp_blocks: 400, dsp_avg_us: 512.3, dsp_max_us: 990.1, applies: 2, rejects: 0 } : null });
        }
        return status();
    };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const press = async (n) => { assert(hu.handlers[n], n); await hu.handlers[n]({ row: 0 }); await hu.loopFn(); };
    const tap = async (key) => { const q = hu.display.pageTargets.find((x) => x.key === key); assert(q, 'target ' + key); await q.run(); await wait(20); await hu.loopFn(); };
    const shot = async (name) => {
        await hu.loopFn(); assert(!/Cannot|undefined|Invalid/.test(hu.lastStatus), name + ': ' + hu.lastStatus);
        fs.writeFileSync(path.join(out, name + '.png'), Buffer.isBuffer(image) ? image : image.png());
    };
    const near = (x, y) => assert(Math.abs(x - y) < 0.1, x + ' ~ ' + y), align = () => dsp.config.align;
    const flat = () => { assert.equal(dsp.config.eq, false); assert(dsp.config.bands.every((b) => b.gainDb === 0)); };
    try {
        hu.start(); await wait(100); await hu.loopFn();
        flat(); assert.equal(dsp.config.enabled, false, 'an old equalizer setting stops playing when the app opens');
        await shot('time-off');
        await tap('time-toggle'); assert.equal(align().enabled, true); assert.equal(dsp.config.enabled, true); flat();
        await press('BTN_INC'); near(align().leftUs, 104.17);
        await tap('time-step'); await tap('time-plus-0'); await tap('time-plus-0'); near(align().leftUs, 1104.17);
        await press('BTN_STEP'); await tap('time-minus-0'); near(align().leftUs, 1083.33);
        await tap('time-minus-1'); assert.equal(align().rightUs, 0, 'never below zero');
        await tap('time-step'); await tap('time-step'); for (let i = 0; i < 4; i++) await tap('time-plus-2'); near(align().subUs, 2000);
        await tap('time-step'); await tap('time-step'); await tap('time-plus-3'); assert.equal(align().crossoverHz, 85);
        const tuned = JSON.stringify(align());
        await tap('time-zero'); assert.equal(align().leftUs, 0); await tap('time-zero'); assert.equal(JSON.stringify(align()), tuned, 'reset can be undone');
        hu.display.onTap(1036, 308); await wait(20); near(align().subUs, 0); await hu.loopFn();
        for (let i = 0; i < 20; i++) await tap('time-plus-2'); near(align().subUs, 2083.33);
        await shot('time-filter-off');
        const kept = JSON.stringify(align());
        await press('BTN_APPLY'); assert.equal(dsp.config.enabled, false); await press('BTN_APPLY'); assert.equal(JSON.stringify(align()), kept, 'off keeps the delays'); flat();
        // ---- CarPlay: parked and confirmed only ----
        await tap('time-status'); await tap('carplay-toggle'); assert.equal(calls.length, 0, 'not parked');
        speed({ speedVehicleCentreOfGravity: 0 });
        await tap('carplay-toggle'); assert.equal(calls.length, 0, 'asks first'); await tap('carplay-toggle'); assert.deepEqual(calls, ['enable']);
        await shot('carplay-active');
        await press('BTN_PAGE'); await shot('diagnostics'); await tap('export');
        assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'time-correction-diagnostics.json'))).app, 'time-correction');
        await press('BTN_PAGE'); await shot('time-playing');
        // ---- Tripped safety check and missing service are visible on the first tab ----
        Object.assign(carplay, { enabled: false, phase: 'off', active: false, filter: null, autoOffAt: '2026-12-13T10:00:00.000Z', reason: 'Switched off automatically: CarPlay was not stable with the filter after two starts in a row.' });
        await press('BTN_REFRESH'); await shot('time-tripped');
        offline = true; await press('BTN_REFRESH'); await shot('time-offline'); await tap('time-plus-0'); assert(/not connected/.test(hu.lastStatus));
        offline = false; await press('BTN_REFRESH'); await tap('time-plus-0'); near(align().leftUs, 1187.5);
        console.log('PASS UI: time correction, undo, retired equalizer, CarPlay switch, report, safety and offline messages');
    } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}
main().then(() => process.exit(0), (e) => { console.error(e.stack); process.exit(1); });
