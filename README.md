# AUREUM — The Aureate Standard

A duo productivity, focus timer, life-log sanctuary, and 100-tier progression web application powered by Firebase, Chart.js, Tailwind CSS, and the Web Audio API.

## Project Structure

```text
Aureum/
├── index.html          # Main application shell (modals, sidebar HUD, 6 workspace tabs)
├── package.json        # Project metadata and local dev server script
├── README.md           # Project documentation
├── firestore.rules     # Cloud Firestore security rules — source of truth for database access
├── assets/
│   └── favicon.svg     # Aureum vector emblem icon
├── css/
│   ├── themes.css      # 10 dual-tone color themes, custom SVG cursors, theme accent utilities
│   └── styles.css      # Core layout, glass/HUD cards, animations, badges, journal book, scrollbars
└── js/
    ├── config.js       # DOM selector helper ($), Firebase initialization, rating & badge catalogs
    ├── state.js        # Shared application state, user settings, and real-time listener handles
    ├── utils.js        # Date/hour formatting, press-and-hold repeaters, right-drag scrolling, rating UI
    ├── choreMultiplier.js # Monthly chore-hours → allowance multiplier engine (tiers, monthly breakdown, aggregation)
    ├── effects.js      # HTML5 Canvas particle burst engine, dynamic SVG background patterns, theme/cursor appliers
    ├── audio.js        # Web Audio API synthesizer (12 multi-oscillator tones), mute toggle, desktop notifications
    ├── insights.js     # Aureate Insights synthesis (logs + habit thermostat) and the Horizon bento card renderer
    ├── badges.js       # Relics achievement grid renderer, toast notifications, unlock evaluator
    ├── todos.js        # Scratchpad task list CRUD and Firestore synchronization
    ├── pomodoro.js     # Pomodoro timer engine, hourglass presets, unlogged focus export, spectator sync & 250ms UI loop
    ├── charts.js       # Chart.js analytics (Work Analytics & Sanctuary Trends) and monthly goal gauge
    ├── journal.js      # Two-page Chronicle Journal book reader and daily reflection saving
    ├── horizon.js      # Horizon forecasts: earning trajectory, sweet-spot windows, duration distribution & SVG charts
    ├── ledger.js       # Crucible/Sanctuary logging handlers and filterable History Ledgers
    ├── settings.js     # Forge settings management, status preset picker modal, avatar customization
    └── app.js          # Authentication lifecycle, Duo HUD listeners, personal card thermostat info popup, tab router, and main data loader

tests/
├── chore-multiplier.test.js  # Node test-runner unit tests for tier boundaries & retroactive allowance payouts
├── horizon.test.js           # Forecast math, sweet-spot windows, duration bands & duo merging
└── thermostat.test.js        # 6-state habit thermostat priority waterfall, thresholds & rolling windows
```

## Horizon Analytics

The **Horizon** tab consolidates every forecast and visualization:

- **Monthly Earning Trajectory** — cumulative actual payout through today plus a dashed projection of base allowance, chore tier and month-end payout at the current daily pace (hard-capped at `monthlyCash × maxBonusCapPct%`).
- **Time-of-Day Sweet Spot** — 24-hour quality/effort bars with peak-clarity and high-strain window callouts.
- **Preferred Focus Duration** — session counts and average quality across `<20m`, `20–35m`, `35–55m`, `55–85m`, and `85m+` bands (Pomodoro history first, work-log durations as fallback).
- **Chronicle Analytics & Aureate Insights** — the relocated Chart.js panels and insight bento cards, scoped by the North / Cream / Duo Combined toggle or the active user.


## Running Locally

Because Aureum uses standard browser-native HTML, CSS, and JavaScript files with CDN libraries, no build step is required:

1. **Using Node/NPX:**
   ```bash
   npm start
   ```
2. **Using Python:**
   ```bash
   python -m http.server 3000
   ```
3. **Using VS Code:**
   Open `index.html` with the **Live Server** extension, or open `index.html` directly in your browser.

## Monthly Chore → Allowance Multiplier

Every 10 hours of logged chores in the active calendar month unlocks a **+5%** retroactive bonus on the month's entire base work allowance, capped at **Tier 5 (+25% at 50h)**. Chore hours reset automatically on the 1st of each month. The multiplier is derived from logs on every realtime snapshot, so adding, deleting, or editing a chore log recalculates the tier and payout immediately.

## Payoff Receipt Settlement (Firestore)

The receipt's **Mark as Paid** switch stores one record per calendar month on the shared guild document both partners already read and write:

```
activity_feed/latest {
  receiptSettlements: { '2026-11': { paid, paidAt, markedBy } }
}
```

The write is `set({ receiptSettlements: { [YYYY-MM]: record } }, { merge: true })`, so the guild ticker's `reactions` map and every other month stay untouched. The document therefore needs blanket `read`/`write` access for both partners, which the deployed rules already grant — see `match /activity_feed/{docId}` in [`firestore.rules`](firestore.rules).

A denied write never fails silently: the switch reverts, a **"Settlement not saved"** toast appears, and the console logs `[Aureum] Payoff receipt settlement write failed for YYYY-MM: …`. A saved toggle also stays in its `is-saving` state until a snapshot actually carries the write (10 s safety net), so a late or stale snapshot cannot flip the switch back.

The settlement map is streamed through `AureumStore.onActivityFeed(...)` in `js/firestore.js`, the same single listener that feeds the guild ticker — no module opens its own `activity_feed` subscription.

Local assets are cache-busted with `?v=` in `index.html` (currently `2.1.5`); bump it together with `package.json` whenever a JS/CSS fix ships.

## Firestore Security Rules

[`firestore.rules`](firestore.rules) is the **source of truth** for the database rules — deploy from that file, and edit it there rather than in the Firebase console so the repository and the deployed ruleset never drift.

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isAllowedUser() {
      return request.auth != null
        && (request.auth.uid == 'ioxjbBLDH0NDLDWVoYCjq8p3PYU2'
          || request.auth.uid == 'GS4Y81xQ5MfKxt4HJelHPF6NC5s1');
    }
    ...
  }
}
```

- `isAllowedUser()` requires a signed-in session whose UID is one of the two provisioned partner accounts.
- `read, write` is granted through that helper on exactly five paths: `logs/{logId}`, `settings/{userId}`, `activity_feed/{docId}`, `skillDomains/{domainId}`, and `skillNodes/{nodeId}`. Every other path is denied by default.
- Anything new the app needs (a new collection, or a shared field such as `receiptSettlements`) must be reflected in that file before it will persist.

## Testing

Unit tests use the built-in Node test runner (Node 18+) and require no dependencies:

```bash
npm test
```
