# 0041: Speed is measured with a synthetic bench; app files are cached by a version tag and preloaded, and the session list, the running dot and large-session saves do less work per event

- Status: Accepted
- Date: 2026-12-08
- Related: `server/index.js` (`assetTag`, `moduleGraph`, `serveStatic`), `server/store.js` (`streamDelay`, `sizes`), `server/orchestrator.js` (the save at the end of `#onEvent`), `public/js/main.js` (`SessionRow`), `public/js/ui.js` (`ago`), `public/css/app.css` (`.sess .dot`, `@keyframes pulse`), `test/measure/speed.js`, `test/measure/speed-data.js`, `test/measure/speed-server.js` (the bench), `test/helpers.js` (`startTestApp` options `home` and `record`), `test/speed.test.js`

## Context

Users said the app is slow to start and slow overall. Two earlier speed fixes were made without numbers before and after, so nobody could say what they changed. This record adds a bench that can be run again, records what it measured before any change, and changes only what the numbers pointed at.

## Measurement

`npm run bench:speed` (`test/measure/speed.js`, not part of `npm test`) uses no AI and never starts a real CLI: the server runs in a child process through `startTestApp` (fake CLIs only, `OFFICE_CREW_FAKE_ONLY` set, CLI detection off), on a synthetic data folder it writes first, and with the user folder pointed at a synthetic one. The data has 10, 100 or 500 sessions with 20 to 3,000 messages each (markdown answers, thinking and tool blocks with outputs up to 4,000 characters, usage), team and solo sessions, 8 extra agents, a task board, role notes, project memory and 60 skills. Streaming uses a mock team of four stages.

For each size it measures:

- (a) server start to the first `/api/bootstrap` answer (median of the runs, with and without `sessions/index.json`), the bootstrap size, and the time to get the first and the largest session;
- (b) the browser: the installed Chrome or Edge, headless, with a new temporary profile, driven over the DevTools protocol. Time from navigation until the session list and the first session are in the page, on an empty cache and on reloads (median), the number and size of files, and the bytes actually transferred;
- (c) switching sessions by clicking the session list: the largest session, the second largest, and back;
- (d) one mock-team run in the largest session and one in the most recent session: server CPU time and the browser main thread's busy time (`Performance.getMetrics` `TaskDuration`) per streamed text delta;
- (e) server memory (RSS) after start and at the end, and the browser's JS heap.

It also records how busy the whole PC was (all cores) for 2 seconds before each size and during it, because other programs running on the same PC move the numbers a lot. The bench was run on one laptop: Windows 11, 20 logical cores, 16 GB, Node.js 25.9.0, headless Chrome. It was not run on Node.js 20.

## What the numbers showed before any change

The left side of each cell in the table under Results is the code before this change. The server answered the first `/api/bootstrap` about 0.2 s after it started at every size, so the server start was not where the time went. Reopening the app took 0.27 to 0.28 s to show the session list, and up to 3.4 s in an earlier round while other programs kept the PC busy. While a mock team streamed, the browser's main thread spent 34 to 87 ms per text delta, and the server spent 6.5 to 8.6% of a core in the largest session.

Profiling the browser (CPU profile, trace, and the same run with parts of the page turned off) showed:

- Every app open downloaded all 65 files (about 2.3 MB) again: they were served with `Cache-Control: no-cache` and no `ETag` or `Last-Modified`, so the browser could not even revalidate them. The modules arrived in waves, each import found only after its parent arrived.
- While any session ran, the browser's main thread stayed busy between deltas. With 500 sessions it was about 36% of one core in the most recent (small) session; hiding the session list brought it to 28%, turning off the running dot's animation to 31%, turning off every animation to 26%. The list re-rendered all its rows on every event (500 rows, each formatting its date with a new `Intl` formatter), and the running dot animated `box-shadow`, which the browser recomputes on the main thread every frame.
- In a large session (15 MB, 2,464 messages) the server spent about 8% of a core while streaming, mostly turning the whole session into JSON and writing it again every 800 ms.

## Decision

1. **App files are cached by a version tag.** When the server sends the app shell (`index.html`), it computes a tag from the path, size and modification time of every file under `public/` (`assetTag`) and rewrites the stylesheet, first script and import map addresses to `/v/<tag>/...`. Other modules use relative imports, so they follow the first script's address. A request with the current tag gets `Cache-Control: public, max-age=31536000, immutable`; the tag is stripped and the same file is served. The shell itself stays `no-cache` (it carries the token), so a changed file gives a new tag on the next load and new addresses. A request with an old tag gets the current file with `no-cache`. Addresses without a tag (icon, manifest) get a weak `ETag` from size and modification time, and `304` when it matches.
2. **The shell lists the modules it will load.** The server follows the static `import ... from` lines from the first script (bare names through the shell's import map, dynamic `import()` left out) and adds a `<link rel="modulepreload">` for each, so the browser asks for all of them at once instead of wave by wave (`moduleGraph`, computed once per tag). The list is read asynchronously and started as soon as the server listens, so it is ready before the app window asks for the shell: a first version read the 45 modules synchronously while answering the first shell request of a new server process, which held that answer for about 20 ms and, in 2 of 8 tries, for about 0.7 s.
3. **A session list row redraws only when it changed** (`SessionRow`): when its session object (a new object on every `session` event), being the open session, running, its time text or the language changed. The date formatter behind the time text is kept per language instead of made on every call (`ago`); the text is the same.
4. **The running dot animates size and opacity** of a ring (`.sess .dot::after`) instead of `box-shadow`, so the compositor can draw it without the main thread. It looks the same: a ring that grows and fades.
5. **Saves while a CLI streams get rarer for large sessions** (`streamDelay`): the save after each CLI event waits 1 ms per 4,096 characters of the session's JSON on its last write, at least 800 ms as before and at most 4 seconds. Sessions under about 3.3 million characters are unchanged. The count is characters, not bytes, so a session with much Korean text is larger on disk than the count says and gets a shorter wait than its file size suggests. Every other save (a message ending, a run stopping, approvals) keeps its own short delay and moves an already scheduled save earlier; closing the app writes everything at once as before.

The data format does not change.

## Results

Rounds 4 and 5 of the bench on 2026-12-08: both versions copied to the same drive and run one after the other, in alternating order. Each cell is the lowest of the two rounds, number by number (`npm run bench:speed -- --compare before4.json,before5.json after4.json,after5.json` gives the full table), because other programs on the PC slowed some rounds. Three earlier rounds pointed the same way, except for the empty-cache open, which led to the last sentence of decision 2.

| | 10 sessions | 100 sessions | 500 sessions |
| --- | --- | --- | --- |
| Messages; session files, MB; largest session (messages, MB) | 3315; 18.5; 1852, 10.8 | 21569; 115.2; 2464, 15.0 | 99842; 534.7; 2949, 17.4 |
| Server start to the first `/api/bootstrap` answer, ms (median of 3) | 202 → 199 | 198 → 208 | 208 → 217 |
| The same without `sessions/index.json`, ms | 595 → 871 | 1079 → 1786 | 20567 → 22099 |
| Empty cache: session list / first session in the page, ms (one try) | 1258 / 1360 → 765 / 765 | 1539 / 1639 → 699 / 969 | 1039 / 1092 → 1126 / 1127 |
| Reopen: session list / first session in the page, ms (median of 3) | 265 / 265 → 53 / 55 | 269 / 269 → 33 / 87 | 282 / 282 → 53 / 133 |
| App files transferred: empty cache / reopen, KB | 2339 / 2338 → 2343 / 5.3 | 2339 / 2338 → 2343 / 5.3 | 2339 / 2338 → 2343 / 5.3 |
| Opening the largest session from the list, ms until painted | 225 → 269 | 738 → 766 | 979 → 864 |
| Mock run in the largest session: seconds; server CPU, ms (% of a core) | 28.4; 2000 (6.5) → 23.0; 1375 (5.0) | 27.9; 2405 (8.6) → 23.2; 1296 (5.6) | 36.6; 3063 (7.9) → 27.6; 1578 (5.7) |
| The same: browser main thread, ms per text delta (% of a core) | 39.1 (16.5) → 18.8 (8.9) | 46.2 (20.4) → 19.5 (10.3) | 86.6 (27.8) → 23.8 (10.2) |
| Mock run in the most recent session: server CPU, ms (%) | 234 (1.2) → 297 (1.5) | 297 (1.5) → 406 (2.0) | 422 (1.8) → 484 (2.1) |
| The same: browser main thread, ms per text delta (%) | 34.0 (19.6) → 17.4 (10.5) | 38.8 (23.2) → 17.2 (10.2) | 68.2 (38.7) → 22.0 (12.0) |
| Server memory (RSS) after start / at the end, MB | 74.8 / 53.0 → 76.0 / 99.1 | 76.0 / 105.4 → 75.4 / 110.3 | 76.0 / 116.9 → 74.7 / 116.7 |
| Whole PC busy (all cores) 2 s before / during, % | 24.1 / 24.7 → 21.8 / 26.5 | 12.2 / 27.0 → 18.9 / 23.0 | 19.3 / 23.7 → 17.4 / 24.1 |

- **Reopen**: the session list appears after 33 to 53 ms instead of 265 to 282 ms, and 5 KB of app files is transferred instead of 2.3 MB.
- **Empty cache** (the first open after installing or updating): one try per size moves a lot between rounds (0.7 to 1.9 s for the same code), so it was measured again on its own, 8 tries per version, alternating, each with a new server process and a new browser profile. Median time until the session list is in the page: 873 → 636 ms with 100 sessions, 607 → 494 ms with 500. With 500 sessions the first session's messages came later, 607 → 662 ms: the list is now drawn before that session arrives and the session in a second pass, where before both were drawn at once.
- **Streaming**: the browser's main thread spends about half or less per text delta, and the server's CPU for the largest session fell by a third to a half. The mock run in the largest session also ended 5 to 9 s sooner in these two rounds (in one earlier round with 500 sessions it ended 3.5 s later).
- **Not changed**: the server start; the start without `sessions/index.json` (1.1 to 6.8 s for 100 sessions between runs of the same code); opening the largest session (0.2 to 1.5 s in both versions); memory (the end value moves between rounds in both versions).
- **Slower**: the shell answer takes 3 to 5 ms instead of 1 to 2 ms (the tag looks at about 66 files on each shell request). In the bench the `/api/bootstrap` answer right after the start is 3 to 4 ms slower, because the preload list is being built at that moment; the app window asks later. In the mock run in the most recent session the server used 0.23 to 0.69 s of CPU in both versions; the table shows the version after the change about 0.06 to 0.11 s higher, inside the spread of the rounds, cause not found.

## Consequences

- A large session that is streaming can lose up to 4 seconds of output if the app process is killed or crashes (it was up to 0.8 seconds). Closing the app normally still saves everything, and so does closing its console window on Windows: the app now also saves on `SIGHUP` (sent when the console window closes; Windows ends the process about 10 seconds later, per the Node.js documentation of signal events) and `SIGBREAK` (Ctrl+Break). The tag looks at each app file's size and modification time, not its contents, so an edit of the same size that keeps the old time is not noticed, and a tab that loaded the shell before a file changed can get the new file under the old tag's address. A session cut by a crash is marked stopped on the next start as before.
- The tag covers all files, so changing any file under `public/` makes the browser download all of them once on the next open. An app update does this once.
- The time text in the session list still updates only when something redraws the list, as before.
- Not changed and still slow: opening a session with thousands of messages (the server sends the whole session as one JSON; about 0.3 s for 2,000 messages on an idle PC, several times longer on a busy one), and the first start without `sessions/index.json`, which reads every session file (seconds for hundreds of sessions; it happens only when that file is missing).
- Not measured: detecting real CLIs at start (tests never start them; the server does not wait for detection before answering), a cold disk cache after a reboot, goal-mode sessions, Node.js 20, Linux and macOS, and a real browser profile with extensions.
