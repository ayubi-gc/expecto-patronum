# 🫥 Dementor

A macOS menu-bar app that summons dementors when you've been working too long
without a break. Ignore them and more arrive — until the screen floods and you
*have* to get up, stretch, and drink water. Takes a break, they vanish.

Runs entirely in the background. **No sudo, no accessibility permissions** —
break detection uses Electron's `powerMonitor.getSystemIdleTime()`.

## Run

```bash
npm install
npm start        # real timings (50 min work limit)
npm run demo     # fast timings — full arc in under a minute (great for demos)
```

The app lives in the menu bar (🪄 → 🫥 when dementors are active). No dock icon.

## Package a distributable

```bash
npm run dist            # -> dist/Dementor-<version>-arm64-mac.zip (Apple Silicon)
npm run dist:universal  # Intel + Apple Silicon (larger, slower build)
```

The app is **unsigned** (no Apple Developer cert needed), so first launch:
unzip, drag `Dementor.app` to `/Applications`, then **right-click → Open** once
to clear Gatekeeper's "unidentified developer" prompt. No sudo required.
`LSUIElement` is set, so it runs as a menu-bar agent with no dock icon.

## How it works

- **Work tracking** — every couple seconds we sample how long since your last
  keypress/mouse move. Active input accumulates a *work streak*; once you go
  idle past the break threshold it counts as a **break** and the streak resets.
- **Escalation** — past the work limit, a transparent full-screen overlay
  appears and dementors start drifting in. The longer you push on, the more
  arrive (a "pressure" value ramps 0→1 over `floodRampSec`). The overlay is
  click-through *except* over a dementor, so you can keep working — and swat
  the occasional one — until the flood makes that impossible.
- **Banishing** — click a dementor and a Patronus burst (shockwave, rays,
  sparks + a cinematic dispel sound) blasts it apart. It counts toward your
  daily tally — but while pressure is high the swarm refills. Only a **real
  break** clears them all.
- **Sound** — fully synthesized, no audio files. A low dread drone fades in and
  intensifies with pressure, a heartbeat quickens as you push past the limit,
  whisper stingers creep in near full flood, and a slow breath echoes the
  dementors' gaping-mouth animation. Plays on the primary display only.
- **Stats** — work time, breaks, and dementors banished are saved per day to
  `~/Library/Application Support/dementor/sessions.json` and shown in the
  stats window (tray → *Open stats…*).

## Tray menu

- **Pause / Resume watching**
- **Open stats…** — today's streak, daily totals, 7-day history
- **Demo mode (fast)** — toggle compressed timings live
- **Summon dementors now (test)** — jump straight to the escalation for testing
- **Quit**

## Tuning

Edit `CONFIG` at the top of [`src/main.js`](src/main.js):

| key            | meaning                                            |
| -------------- | -------------------------------------------------- |
| `breakIdleSec` | idle this long ⇒ counts as a break                 |
| `workLimitSec` | continuous work before dementors begin             |
| `floodRampSec` | seconds from first dementor to full screen flood   |
| `maxDementors` | how many at full flood                             |

## Demo script (90 seconds)

1. `npm run demo`, point out the 🪄 in the menu bar.
2. Keep typing/moving the mouse. At ~20s the first dementors drift in.
3. Click a couple — they dissipate. Note the count ticking up in stats.
4. Keep working: by ~60s the screen floods and the *"Expecto Patronum?"* plea
   appears — you physically can't keep going.
5. Stop touching the keyboard/trackpad for ~8s → break detected → dementors
   evaporate, menu bar returns to 🪄, stats logs the break.

## Notes / next steps

- Multi-monitor: one overlay per display, kept in sync as monitors are
  added/removed. The ambient drone plays on the primary display only (to avoid
  phasing); banish hits fire on whichever screen you click.
- Distribute as an unsigned `.app` in a `.zip` (drag to /Applications;
  first launch via right-click → Open to clear Gatekeeper). Package with
  `electron-builder` / `electron-packager` when ready.
