'use strict';

// ---------------------------------------------------------------------------
// Dementor swarm renderer.
//
// The main process sends a "pressure" value in [0,1]. We translate that into a
// target number of dementors and drift them around the screen. The more you
// ignore them, the more arrive. Clicking banishes one — but as long as
// pressure is high, the gap refills. Only a real break (pressure -> 0) clears
// them for good.
// ---------------------------------------------------------------------------

const field = document.getElementById('field');
const vignette = document.getElementById('vignette');
const plea = document.getElementById('plea');
const tpl = document.getElementById('dementor-tpl');

// Only the overlay on the primary display carries the continuous dread drone.
const AUDIO = new URLSearchParams(location.search).has('audio');

const dementors = [];
let targetCount = 0;
let maxDementors = 60;
let lastSpawn = 0;

const W = () => window.innerWidth;
const H = () => window.innerHeight;
const rand = (a, b) => a + Math.random() * (b - a);

function spawnOne() {
  const node = tpl.content.firstElementChild.cloneNode(true);
  const scale = rand(0.45, 1.05);
  const d = {
    node,
    x: rand(0, W() - 120),
    y: rand(-40, H() - 200),
    vx: rand(-0.35, 0.35),
    vy: rand(-0.18, 0.18),
    scale,
    banished: false,
  };
  // Smaller dementors drift "further away" — dimmer and slower.
  node.style.opacity = String(0.55 + scale * 0.4);
  node.addEventListener('mousedown', (e) => {
    e.preventDefault();
    banish(d);
  });
  field.appendChild(node);
  dementors.push(d);
}

function banish(d, withBurst = true) {
  if (d.banished) return;
  d.banished = true;
  d.node.classList.add('banished');
  window.dementor.banished();
  if (withBurst) {
    patronusBurst(d.x + 70 * d.scale, d.y + 64 * d.scale);
    banishSound();
  }
  setTimeout(() => {
    d.node.remove();
    const i = dementors.indexOf(d);
    if (i >= 0) dementors.splice(i, 1);
  }, 600);
}

// "Expecto Patronum!" — a silvery shockwave, radiating rays and flying sparks
// centered on the banished dementor.
function patronusBurst(cx, cy) {
  const burst = document.createElement('div');
  burst.className = 'patronus';
  burst.style.left = cx + 'px';
  burst.style.top = cy + 'px';
  burst.innerHTML =
    '<div class="rays"></div><div class="core"></div>' +
    '<div class="ring r1"></div><div class="ring r2"></div>';

  const n = 16;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div');
    s.className = 'spark';
    const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
    const dist = 70 + Math.random() * 100;
    s.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
    s.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
    s.style.animationDelay = Math.random() * 0.08 + 's';
    burst.appendChild(s);
  }
  field.appendChild(burst);
  setTimeout(() => burst.remove(), 1000);
}

// ---------------------------------------------------------------------------
// Audio — all synthesized, no asset files:
//   • a low, unsettling dread DRONE that fades in / intensifies with pressure
//   • a HEARTBEAT that quickens as pressure climbs
//   • sparse WHISPER stingers near full flood
//   • a slow BREATH, echoing the dementors' gaping-mouth inhale
//   • a cinematic dispel HIT when you banish a dementor
// ---------------------------------------------------------------------------
let actx;
let dreadLevel = 0; // latest pressure, read by the stinger schedulers
function ac() {
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}

let _noise;
function noiseBuffer(ctx) {
  if (_noise) return _noise;
  const len = ctx.sampleRate * 2;
  _noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = _noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return _noise;
}

// --- Ambient dread drone ---------------------------------------------------
let ambient = null;
function startAmbient() {
  if (ambient) return;
  const ctx = ac();
  const master = ctx.createGain();
  master.gain.value = 0.0001;
  master.connect(ctx.destination);
  const nodes = [];

  // Detuned low drone + a dissonant minor-second above for unease.
  [41.2, 41.5, 43.6, 61.7].forEach((f) => {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 160;
    const g = ctx.createGain();
    g.gain.value = 0.16;
    o.connect(lp);
    lp.connect(g);
    g.connect(master);
    o.start();
    nodes.push(o);
  });

  // Moving filtered-noise "wind / whispers" drifting across the spectrum.
  const wind = ctx.createBufferSource();
  wind.buffer = noiseBuffer(ctx);
  wind.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 700;
  bp.Q.value = 0.7;
  const wg = ctx.createGain();
  wg.gain.value = 0.08;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.06;
  const lfoG = ctx.createGain();
  lfoG.gain.value = 500;
  lfo.connect(lfoG);
  lfoG.connect(bp.frequency);
  wind.connect(bp);
  bp.connect(wg);
  wg.connect(master);
  wind.start();
  lfo.start();
  nodes.push(wind, lfo);

  ambient = { master, nodes };
  scheduleStingers();
}

function setAmbient(level) {
  if (level <= 0) return stopAmbient();
  try {
    startAmbient();
    dreadLevel = level;
    const ctx = ac();
    const target = 0.06 + level * 0.55; // grows louder the longer you ignore them
    ambient.master.gain.cancelScheduledValues(ctx.currentTime);
    ambient.master.gain.setTargetAtTime(target, ctx.currentTime, 0.8);
  } catch (e) {
    /* audio is a nicety */
  }
}

function stopAmbient() {
  dreadLevel = 0;
  clearStingers();
  if (!ambient) return;
  try {
    const ctx = ac();
    const a = ambient;
    ambient = null;
    a.master.gain.cancelScheduledValues(ctx.currentTime);
    a.master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.5);
    setTimeout(() => {
      try {
        a.nodes.forEach((n) => n.stop && n.stop());
        a.master.disconnect();
      } catch (e) {}
    }, 2000);
  } catch (e) {}
}

// --- Stingers: heartbeat, whispers, breath ---------------------------------
// Each runs on its own self-rescheduling timer while the drone is alive, and
// reads dreadLevel at fire time so it adapts as pressure changes.
let stingerTimers = [];

function scheduleStingers() {
  clearStingers();
  const every = (fn, getDelay) => {
    const run = () => {
      fn();
      stingerTimers.push(setTimeout(run, getDelay()));
    };
    stingerTimers.push(setTimeout(run, getDelay()));
  };
  // Heartbeat: kicks in past ~40% dread, interval shrinks 1500ms → 600ms.
  every(
    () => dreadLevel >= 0.4 && heartbeat(),
    () => 1500 - dreadLevel * 900
  );
  // Whispers: sparse, only near full flood.
  every(
    () => dreadLevel >= 0.55 && whisper(),
    () => 3500 + Math.random() * 5000
  );
  // Breath: slow inhale/exhale once dementors are present.
  every(
    () => dreadLevel >= 0.25 && breath(),
    () => 4500 + Math.random() * 3000
  );
}

function clearStingers() {
  stingerTimers.forEach(clearTimeout);
  stingerTimers = [];
}

// Two sub-bass thumps — lub-dub — louder with dread.
function heartbeat() {
  try {
    const ctx = ac();
    const amp = 0.22 + dreadLevel * 0.4;
    const thump = (at, gain) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(72, at);
      o.frequency.exponentialRampToValueAtTime(38, at + 0.14);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(at);
      o.stop(at + 0.25);
    };
    const t = ctx.currentTime;
    thump(t, amp);
    thump(t + 0.19, amp * 0.7);
  } catch (e) {}
}

// A sibilant, panned noise sweep — like something breathed right behind you.
function whisper() {
  try {
    const ctx = ac();
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 4;
    bp.frequency.setValueAtTime(1100, t);
    bp.frequency.linearRampToValueAtTime(2700, t + 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    n.connect(bp);
    bp.connect(g);
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 2 - 1;
      g.connect(pan);
      pan.connect(ctx.destination);
    } else {
      g.connect(ctx.destination);
    }
    n.start(t);
    n.stop(t + 0.85);
  } catch (e) {}
}

// A slow, raspy inhale → exhale that mirrors the gaping-mouth animation.
function breath() {
  try {
    const ctx = ac();
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.linearRampToValueAtTime(900, t + 0.9); // inhale rises
    bp.frequency.linearRampToValueAtTime(280, t + 2.0); // exhale falls
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.1, t + 0.7); // inhale swell
    g.gain.linearRampToValueAtTime(0.025, t + 1.05);
    g.gain.linearRampToValueAtTime(0.08, t + 1.6); // exhale
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
    n.connect(bp);
    bp.connect(g);
    g.connect(ctx.destination);
    n.start(t);
    n.stop(t + 2.2);
  } catch (e) {}
}

// --- Banish hit ------------------------------------------------------------
function banishSound() {
  try {
    const ctx = ac();
    const t = ctx.currentTime;

    // Sub-bass boom dropping in pitch — the "impact".
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.5);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.7, t + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(og);
    og.connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.65);

    // Downward-sweeping noise whoosh — the dispel.
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(3800, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.4);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.45, t + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    n.connect(bp);
    bp.connect(ng);
    ng.connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.5);
  } catch (e) {
    /* never let audio break banishing */
  }
}

function alive() {
  return dementors.filter((d) => !d.banished).length;
}

// ---------------------------------------------------------------------------
// Animation loop — drift + soft edge bounce.
// ---------------------------------------------------------------------------
function frame(ts) {
  // Top up toward the target a little at a time so a flood feels like an
  // arrival, not a pop.
  if (ts - lastSpawn > 450 && alive() < targetCount) {
    spawnOne();
    lastSpawn = ts;
  }

  const w = W();
  const h = H();
  for (const d of dementors) {
    if (d.banished) continue;
    d.x += d.vx;
    d.y += d.vy;
    if (d.x < -20 || d.x > w - 100) d.vx *= -1;
    if (d.y < -60 || d.y > h - 140) d.vy *= -1;
    d.node.style.transform = `translate(${d.x}px, ${d.y}px) scale(${d.scale})`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// Mouse pass-through management.
//
// The window is click-through by default. While the cursor is over a dementor
// we ask the main process to capture the mouse so the click registers; off a
// dementor, clicks fall through to whatever you're working on.
// ---------------------------------------------------------------------------
let clickable = false;
document.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const over = !!(el && el.closest('.dementor'));
  if (over !== clickable) {
    clickable = over;
    window.dementor.setClickable(over);
  }
});

// ---------------------------------------------------------------------------
// Pressure / clear messages from main.
// ---------------------------------------------------------------------------
window.dementor.onPressure(({ level, maxDementors: max }) => {
  maxDementors = max;
  // Ease in: even a tiny bit of overtime should summon at least one.
  targetCount = level <= 0 ? 0 : Math.max(1, Math.round(level * maxDementors));
  document.documentElement.style.setProperty('--pressure', String(level));
  plea.classList.toggle('show', level >= 0.8);
  if (AUDIO) setAmbient(level);

  // If pressure dropped, let the extras fade out from the edges inward.
  if (alive() > targetCount) {
    const extra = alive() - targetCount;
    const victims = dementors.filter((d) => !d.banished).slice(0, extra);
    for (const v of victims) banish(v, false);
  }
});

window.dementor.onClear(() => {
  targetCount = 0;
  document.documentElement.style.setProperty('--pressure', '0');
  plea.classList.remove('show');
  if (AUDIO) stopAmbient();
  for (const d of dementors.slice()) banish(d, false);
});
