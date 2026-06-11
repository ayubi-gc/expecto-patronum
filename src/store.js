'use strict';

const fs = require('fs');

// Tiny JSON-file-backed store for work/break sessions. No deps, synchronous
// writes — fine for the volume of events this app produces.
class Store {
  constructor(file) {
    this.file = file;
    this.data = { work: [], breaks: [], banished: {} };
    this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = Object.assign({ work: [], breaks: [], banished: {} }, parsed);
    } catch {
      // First run or corrupt file — start fresh.
    }
  }

  _save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data));
    } catch (e) {
      // Don't let a write failure take down the watcher.
      console.error('store write failed:', e.message);
    }
  }

  static dayKey(ts = Date.now()) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }

  addWork(start, end, durationMs) {
    if (durationMs < 1000) return; // ignore noise
    this.data.work.push({ start, end, ms: durationMs, day: Store.dayKey(start) });
    this._save();
  }

  addBreak(start, end, durationMs) {
    if (durationMs < 1000) return;
    this.data.breaks.push({ start, end, ms: durationMs, day: Store.dayKey(start) });
    this._save();
  }

  bumpBanished(day = Store.dayKey()) {
    this.data.banished[day] = (this.data.banished[day] || 0) + 1;
    this._save();
  }

  today() {
    const key = Store.dayKey();
    const work = this.data.work.filter((w) => w.day === key);
    const breaks = this.data.breaks.filter((b) => b.day === key);
    return {
      workMs: work.reduce((s, w) => s + w.ms, 0),
      breakMs: breaks.reduce((s, b) => s + b.ms, 0),
      sessions: work.length,
      breaks: breaks.length,
      banished: this.data.banished[key] || 0,
    };
  }

  // Last `n` days, newest first — used by the stats window's history list.
  history(n = 7) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = Store.dayKey(d.getTime());
      const work = this.data.work.filter((w) => w.day === key);
      const breaks = this.data.breaks.filter((b) => b.day === key);
      out.push({
        day: key,
        workMs: work.reduce((s, w) => s + w.ms, 0),
        breaks: breaks.length,
        banished: this.data.banished[key] || 0,
      });
    }
    return out;
  }
}

module.exports = Store;
