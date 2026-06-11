'use strict';

const {
  app,
  Tray,
  Menu,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  nativeImage,
  screen,
} = require('electron');
const path = require('path');
const Store = require('./store');

// ---------------------------------------------------------------------------
// Configuration
//
// Real mode is tuned for an actual work day. Demo mode (DEMENTOR_DEMO=1 or the
// tray toggle) compresses everything ~10x so you can show the whole escalation
// arc in under a minute on stage.
// ---------------------------------------------------------------------------
const CONFIG = {
  real: {
    pollMs: 2000, // how often we sample idle time
    breakIdleSec: 120, // idle this long => counts as a real break
    workLimitSec: 50 * 60, // work this long with no break => dementors start
    floodRampSec: 5 * 60, // seconds after the limit until the screen floods
    maxDementors: 60, // full-flood count
  },
  demo: {
    pollMs: 1000,
    breakIdleSec: 8,
    workLimitSec: 20,
    floodRampSec: 40,
    maxDementors: 50,
  },
};

let demoMode = process.env.DEMENTOR_DEMO === '1';
let cfg = demoMode ? CONFIG.demo : CONFIG.real;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let tray = null;
let statsWin = null;
let store = null;

let paused = false;
let pollTimer = null;

// Continuous work accumulator (ms) since the last break.
let workMs = 0;
let lastTickAt = Date.now();
let lastIdleSec = 0;

// Tracks whether we're currently inside a recorded work session / break so we
// can persist clean start/end events.
let inBreak = false;
let workSessionStart = null;
let breakStart = null;

// ---------------------------------------------------------------------------
// Overlay window — transparent, full-screen, always on top, click-through
// everywhere except over a dementor.
// ---------------------------------------------------------------------------
// One overlay window per display, so the dementors haunt every screen.
let overlays = [];

function makeOverlayWindow(display, isAudio) {
  const { x, y, width, height } = display.bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-overlay.js'),
      contextIsolation: true,
      // Dementors arrive without a click, so the dread drone must autoplay.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win._displayId = display.id;
  // Only one screen carries the continuous ambient drone (avoids phasing /
  // double volume); banish hits still fire on whichever screen you click.
  win.loadFile(path.join(__dirname, 'overlay.html'), {
    search: isAudio ? 'audio=1' : '',
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  return win;
}

function createOverlays() {
  destroyOverlays();
  const primaryId = screen.getPrimaryDisplay().id;
  overlays = screen.getAllDisplays().map((d) => makeOverlayWindow(d, d.id === primaryId));
}

function destroyOverlays() {
  for (const w of overlays) {
    if (!w.isDestroyed()) w.destroy();
  }
  overlays = [];
}

function rebuildOverlays() {
  const wasVisible = overlays.some((w) => !w.isDestroyed() && w.isVisible());
  createOverlays();
  if (wasVisible) showOverlay();
}

// The renderer asks us to (un)capture the mouse for *its own* window depending
// on whether the cursor is hovering a dementor on that screen.
ipcMain.on('overlay:set-clickable', (e, clickable) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(!clickable, { forward: true });
});

// Renderer tells us a dementor was banished — count it toward the session.
ipcMain.on('overlay:banished', () => {
  if (!store) return;
  store.bumpBanished();
  refreshStats();
});

function showOverlay() {
  if (!overlays.length) createOverlays();
  for (const w of overlays) {
    if (!w.isDestroyed() && !w.isVisible()) w.showInactive();
  }
}

function hideOverlay() {
  for (const w of overlays) {
    if (w.isDestroyed()) continue;
    if (w.isVisible()) {
      w.webContents.send('overlay:clear');
      w.hide();
    }
  }
}

function sendPressure(level, maxDementors) {
  for (const w of overlays) {
    if (!w.isDestroyed()) w.webContents.send('overlay:pressure', { level, maxDementors });
  }
}

// ---------------------------------------------------------------------------
// Core loop — sample idle time and run the work/break state machine.
// ---------------------------------------------------------------------------
function tick() {
  const now = Date.now();
  const dt = now - lastTickAt;
  lastTickAt = now;

  const idleSec = powerMonitor.getSystemIdleTime();
  lastIdleSec = idleSec;

  const onBreak = idleSec >= cfg.breakIdleSec;

  if (onBreak) {
    // --- User is resting ---
    if (!inBreak) {
      // Transition: work -> break. Close out the work session.
      inBreak = true;
      breakStart = now - idleSec * 1000; // break really began when input stopped
      if (workSessionStart && workMs > 0) {
        store.addWork(workSessionStart, breakStart, workMs);
      }
      workSessionStart = null;
      workMs = 0;
      hideOverlay();
      updateTray();
    }
  } else {
    // --- User is actively working ---
    if (inBreak) {
      // Transition: break -> work. Close out the break.
      inBreak = false;
      const breakEnd = now - idleSec * 1000;
      if (breakStart) store.addBreak(breakStart, breakEnd, breakEnd - breakStart);
      breakStart = null;
      workSessionStart = now;
    }
    if (!workSessionStart) workSessionStart = now;

    // We're under the break threshold, so count this whole interval as work.
    workMs += dt;

    runEscalation();
    updateTray();
  }

  refreshStats();
}

function runEscalation() {
  const workSec = workMs / 1000;
  const overSec = workSec - cfg.workLimitSec;

  if (overSec <= 0) {
    sendPressure(0, cfg.maxDementors);
    hideOverlay();
    return;
  }

  // 0 at the limit, 1 once we've ramped past floodRampSec.
  const level = Math.min(1, overSec / cfg.floodRampSec);
  showOverlay();
  sendPressure(level, cfg.maxDementors);
}

function startLoop() {
  stopLoop();
  lastTickAt = Date.now();
  pollTimer = setInterval(tick, cfg.pollMs);
}

function stopLoop() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
function trayTitle() {
  if (paused) return '🌙';
  const workMin = Math.floor(workMs / 60000);
  const limitMin = Math.floor(cfg.workLimitSec / 60);
  if (workMs / 1000 > cfg.workLimitSec) return '🫥'; // dementors active
  return workMin >= 1 ? `🪄 ${workMin}m` : '🪄';
}

function updateTray() {
  if (tray) tray.setTitle(trayTitle());
}

function buildMenu() {
  const todays = store ? store.today() : { workMs: 0, breakMs: 0, breaks: 0, banished: 0 };
  return Menu.buildFromTemplate([
    {
      label: paused ? '▶  Resume watching' : '⏸  Pause watching',
      click: () => togglePause(),
    },
    { type: 'separator' },
    {
      label: `Today: ${fmtDur(todays.workMs)} worked · ${todays.breaks} breaks`,
      enabled: false,
    },
    {
      label: `Dementors banished: ${todays.banished}`,
      enabled: false,
    },
    { label: 'Open stats…', click: () => openStats() },
    { type: 'separator' },
    {
      label: 'Demo mode (fast)',
      type: 'checkbox',
      checked: demoMode,
      click: () => toggleDemo(),
    },
    {
      label: 'Summon dementors now (test)',
      click: () => {
        workMs = cfg.workLimitSec * 1000 + 1000;
        if (!workSessionStart) workSessionStart = Date.now();
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function refreshMenu() {
  if (tray) tray.setContextMenu(buildMenu());
}

function togglePause() {
  paused = !paused;
  if (paused) {
    stopLoop();
    hideOverlay();
    workMs = 0;
    workSessionStart = null;
  } else {
    workMs = 0;
    lastTickAt = Date.now();
    startLoop();
  }
  updateTray();
  refreshMenu();
}

function toggleDemo() {
  demoMode = !demoMode;
  cfg = demoMode ? CONFIG.demo : CONFIG.real;
  workMs = 0;
  workSessionStart = null;
  hideOverlay();
  if (!paused) startLoop();
  updateTray();
  refreshMenu();
}

// ---------------------------------------------------------------------------
// Stats window
// ---------------------------------------------------------------------------
function openStats() {
  if (statsWin && !statsWin.isDestroyed()) {
    statsWin.show();
    statsWin.focus();
    return;
  }
  statsWin = new BrowserWindow({
    width: 420,
    height: 560,
    title: 'Dementor — Stats',
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-stats.js'),
      contextIsolation: true,
    },
  });
  statsWin.loadFile(path.join(__dirname, 'stats.html'));
  statsWin.on('closed', () => {
    statsWin = null;
  });
}

function refreshStats() {
  if (statsWin && !statsWin.isDestroyed()) {
    statsWin.webContents.send('stats:update', liveStats());
  }
  refreshMenu();
}

function liveStats() {
  const t = store ? store.today() : { workMs: 0, breakMs: 0, breaks: 0, banished: 0 };
  return {
    today: t,
    history: store ? store.history(7) : [],
    live: {
      paused,
      demoMode,
      workMs,
      workLimitSec: cfg.workLimitSec,
      onBreak: inBreak,
      idleSec: lastIdleSec,
    },
  };
}

ipcMain.handle('stats:get', () => liveStats());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fmtDur(ms) {
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${m}m`;
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  if (app.dock) app.dock.hide(); // menu-bar-only, no dock icon

  store = new Store(path.join(app.getPath('userData'), 'sessions.json'));

  tray = new Tray(nativeImage.createEmpty());
  tray.setTitle(trayTitle());
  tray.setToolTip('Dementor — take breaks or else');
  refreshMenu();

  createOverlays();
  startLoop();

  // Keep overlays in sync as monitors are plugged in, unplugged or rearranged.
  screen.on('display-added', rebuildOverlays);
  screen.on('display-removed', rebuildOverlays);
  screen.on('display-metrics-changed', rebuildOverlays);

  powerMonitor.on('lock-screen', () => hideOverlay());
  powerMonitor.on('suspend', () => {
    workMs = 0;
    workSessionStart = null;
    hideOverlay();
  });
});

// Don't quit when all windows close — we're a background agent.
app.on('window-all-closed', (e) => {
  // no-op: keep running in the tray
});
