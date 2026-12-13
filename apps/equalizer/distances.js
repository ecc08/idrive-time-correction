'use strict';
// Tape measure -> delays. Distances in inches from the driver's head; the nearer parts wait for
// the farthest one. Kept in the app's data folder, separate from the delays themselves.
const fs = require('fs');
const path = require('path');

const INCH_PER_US = 0.0135, MIN = 10, MAX = 140;
const START = [36, 52, 72];     // only where the controls begin; nothing is applied until all three are set
function fresh() { return { values: START.slice(), set: [false, false, false], mode: '' }; }
const complete = (d) => d.set.every(Boolean);
// The farther front speaker is the reference: its side waits 0, the other side the difference;
// the subwoofer shift is how much farther (or nearer) the subwoofers are than that speaker.
function delays(d, maxUs) {
    const far = Math.max(d.values[0], d.values[1]), us = (inch) => inch / INCH_PER_US;
    const cap = (v) => Math.max(-maxUs, Math.min(maxUs, v)), raw = [us(far - d.values[0]), us(far - d.values[1]), us(d.values[2] - far)];
    return { leftUs: cap(raw[0]), rightUs: cap(raw[1]), subUs: cap(raw[2]), capped: raw.some((v) => Math.abs(v) > maxUs) };
}
class Store {
    constructor(dir) {
        this.file = path.join(dir, 'distances.json'); this.data = fresh();
        try {
            const v = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            const ok = v && Array.isArray(v.values) && v.values.length === 3 && v.values.every((n) => typeof n === 'number' && n >= MIN && n <= MAX)
                && Array.isArray(v.set) && v.set.length === 3 && v.set.every((b) => typeof b === 'boolean');
            if (ok) this.data = { values: v.values, set: v.set, mode: v.mode === 'manual' ? 'manual' : v.mode === 'distance' ? 'distance' : '' };
        } catch (_) { /* first start, or unreadable: measure again */ }
    }
    save() {
        fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file);
    }
}
module.exports = { MIN, MAX, fresh, complete, delays, Store };
