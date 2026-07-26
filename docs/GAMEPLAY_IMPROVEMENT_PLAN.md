# Emoji Match — Gaming Experience Improvement Plan

Status: proposal · Target branch: `claude/gaming-experience-plan-7s5n9r`

## 1. Where the game is today

Emoji Match is a single-screen "spot the pair" game built on Phaser 3.55.2:

| Area | Current state |
|---|---|
| Scenes | `Boot` → `Preloader` → `MainMenu` → `MainGame` |
| Board | Fixed 4×4 grid, 16 emojis drawn from 40 atlas frames, exactly one pair |
| Round loop | Find the pair → stagger-out tween → new grid → score +1 |
| Timer | Fixed 30 s for the whole session, not per round |
| Scoring | `Found: N` — one point per pair, no bonus for speed |
| Persistence | High score lives in `this.registry` only |
| Canvas | Hard-coded 800×600, no Scale Manager |
| Audio | `music`, `countdown`, `match` — `.ogg` only |
| Input | Mouse/touch tap only |

The core loop is genuinely fun, but it is *flat*: every round of every session is
identical in difficulty, the session is over in 30 seconds, and nothing carries
forward between plays. Most of the improvement headroom is in **progression,
feedback, and reach** — not in rewriting the matching mechanic.

## 2. Problems worth fixing

### 2.1 Correctness bugs (these actively hurt play)

| # | Issue | Location | Impact |
|---|---|---|---|
| B1 | The answer is printed to the console every round: `console.log('Pair: ', index1, index2)` | `Game.js:199` | Anyone with devtools open trivially cheats; also noise in production |
| B2 | `this.matched` is read as a guard but **never set to `true`** | `Game.js:16`, `98`, `148` | The input lock during the match animation does nothing. Rapid taps during the 400 ms match tween can select emojis on a board that is being torn down, double-scoring or desyncing `selectedEmoji` |
| B3 | Stray `2` token left in the class body | `Preloader.js:9` | Parses as a junk class field; pure leftover, confuses readers and linters |
| B4 | Audio ships as `.ogg` only | `Preloader.js:26-28` | Safari (desktop + all iOS browsers) cannot decode Ogg Vorbis → **silent game for every iPhone/iPad player** |
| B5 | High score is `registry`-only | `Boot.js:10`, `Game.js:251` | Reset to 0 on every page refresh — the one persistent goal in the game does not persist |
| B6 | First tap both starts the timer *and* selects an emoji | `Game.js:78-79` | The clock starts before the player has read the board; the opening tap is effectively wasted |
| B7 | No visible "Game Over" state | `Game.js:237-269` | The board just flashes pink circles; players do not know the run ended, what they scored, or that tapping restarts |
| B8 | `music.ogg` is 1.7 MB and blocks the menu | `Preloader.js:26` | ~80 % of the 2.2 MB payload is loaded before anything is playable, on a "Loading …" screen with no progress bar |

### 2.2 Experience gaps

- **No difficulty curve.** Round 1 and round 20 are the same 4×4 board. Skilled
  players plateau immediately; new players get no ramp-in.
- **No reason to hurry beyond the clock.** Finding a pair in 1 s and in 8 s score
  identically, so there is no risk/reward texture.
- **No session shape.** 30 s hard stop, no way to extend a good run, no
  "one more go" hook beyond the raw high score.
- **Weak feedback.** A correct match gets a tween + sound; a *wrong* match gets
  nothing at all — no shake, no sound, no penalty. Players cannot tell a misread
  from a mis-tap.
- **Desktop-only ergonomics.** Fixed 800×600 canvas means the game is letterboxed
  or clipped on phones, which is where casual games are actually played.
- **No keyboard path.** Mouse/touch only — unplayable without a pointer.

## 3. Plan

Four phases, ordered so that each one ships something playable on its own.
Phase 1 is the highest value per hour by a wide margin.

---

### Phase 1 — Fix the foundation (~½ day) — **done**

Goal: the game is correct, silent-free on iOS, and remembers your best score.

Two things were pulled in from later phases while doing this work:

- **Phaser is now vendored locally** (`vendor/phaser.min.js`, pinned 3.55.2) instead
  of loaded from jsDelivr. This was Phase 4 item 6, but the CDN is unreachable
  from the test sandbox, so it blocked the smoke test. Same version, no behaviour
  change; the game now also works offline.
- **A stale-timer bug on replay** was found and fixed: Phaser reuses the scene
  instance, so a finished `this.timer` survived into the next run and `update()`
  drew its frozen clock before the new game started. `create()` now clears it.

1. **Remove the console cheat** (B1). Delete the `Pair:` log. If a debug view is
   wanted, gate it behind a `?debug=1` query param read once in `main.js`.
2. **Make the match guard real** (B2). Set `this.matched = true` at the top of the
   successful-match branch (`Game.js:117`), before the tween starts. `newRound()`
   already clears it. Also clear `selectedEmoji` on match so a stale reference
   cannot survive the grid rebuild.
3. **Delete the stray `2`** in `Preloader.js:9` (B3).
4. **Ship `.m4a` alongside `.ogg`** (B4). Phaser picks the first format the browser
   supports when given an array:
   ```js
   this.load.audio('music', ['assets/.../music.ogg', 'assets/.../music.m4a']);
   ```
   Encode with `ffmpeg -i in.ogg -c:a aac -b:a 96k out.m4a`. Apply to all three
   sounds. **This alone unblocks audio for every iOS player.**
5. **Persist the high score** (B5). Read `localStorage.getItem('emoji-match.highscore')`
   in `Boot.create()` with a `try/catch` (private browsing throws), write it in
   `Game.gameOver()`. Keep the registry as the in-memory mirror so no other call
   site changes.
6. **Separate "start" from "first selection"** (B6). Show a `Tap to start` prompt;
   the tap that dismisses it starts the timer and does *not* select an emoji.
7. **Wire the smoke test.** `test_headless.js` already exists but `npm test` still
   says *"no test specified"*. Point `scripts.test` at it and have it start the
   static server itself so it runs unattended.

**Done when:** a full session plays start-to-finish with audio on iOS Safari, the
high score survives a refresh, the console shows no spoilers, and `npm test`
exits 0.

---

### Phase 2 — Give the game a shape (~1–1½ days)

Goal: turn a 30-second demo into a run with a curve and a payoff.

1. **Per-round timer + time bank.** Move from one 30 s session clock to a round
   clock that *rewards speed*:
   - Start with a 30 s bank.
   - Each correct match adds `+3 s` (tune later), each wrong match costs `−2 s`.
   - The run ends when the bank hits zero.

   This converts the timer from a hard wall into the core tension, and makes a
   great run genuinely open-ended. Keep the 30 s cap on the *display* format
   (`MM:SS`) so `update()` stays simple; it currently hard-codes `30 -
   getElapsedSeconds()` at `Game.js:224`, which must become bank-relative.

2. **Difficulty ramp.** Grow the board as the score climbs:

   | Rounds | Grid | Cell | Notes |
   |---|---|---|---|
   | 1–4 | 3×3 (9) | 110 px | gentle on-ramp |
   | 5–12 | 4×4 (16) | 90 px | today's board |
   | 13–24 | 5×4 (20) | 78 px | |
   | 25+ | 5×5 (25) | 72 px | 40 frames still comfortably covers it |

   `arrangeGrid()` currently assumes 16 children and a `[4, 4]` stagger grid in
   three places (`Game.js:165`, `176`, `210`). Extract a `layoutForRound(round)`
   helper returning `{cols, rows, cellW, cellH}` and drive the group, the frame
   picker, and both stagger tweens from it. Rebuild the group between tiers
   rather than resizing it in place.

3. **Combo multiplier.** Consecutive matches under ~2.5 s each build a combo
   (×2, ×3, ×4 …), shown as a floating counter near the score. Any wrong match or
   slow match resets it to ×1. Score becomes `sum(combo)` rather than `count`,
   so the scoreboard rewards flow, not just endurance.

4. **A real game-over screen** (B7). Overlay panel with final score, high score,
   a `NEW BEST!` flourish when beaten, and `Tap to play again` that restarts
   `MainGame` directly — not a round trip through `MainMenu`. The "here's where
   the pair was" reveal stays; it is a good teaching moment.

**Done when:** a strong player can push a run past 60 s, the board visibly grows,
and the game-over screen states the score without the player guessing.

---

### Phase 3 — Feedback and feel (~1 day)

Goal: every input produces a legible reaction.

1. **Wrong-match feedback.** Short red flash + `x`-shake on the two mismatched
   emojis, a distinct low `miss.ogg/.m4a`, and the `−2 s` penalty floating up
   from the timer. Right now a wrong tap is indistinguishable from a dropped one.
2. **Time-pressure escalation.** Under 5 s remaining: pulse the timer text red,
   duck the music, raise a heartbeat layer. Currently `countdown` fires on a
   fixed `{ delay: 27 }` (`Game.js:93`) which breaks the moment the timer stops
   being a fixed 30 s — retrigger it off the bank instead.
3. **Score/streak juice.** `+1`, `+3s`, `×3` numbers tweening up and fading;
   scale-punch on `scoreText` when it changes.
4. **Near-miss hint.** After ~8 s with no match found, softly pulse one emoji of
   the pair. Anti-frustration for new players, irrelevant for good ones.
5. **Menu polish.** Sound on/off toggle (persisted next to the high score), plus
   a one-line "how to play" under the logo. There is currently no way to mute.
6. **Loading screen with a progress bar.** Use `this.load.on('progress')` to draw
   a bar, and defer `music` to a background load after `MainMenu` shows — the
   menu should not wait on 1.7 MB (B8).

**Done when:** a player who mis-taps knows instantly, and nobody stares at a
static "Loading …" for the music download.

---

### Phase 4 — Reach (~1–1½ days)

Goal: the game is playable on the devices people actually hold.

1. **Responsive canvas.** Add to `main.js`:
   ```js
   scale: {
       mode: Phaser.Scale.FIT,
       autoCenter: Phaser.Scale.CENTER_BOTH,
       width: 800,
       height: 600
   }
   ```
   Then sweep the hard-coded coordinates — `400, 300` backgrounds, `20, 20` and
   `530, 20` HUD text, the `x: 280, y: 200` grid origin — and re-anchor them to
   `this.scale.width/height`. This is the bulk of the phase's work.
2. **Portrait layout.** Below a ~0.8 aspect ratio, stack the HUD above the board
   and let the grid take the full width. Tap targets must stay ≥ 44 px.
3. **Keyboard support.** Arrow keys move a focus ring (reuse `circle1`), `Enter`/
   `Space` selects. Cheap to add once selection is decoupled from `pointerdown`.
4. **Reduce-motion respect.** Honour `prefers-reduced-motion` by shortening the
   stagger tweens (`Game.js:160-167`, `205-211`) to a quick fade.
5. **Payload trim.** `background.png` is 216 KB and `logo.png` 87 KB — re-encode
   both, and consider dropping `music` to ~64 kbps mono (it is 1.7 MB today).
   Target: **under 800 KB total**, from 2.2 MB.
6. **Housekeeping.** Delete the empty `download` file and the 1-byte
   `favicon.ico` (or replace it with a real icon). *(Pinning Phaser locally,
   originally part of this item, was done in Phase 1 — see above.)*

**Done when:** the game is playable one-handed on a phone in portrait, fully
keyboard-navigable, and the initial payload is under 800 KB.

---

## 4. Suggested order and effort

| Phase | Effort | Ships |
|---|---|---|
| 1 — Foundation | ~0.5 day | Correct game, audio on iOS, persistent high score |
| 2 — Shape | ~1–1.5 days | Time bank, difficulty ramp, combos, game-over screen |
| 3 — Feel | ~1 day | Miss feedback, juice, mute, progress bar |
| 4 — Reach | ~1–1.5 days | Responsive, portrait, keyboard, smaller payload |

Total: roughly 4–5 focused days. Each phase is independently shippable; stopping
after Phase 2 already leaves the game substantially better than it is now.

## 5. Sequencing notes

- **Phase 1 before everything.** B2 (the dead `matched` guard) will produce
  confusing bug reports the moment rounds get faster in Phase 2, and B4 means
  half of any playtest audience currently hears nothing.
- **Phase 2 changes the timer contract.** `update()` (`Game.js:214-235`) and the
  `countdown` sound trigger both assume a fixed 30 s window. Refactor them
  together in one commit rather than patching around them twice.
- **Phase 4 touches every coordinate.** Do it after the layout has stopped
  changing, or the responsive sweep gets done twice.
- **Keep the atlas headroom in mind.** 40 frames supports a 5×5 board with room to
  spare; going beyond ~6×6 would need more emoji art.

## 6. Deliberately out of scope

Worth naming so they are decisions rather than oversights:

- **Online leaderboards / accounts** — needs a backend; the game is a static
  GitHub Pages deploy today (`package.json` `deploy: gh-pages -d .`).
- **Multiplayer** — a different product.
- **Engine upgrade to Phaser 3.90+** — real benefits, but a migration risk to
  schedule on its own, not folded into gameplay work.
- **Rewriting the match mechanic** — it works. The problem is everything around it.

## 7. Verification approach

- Extend `test_headless.js` into a small Puppeteer suite: boot with no console
  errors, no failed requests, simulate a full round (tap start → tap the pair →
  assert the score increments), and assert the high score survives a reload.
- Manual matrix per phase: Chrome desktop, **Safari iOS** (the audio and scale
  cases), and Android Chrome in portrait.
- Keep `npm test` green as the gate for every phase.
