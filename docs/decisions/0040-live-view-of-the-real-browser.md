# 0040: The browser tab shows a live view of the real browser while a call uses it

- Status: Accepted
- Date: 2026-12-08
- Changes: [0034](0034-browser-modes-real-profile-and-aside.md) point 3 (the arguments a real-browser connector may carry gain `--config`)
- Related: [0029](0029-browser-tool-as-a-built-in-connector.md) (the browser tab and its screenshots), [0001](0001-no-runtime-dependencies.md), `server/browser-live.js` (`writeLiveConfig`, `readActivePort`, `wsConnect`, `BrowserLive`), `server/browser.js` (`browserConnector` `live`, `cleanBrowserSettings`), `server/orchestrator.js` (`#runAgentBody` `prepare`/`callCli`, `stopAll`), `server/index.js` (`/api/browser-live/:sid`, `/api/browser-live/:sid/stream`), `public/js/views/browser.js` (`LiveFrame`, `shotNote`, `BrowserSettings`), `test/browser-live.test.js`, `test/browser-modes.test.js`

## Context

The session's "Browser" tab shows only the screenshots an agent chose to take (0029), so while an agent works in the browser the user sees nothing until it takes one. The maintainer asked for the page to update by itself while an agent uses the browser, without the agent taking screenshots, with the port local and random, nothing about it on screen, in logs or prompts, no frames on disk, and the stream running only while someone watches.

## Options

1. **Screenshots on a timer** through the agent's own Playwright MCP server. Not possible from the app: the CLI owns that MCP connection.
2. **The app starts Chrome itself** with a debugging port and hands Playwright MCP `--cdp-endpoint`. Not chosen: Playwright then attaches to a browser it didn't launch, without its own default switches, so the browser differs from 0034's (closer to hiding automation, which 0034 rules out), and the app would own the browser's life.
3. **Playwright MCP launches the browser as before, with one more switch.** Its documented config file (`--config <path>`) carries `browser.launchOptions.args: ["--remote-debugging-port=0"]`; Chrome picks a free port on 127.0.0.1 and writes it to `DevToolsActivePort` in the user data folder, which is the app-only profile. The app attaches to that port with the DevTools protocol and asks for a screencast. Chosen.

Sources (read 2026-12-08): Playwright MCP 0.0.86 README (`--config`, `browser.launchOptions`) at `https://raw.githubusercontent.com/microsoft/playwright-mcp/v0.0.86/README.md`, and the 0.0.86 package as the CLIs download it (its config merge keeps `launchOptions.args` from the file when no command-line flag sets it; Playwright's Chromium launcher refuses `--user-data-dir` and `--remote-debugging-pipe` in `args` but not `--remote-debugging-port`); Chrome's "Changes to remote debugging switches to improve security" (2025-03-17, `https://developer.chrome.com/blog/remote-debugging-port`: from Chrome 136 the switch is ignored for the default data folder, so it needs a non-default `--user-data-dir`, which the app-only profile is); the protocol definitions `Page.pdl` and `Target.pdl` in `ChromeDevTools/devtools-protocol` (`Page.startScreencast` with `format`, `quality`, `maxWidth`, `maxHeight`, `everyNthFrame`; `Page.screencastFrameAck`; `Target.setDiscoverTargets`, `getTargets`, `attachToTarget` with `flatten`, `detachFromTarget`). No other switch or parameter is used.

## Decision

1. **Setting.** `browserLive` in Settings → Defaults ("Live view of the real browser"), on unless set to `false`. The card says it shows only in the real browser mode and that the view can't be clicked, and warns that the port stays open for the whole call and that other programs on this PC, including ones under other user accounts, can attach to it, so turn it off on a shared PC.
2. **Which calls.** Only a CLI call whose built-in connector uses the real browser (0034 `profile`, so never a run nobody is watching) and only while the setting is on: the app writes `tmp/browser-live-<time>-<random>.json` (mode `0600`) holding only that switch, adds `--config <file>` after `--user-data-dir`, and deletes the file with the call's other config files. `isolated` and Aside get nothing: `--isolated` puts the browser's data in a temporary folder the app doesn't know, so it can't learn the port without picking one itself (a port picked in advance can collide); Aside's browser isn't one the app may attach to.
3. **Finding the port.** From the moment the call starts the app reads `DevToolsActivePort` in the profile folder: a regular file of at most 512 bytes, written no earlier than 2 seconds before the call started (the file stays after the browser closes), a port 1–65535 and a path `/devtools/browser/<id>`. Until it appears (the browser starts on the first browser tool call) the app looks again every 0.7 s. The port and path never go to the screen, logs, events, prompts or API answers.
4. **Connecting.** A minimal WebSocket client on `node:http` (Node 20 has no global `WebSocket`): host `127.0.0.1` only, no `Origin` header (Chrome refuses DevTools sockets with an `Origin` unless `--remote-allow-origins` is set, which the app doesn't set), the accept key checked, messages up to 16 MB, calls time out after 10 s. It sends only `Target.setDiscoverTargets`, `Target.getTargets`, `Target.attachToTarget` (flatten), `Target.detachFromTarget`, `Page.startScreencast` (JPEG, quality 60, at most 1280×1280) and `Page.screencastFrameAck`.
5. **Which page.** The last page whose address isn't `about:blank` when it attaches, then a new page or a page whose address changes (the one the agent is likely using), and when the watched page closes, the last remaining one. One page at a time.
6. **Only while someone watches.** The app attaches when the first stream request for that session arrives and closes the socket when the last one closes; the tab stops its request when it is closed (another panel tab, another screen) or the window is hidden, and a "Try again" button reopens a stream that failed. When the call ends, the stream answers end and the socket closes; stopping the app closes all. Turning the setting off closes open streams at once and refuses new ones, but a browser already started keeps its port until its call ends. At most 6 streams at once in the whole app (more get 429).
7. **Frames.** Only data that starts like a JPEG and is at most 8 MB is passed on, as `multipart/x-mixed-replace` to an `<img>`, with `Content-Security-Policy: default-src 'none'; sandbox`, `nosniff`, `no-store`. Only the latest frame stays in memory (sent first to a new viewer); nothing is written to disk. Acknowledgements are held so frames come at most about every 150 ms; a slow viewer skips frames instead of queuing them.
8. **Routes** (app token required like every `/api` request): `GET /api/browser-live/:sid` → `{ on, agentId, enabled }`; `GET /api/browser-live/:sid/stream` → the stream, or 404 when there is no such session, the setting is off or no call is live. A `browserLive` event says when a session's live call starts and ends.
9. **Screen.** While a call is live the tab shows "● Live · <agent>" above the screenshots with a note that it updates a few times a second only while the tab is open; otherwise the note says the shots are not live and why (empty browser, Aside, setting off). The old "not a live video" line is gone.

## Checked (2026-12-08, Windows, Chrome 158, Node 25 on this PC)

Playwright MCP 0.0.86 from the npm cache, started by a script without an AI, real Chrome, a temporary profile:

- With the config file, `DevToolsActivePort` appeared and the screencast worked: 17 frames (120 KB) in the first 3 s, the first about 2.2 s after the start (browser launch included), 14 more in each of the next 2 s windows (a second page and a new tab); `browser_take_screenshot` still saved its PNG during the stream. Closing the viewer dropped the socket; reopening attached again; ending the call ended the stream, and the port file was still there after the browser closed.
- Through a test app (`startTestApp`, its own data folder and port) and the app's own stream route: a request without the token got 401, with it 21 frames (206 KB) in 3 s; opening the session's Browser tab in a browser showed the page updating, switching to another panel tab dropped the viewer and the socket, coming back attached again, turning the setting off showed the "turned off" note and on again the live view, and ending the call showed the default note.

Tests use a fake DevTools endpoint (`test/browser-live.test.js`) and fake CLIs.

## Consequences and remaining risks

- **The port is open to every local program for the whole call** (whether or not anyone watches), and the DevTools protocol has no password: any program on this PC, under this or another user account, that finds it (a port scan is enough) can control the browser and read the cookies of the sites signed in to the app-only profile as plain values. Chrome's own blog post above says attackers have used remote debugging exactly this way to get around Chrome's encryption of stored cookies; the app-only profile keeps the user's everyday profile out of it, but not the sign-ins made for agents. Programs under the same account could already read the profile's files and the app's data folder (0034); programs under other accounts couldn't reach this profile before, which is why the setting warns about shared PCs. A web page can't use the port through a browser: checked with Chrome 158, a DevTools socket with an `Origin` header (`https://example.com` or `http://127.0.0.1`) got 403, and `/json/version` with a `Host` that isn't an IP address got 500.
- **Default on, because:** the switch only adds to a call the real browser mode already makes, which 0034 gives only to runs a person started or acted in; the port lives only as long as that call; and the risk it adds over 0034 is mainly other user accounts on the same PC, which the setting names. The setting turns it off for good.
- **An agent that can run commands** can read `DevToolsActivePort` and drive the browser through the port, past the blocked tools (`browser_evaluate`, `browser_network_request` and others). Such an agent could already read the profile's files (0034); Claude's per-run deny on reading the profile folder covers its read tools, not its shell.
- The screencast commands are marked experimental in the protocol and may change in a later Chrome.
- A stale `DevToolsActivePort` younger than 2 seconds, or a port reused by another program, can make the app knock on the wrong program; it only completes a WebSocket handshake at the exact path, and anything that isn't a JPEG is dropped.
- Which page the agent is using is guessed from new pages and address changes; with several tabs the view can show a different one.

## Not covered

Clicking or typing in the live view to take over (out of scope); the empty browser and Aside modes; Edge, macOS and Linux; a real AI CLI passing `--config` (checked only with fake CLIs and by starting Playwright MCP by hand); how many frames arrive on a slow PC or a heavy page.

## To undo

Set `browserLive` to `false` (per install), or stop writing the config file in `prepare` (for everyone); the routes then always answer 404 and the tab shows screenshots only.
