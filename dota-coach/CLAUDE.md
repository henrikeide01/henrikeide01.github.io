# Dota Coach – notes for Claude

Dota Coach is a local Dota 2 coach (Node server + browser/Electron UI) for Henrik. All user-facing text
(UI, tips, README, release notes) is **Norwegian bokmål**; code and comments are English.

## How updates reach the user

The installed app updates itself from GitHub (`src/updater.js`):

- Channel: `update.json` → repo `henrikeide01/henrikeide01.github.io`, folder `dota-coach/`, branches tried in
  order: `claude/dota-coach`, then `main`. The branch with the highest `version.json` wins.
- The app checks on start-up (auto-installs if no game is running and `autoUpdate` is on) and every 3 hours
  (then it shows a banner with an «Oppdater nå» button).
- It downloads only changed files from the exact commit, verifies each file's git blob hash, backs up what
  it replaces to `backup/`, runs `src/selftest.js` on the new code and rolls back automatically if that fails.
- Users can undo with «Angre siste oppdatering» (Oppsett) or `rollback.bat`; the version they left is then
  stored as `skipVersion` and not auto-installed again.
- If `package.json` dependencies change, `.needs-install` is written and `Dota Coach.bat` runs `npm install`.

**Nothing is shipped until `version.json` gets a higher version.** Pushing code without bumping the version
does nothing for the user.

## Releasing a change

1. Make the change. Keep the server dependency-free (Node built-ins only); Electron is the only package.
2. `npm test` must pass, and `node src/selftest.js` must print `Selvtest OK` (the updater runs it on the
   user's machine and rolls back if it fails).
3. Bump the version with Norwegian release notes (shown in the app):
   `node tools/release.js patch "Fikset …"` (or `minor` / `major` / an explicit `1.4.0`).
4. Commit and push to the `claude/dota-coach` branch (or whatever `update.json` lists first). Users get it
   on their next start, or within 3 hours if the app is already running.

Never edit files the updater treats as user data: `settings.json`, `matches/`, `cache/`, `backup/`,
`overlay-window.json`, `overlay-map-window.json`, `main-window.json`, `.installed.json`, `feedback.json`, `.shortcut-created`, `debug/`.

## Where things live

- `src/server.js` – HTTP + SSE server, GSI receiver, OpenDota cache, match history, update API.
- `src/coach/` – pure logic: `engine.js` (live state), `rules.js` (live tips), `fight.js` (fight meter),
  `recorder.js` + `analysis.js` (post-game report), `draft.js`, `items.js`, `timers.js`, `map.js`.
- `data/` – game knowledge: `knowledge.js` (patch timings, counters, power curves), `positions.js`,
  generated `heroes.json` / `items.json` / `abilities.json` / `ability-info.json` (`npm run build-data` from the
  `dotaconstants` package; `ability-info.json` gives damage types for the post-game damage breakdown).
- `public/` – dashboard (`index.html`, `js/dashboard.js`) and overlay (`overlay.html`, `js/overlay-view.js`).
- `overlay/main.cjs` – Electron app (app window + click-through overlay + tray, restarts after updates).
- `overlay/vision.cjs` + `vision-worker.mjs` + `src/vision/` – reads the hero portraits from the screen during the
  draft (`detect.js`: template matching against the hero images, `picks.js`: confirms picks over several scans) and
  posts them to `/api/draft/auto`. Tuning input: «📸 Lagre skjermbilde» writes `debug/draft-*.png` + `.json`, and
  `/api/diagnostics` has the last detection (`vision`). Test detection changes against such screenshots.
  During the draft (7.42 screen) `src/vision/draftslots.js` is used instead: ten fixed slots (geometry in fractions of
  the screen height, measured on a real 1280x720 capture), colour + brightness NCC of the upper middle of each portrait
  (the rank text covers the lower half), grey portraits (heroes only looked at) and empty slots skipped by saturation.
- `data/counters.js` + `src/coach/counters.js` – the counter knowledge base: per hero its style, threat tags, a
  tip, the items that answer it (`who` = carry/caster/offlane/support/any, `when`, Norwegian `why` naming the
  ability) and the heroes that counter it. Every claim was checked against the 7.42 ability/item text from
  dotaconstants 10.9.0 (Linken's/Lotus only vs unit-targeted spells, BKB only vs non-piercing, Break only vs passives …).
  `counterItems` filters to what the player's hero/position buys (or what its pro players buy) and drives
  «Mot fiendelaget», «Kjøp nå» (live-items rule 7) and the draft's known counters (shown as info; the old score with +2/−2 per enemy is only used without matchup data).
  When a patch changes heroes or items, re-check the affected entries against the new dotaconstants text.
- `data/matchups.json` + `src/coach/matchups.js` + `src/coach/winmodel.js` – hero-vs-hero (`g`/`w`) and hero-with-hero
  (`ag`/`aw`) results from public ranked matches per bracket (OpenDota `public_matches`, ~9 days, brackets 1–7; no
  Immortal bracket there). The draft works like dotapicks.com: `winmodel.js` turns three inputs into a win chance
  with a logistic curve – matchups (edge vs each enemy against what both heroes' win rates predict), synergy (same
  for allies) and win rate – each shrunk by n / (n + 200), brackets paired (Legend–Ancient …), averaged over a full
  draft (missing heroes count as average). The weights and letter grades are fitted by `tools/build-matchups.js`
  (older matches fit, the newest ~30 % held out; AUC and log-loss stored under `model`). Picks are ranked by the
  change in win chance (`delta`, with `parts` adding up to it), bans by what a hero adds to the enemy weighted by
  pick share. Known counters, combos, team needs and counter risk are shown as info only. Rebuild with
  `node tools/build-matchups.js --fetch <dir> [days]` then `node tools/build-matchups.js <dir>` (Node needs
  `NODE_USE_ENV_PROXY=1` behind a proxy). The explorer stops queries after ~15 s, so the fetch reads raw matches in
  small id ranges and counts them locally; the app no longer refreshes heroes from the explorer at runtime.
- 👎 on a suggestion posts to `/api/feedback` and is stored in `feedback.json`; `/api/diagnostics` includes the
  last 40 entries. Use them to fix wrong advice.
- `src/coach/skills.js` – skill order / talent / neutral item stats from OpenDota explorer rows, and the live advice.
- `tools/` – `simulate.js` / `demo.js` (fake match), `make-fixtures.js` (fake OpenDota data for tests),
  `release.js`, `rollback.js`.

## Testing without Dota

- `npm test` – unit + server + updater tests (fake OpenDota data, fake GitHub).
- `DOTACOACH_FIXTURES=<dir> node src/server.js` after `node tools/make-fixtures.js <dir>` runs the app on fake
  OpenDota data; `node tools/simulate.js --speed 30` plays a match against it.
- The user can press «Kopier diagnose» (Oppsett) and paste the JSON into the chat: it has the app version,
  recent errors and the last match reports (scores, tags), which is the best input for tuning thresholds in
  `src/coach/analysis.js` and `src/coach/fight.js`.
