'use strict';

const $ = (id) => document.getElementById(id);

function fmtMin(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function fmtDay(key) {
  const today = new Date();
  const d = new Date(key + 'T00:00:00');
  const diff = Math.round((today.setHours(0, 0, 0, 0) - d.getTime()) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
}

function render(data) {
  const { today, history, live } = data;

  // Status pill
  const status = $('status');
  if (live.paused) {
    status.textContent = 'paused';
    status.className = 'status';
  } else if (live.onBreak) {
    status.textContent = `on a break (${live.idleSec}s)`;
    status.className = 'status break';
  } else if (live.workMs / 1000 > live.workLimitSec) {
    status.textContent = 'dementors summoned';
    status.className = 'status danger';
  } else {
    status.textContent = live.demoMode ? 'watching · demo' : 'watching';
    status.className = 'status';
  }

  // Current streak + progress toward the limit
  $('streak').textContent = fmtMin(live.workMs);
  const pct = Math.min(100, (live.workMs / 1000 / live.workLimitSec) * 100);
  $('bar-fill').style.width = pct + '%';
  $('streak-hint').textContent =
    pct >= 100
      ? 'the dementors are here — take a break to banish them'
      : `${Math.round(pct)}% of the way to the dementors`;

  // Today cards
  $('today-work').textContent = fmtMin(today.workMs);
  $('today-breaks').textContent = today.breaks;
  $('today-banished').textContent = today.banished;

  // 7-day history
  const max = Math.max(1, ...history.map((h) => h.workMs));
  $('history-list').innerHTML = history
    .map((h) => {
      const w = Math.round((h.workMs / max) * 100);
      return `<div class="row">
        <div class="day">${fmtDay(h.day)}</div>
        <div class="track"><span style="width:${w}%"></span></div>
        <div class="val">${fmtMin(h.workMs)}</div>
      </div>`;
    })
    .join('');
}

window.dementor.get().then(render);
window.dementor.onUpdate(render);
