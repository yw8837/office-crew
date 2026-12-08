# 0034: The browser switch can use the installed Chrome or Edge with an app-only profile, the old throwaway browser, or the Aside browser

- Status: Accepted
- Date: 2026-12-05
- Changes: [0029](0029-browser-tool-as-a-built-in-connector.md) point 6 ("`--isolated` keeps the profile in memory, so sign-ins are never used")
- Related: [0040](0040-live-view-of-the-real-browser.md), [0001](0001-no-runtime-dependencies.md), [0023](0023-prompt-assembly-for-cache-and-fresh-meeting-turns.md), `server/browser.js` (`findBrowser`, `pickBrowserMode`, `claimBrowser`, `browserConnector`, `asideConnector`, `ProfileLock`, `profileLocked`, `browserProfileRoute`), `server/orchestrator.js` (`#runAgentBody`, `#system`), `server/providers/claude.js` (`crewSettings`), `server/providers/util.js` (`browserEnvUnset`), `public/js/views/browser.js`, `test/browser-modes.test.js`

## Revision (2026-12-08, with [0040](0040-live-view-of-the-real-browser.md))

In the `profile` mode, while the "Live view of the real browser" setting is on, the arguments also carry `--config <app temp folder>/browser-live-<time>-<random>.json` after `--user-data-dir`; the file holds only `browser.launchOptions.args: ["--remote-debugging-port=0"]`. Point 3's argument list and its test include `--config`. The `isolated` and Aside arguments are unchanged.

## Context

Since 0029 the built-in connector runs `npx -y @playwright/mcp@0.0.86 --isolated --headless`: a throwaway Chromium without a window and without sign-ins. Many sites turn such browsers away, and an agent can't use a site that needs a sign-in. User decision (2026-12-05): add a real Chrome with an app-only profile and, as an option, the Aside AI browser; the real browser is the default when Chrome or Edge is found; mind security; no code that hides automation.

## Options

1. **Keep it as it is.** Blocked sites stay blocked, nothing can be signed in.
2. **The installed Chrome or Edge with an app-only profile** (`--browser <chrome|msedge> --user-data-dir <data folder>/browser-profile`, headed). Sign-ins made in that profile stay; the user's everyday profile is never touched.
3. **Attach to the user's everyday browser** (`--extension`). Every account and tab of the user's own browser in reach. Not done.
4. **Aside** (`aside mcp`, tools `exec`, `repl`, `browser_profiles`, `memory_search`), optional.
5. **Code that hides automation** (fake fingerprints, user agent, init scripts, CAPTCHA solving). Not done.

## Decision

Options 2 and 4 next to 1, chosen in Settings → Defaults.

1. **Settings.** `browserMode`: `auto` (same as no value), `profile`, `isolated`, `aside`; anything else is 400. `auto`: `profile` when an installed Chrome or Edge is found, otherwise `isolated`; the card shows "auto" apart from the mode it resolves to. `browserChannel`: `auto` (Chrome first), `chrome`, `msedge`. `asideSignedIn`: `true`/`false`, default off. No setting or request field for the profile path.
2. **Finding the browser** checks only that a regular file exists at an absolute path (never runs it): Windows `Google\Chrome\Application\chrome.exe` / `Microsoft\Edge\Application\msedge.exe` under Program Files, Program Files (x86) and LocalAppData (relative values skipped); macOS the executables in `/Applications/Google Chrome.app` and `/Applications/Microsoft Edge.app`; Linux only Playwright's channel paths `/opt/google/chrome/chrome`, `/opt/microsoft/msedge/msedge` (a Chrome found elsewhere on `PATH` would not be the one `--browser <channel>` starts, so it is neither "found" nor used for the sign-in window). Under `OFFICE_CREW_FAKE_ONLY` the default finder always says "none" and `launchBrowser` itself refuses a file outside the test folder.
3. **`profile` arguments**: `--browser <channel> --user-data-dir <data folder>/browser-profile` instead of `--isolated --headless`; output folder, allowed origins, `--ignore-roots`/Codex `cwd` as in 0029. Tool rules as in 0029 plus one: `browser_network_request` (returns a request's headers and body, so sign-in cookies and tokens) leaves the allow list and joins the block list for Claude and Codex. `browser_network_requests` stays: per the 0.0.86 README it is a numbered list and points to `browser_network_request` for details. In both Playwright modes `--blocked-origins` carries the app's own addresses (`http://127.0.0.1:<port>`, `localhost`, `[::1]`, the hosts the server accepts; the port is known once the app listens), so the agent's browser doesn't load the page that carries the app's token. A test checks that, for every combination of settings, the arguments carry only `-y`, `--browser`, `--user-data-dir`, `--isolated`, `--headless`, `--ignore-roots`, `--output-dir`, `--blocked-origins`, `--allowed-origins` (Aside: `--incognito`).
4. **One CLI call at a time.** A profile folder can be open in one browser only. The mode is decided and the profile taken right before each CLI call (`claimBrowser`, no `await` between choosing and taking) and released when that call ends, so the profile is free while a run waits on the question card or the lead's answer. The next call decides again; if the profile is held it gets `isolated`, the connector and head line are rebuilt, and a quiet notice says why (only when the reason changes). Held means: another call (`agent`), the sign-in window (`login`, one token per window), or Chrome's lock file in the profile folder (`lockfile`, `SingletonLock`: a window from before an app restart, a launch handed to an already running Chrome, macOS keeping the app open). When an agent call released the profile less than 15 seconds ago and the lock file is still there, the next call holds the profile and waits up to 5 seconds for it to go; stop or skip ends that wait without starting the CLI, and a wait that fails clears the release time, so later calls don't wait again for the same lock file.
5. **Falling back to `isolated`**, decided in full first and then told in one quiet notice with every reason: runs nobody is watching never get `profile` or `aside`: scheduled runs (`s.scheduleId`), and runs a timer started again (the goal's "continue after the reset" on a usage-limit hold or on the subscription cap, `ctx.autoAt`; an agent that waited for its limit to reset and then started on its own, `#waitReset`) until a person acts in that run (answers, steers or presses a button, `ctx.humanAt`), from the next call on; `aside` below Allow all or without an `aside` command (`resolveCommand`, looked up only when `aside` is chosen) → the default mode; `profile` without a browser (naming the chosen channel and, if found, the other one), with a profile folder that is a link or junction (`profileDirOk`, also on the agent path), or held.
6. **Prompt head line (0023)** per mode, each under its own key; the record of what a resumed conversation received keeps only the current mode's key, so a change back and forth sends the line again. `isolated` as before; `profile` adds "if a sign-in or a human check appears, don't solve it and never ask for or type a password; tell the user to sign in through Settings → Defaults → Open the browser to sign in and ask again, and stop" (the window of a call closes when the call ends); `aside` hands page work to `exec` and asks the user to do it. These are instructions, not enforcement.
7. **Aside**: connector `crew-aside`, `aside mcp --incognito` (`--incognito` dropped only with `asideSignedIn`), allowed `exec` and `browser_profiles`, blocked `repl` and `memory_search` (Claude `--allowedTools`/`--disallowedTools`, Codex `enabled_tools`/`disabled_tools`). Only with Allow all; allowed origins don't apply. No output folder, so no screenshots.
8. **Profile routes** (no request body is read, no path in answers): `GET /api/browser/profile` (found channel, the other channel when the chosen one is missing, the setting and the mode it resolves to, whether the profile has content and its rough size, cached 10 seconds, the holder `agent`/`login`/`browser`, whether `aside` exists only when chosen). `POST …/open` starts the found executable detached with exactly `--user-data-dir=<profile>` and `--no-first-run`, answers after `spawn` or `error`; 409 while held or locked. `POST …/clear` deletes the folder after checking by real path that it is a regular folder in the data folder (links inside removed, not followed); 409 while held or locked. `POST …/unlock` deletes only Chrome's lock files: a `SingletonLock` only when it names an ended process on this host (a live process, another host or an unknown form is refused), a `lockfile` only when Windows lets it go (Chrome doesn't have it open); 409 while the app holds the profile.
9. **Other guards**: Claude's per-run settings deny `Read(<data folder>/browser-profile/**)` next to the app's other secrets; `PLAYWRIGHT_MCP_*` variables are removed from the CLI's environment in runs with a built-in browser connector (`browserEnvUnset`).
10. **Read-only runs are unchanged**: the `browserUse` rule of 0029 decides whether any mode is attached.

## Checked (2026-12-05, Windows, Chrome 158)

Playwright MCP 0.0.86 started by hand without an AI:

- `--isolated --headless`: the page saw `…HeadlessChrome/158.0.0.0…`.
- `--browser chrome --user-data-dir <folder>`: the page saw `…Chrome/158.0.0.0…`; navigate and screenshot worked, the output folder got `page-<time>.png`, the profile stayed on disk (about 10 MB). `navigator.webdriver` was `false` in both (Playwright MCP's own behaviour).

With real CLIs through the app, the same day, Windows, three calls in a separate data folder (before `--blocked-origins` was added):

- Claude Code (Claude Sonnet 5.5, Allow file edits, mode Auto → `profile`): `browser_navigate` and `browser_take_screenshot` worked in the real Chrome, the tool block got its image, and `browser_network_request` answered "No such tool available". No `lockfile` was left in the profile folder when the call ended.
- Codex 0.172.0 (GPT-6.2 Sol, same settings): navigate and screenshot worked with its image; `browser_network_request` was not offered (calling it failed as not a function).
- Claude Code, Allow all, mode `aside` (Aside CLI 1.26, `--incognito`): only `exec` and `browser_profiles` were offered; `repl` and `memory_search` answered "No such tool available"; `browser_profiles` returned the profile list. `exec` was not called.

## Remaining risks

- The agent can act as every account signed in to the profile (and, with `asideSignedIn`, in Aside). One profile is shared by every agent and session.
- The profile files (cookies, tokens) sit in the data folder. An agent that can read files can read them: Claude's read tools are denied, its shell is not; Codex can't be limited this way.
- Page text can steer the agent within the allowed tools (prompt injection), worse when signed in; the head line only instructs. `browser_network_requests` still lists URLs, which may carry tokens in query strings. Allowed origins are not a security boundary (README) and don't apply to Aside.
- Blocking the app's own addresses: the 0.0.86 README says `--blocked-origins` "*does not* serve as a security boundary and *does not* affect redirects", so a page that redirects to the app can still reach it; the Aside mode has no such block at all.
- Aside: the app removes only `repl` and `memory_search`; what `exec`'s own browser agent does inside Aside is out of the app's reach. Under Claude's Allow all (`--dangerously-skip-permissions`) the allow list narrows nothing, only the block list holds, and `aside` is not version-pinned, so a tool added in a later Aside is open there.
- Extensions installed in the profile run in the sign-in window. A real Chrome still carries automation marks, so sites may still block it.
- The in-app lock is lost on restart (the lock file covers a still-running Chrome); a lock file left by a crash needs "Unlock". Two apps on one data folder see each other only through the lock file.
- The CLIs decide what environment their MCP servers get; removing `PLAYWRIGHT_MCP_*` from the CLI's own environment is all the app can do. In those runs a Playwright MCP connector the user added separately doesn't get those variables either.
- "Nobody watching" is judged from what the app sees: a person sitting in front of a run that a timer restarted still gets the empty browser until they act in it.
- The profile stays on disk until the user deletes it.

## Not done

Attaching to the user's own browser (`--extension`, `--cdp-endpoint`), `--user-agent`, `--init-script`, `--storage-state`, `--executable-path`, `--caps`, CAPTCHA solving or any stealth code; screenshots for Aside; reading Aside's `browser_profiles` into the screen; the profile folder in the storage report.

## Not checked with a real CLI or a real browser

1. How a profile already held by another Chrome fails.
2. Whether a site that blocks the headless browser lets the real one through.
3. Edge, macOS and Linux (paths, channel names, a window opening).
4. The sign-in window: that the launched process stays while the window is open, and that a human check can be passed there.
5. Chrome's lock files beyond the one call above (no `lockfile` left after a normal end on Windows): after a crash or a killed CLI, after the sign-in window, `SingletonLock` naming `<host>-<pid>` on macOS and Linux, and whether a lock file can outlive a CLI call at all (the 5-second wait).
6. Sign-in storage between the sign-in window and agent runs. Playwright's default Chromium switches (read in its source on GitHub's main branch, not in the 1.66.0-alpha build 0.0.86 pins) include `--password-store=basic` and `--use-mock-keychain`; the sign-in window starts without them. On Linux and macOS cookies saved in one may then be unreadable in the other; passing the same two switches to the sign-in window might align them, but they are not added untested. Windows is expected to be unaffected.
7. Extensions in agent runs: the same switches include `--disable-extensions`; whether Playwright MCP keeps it for a persistent profile is unchecked.
8. Aside: `aside mcp` from Codex, a newer Aside CLI, and what `exec` does with the session.
9. Whether the app shutdown's kill of the CLI tree also closes the real browser window, and which environment each CLI passes to MCP servers.
10. `--blocked-origins` with the app's addresses: started by hand without an AI, a navigation to `http://127.0.0.1:<port>/` and to `http://localhost:<port>/` failed with `net::ERR_BLOCKED_BY_CLIENT` in both modes; not run from a real CLI, and a redirect to the app wasn't tried.

## To undo

Set `browserMode` to `isolated` (per install), or make `pickBrowserMode` always return `isolated` (for everyone). Saved `browserMode`, `browserChannel`, `asideSignedIn` and `browserMode` on old messages can stay; delete `<data folder>/browser-profile` to drop the profile.
