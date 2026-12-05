# 0034: The browser switch can use the installed Chrome or Edge with an app-only profile, the old throwaway browser, or the Aside browser

- Status: Accepted
- Date: 2026-12-05
- Changes: [0029](0029-browser-tool-as-a-built-in-connector.md) point 6 ("`--isolated` keeps the profile in memory, so sign-ins are never used")
- Related: [0001](0001-no-runtime-dependencies.md), [0023](0023-prompt-assembly-for-cache-and-fresh-meeting-turns.md), `server/browser.js` (`findBrowser`, `pickBrowserMode`, `browserConnector`, `asideConnector`, `ProfileLock`, `browserProfileRoute`), `server/orchestrator.js` (`#runAgent`, `#system`), `server/config.js` (`dirs.browserProfile`), `public/js/views/browser.js`, `test/browser-modes.test.js`

## Context

Since 0029 the built-in connector runs `npx -y @playwright/mcp@0.0.86 --isolated --headless`: a throwaway Chromium without a window and without sign-ins. Many sites now turn such automated browsers away, and an agent can't use a site that needs a sign-in. User decision (2026-12-05): add a real Chrome with an app-only profile and, as an option, the Aside AI browser; work well without Aside first; mind security; no code that hides automation.

## Options

1. **Keep it as it is.** Blocked sites stay blocked, nothing can be signed in.
2. **The installed Chrome or Edge with an app-only profile** (`--browser <chrome|msedge> --user-data-dir <data folder>/browser-profile`, headed). Sign-ins the user makes in that profile stay; the user's everyday profile is never touched.
3. **Attach to the user's everyday browser through the Playwright extension** (`--extension`). Every signed-in account and open tab of the user's own browser would be in reach of the agent. Not done.
4. **Aside** (`aside mcp`, tools `exec`, `repl`, `browser_profiles`, `memory_search`). An optional AI browser the user may not have installed.
5. **Code that hides automation** (fake fingerprints, a changed user agent, init scripts, solving CAPTCHAs, stealth plugins). Against the sites' rules and fragile. Not done.

## Decision

Options 2 and 4 next to 1, chosen in Settings → Defaults.

1. **Setting `browserMode`**: `profile`, `isolated` or `aside`; anything else is refused with 400. Without a value: `profile` when an installed Chrome or Edge is found, otherwise `isolated`. **`browserChannel`**: `auto` (Chrome first, then Edge), `chrome`, `msedge`. **`asideSignedIn`**: `true`/`false`, default off. There is no setting or request field for the profile path.
2. **Finding the browser** only checks that a file exists (never runs it): Windows `Google\Chrome\Application\chrome.exe` and `Microsoft\Edge\Application\msedge.exe` under Program Files, Program Files (x86) and LocalAppData; macOS the executables inside `/Applications/Google Chrome.app` and `/Applications/Microsoft Edge.app`; Linux `google-chrome`, `google-chrome-stable`, `microsoft-edge` on `PATH`.
3. **`profile` arguments**: `--isolated --headless` are replaced by `--browser <channel> --user-data-dir <data folder>/browser-profile`. The output folder, allowed origins, `--ignore-roots` and Codex's `cwd`, the 21 allowed tools, the five blocked tools and the six `filename` deny rules are the same as in 0029.
4. **One run at a time.** A profile folder can be open in one browser only. The run that gets `profile` holds the profile until its `#runAgent` ends (done, error, stop, stall or app shutdown: released first thing in its `finally`). Another run that wants it at the same time gets `isolated` and a quiet notice. The window opened for signing in (below) holds it too, until that process exits.
5. **Falling back, each with a quiet notice**: `profile` without an installed browser → `isolated`; `aside` below Allow all, or without an `aside` command (`resolveCommand`, no run) → the default mode (`profile` if a browser is found, else `isolated`), and from there the rule above.
6. **Prompt head line (0023)** per mode, each under its own key so a resumed conversation that changes mode gets the new line: `isolated` as before; `profile` adds "if a sign-in or a human check (CAPTCHA) appears, don't solve it, ask the user to do it in the open browser window and stop; never ask for or type a password"; `aside` says to hand the page work to `exec` with the same sentence.
7. **Aside**: connector `crew-aside`, `aside mcp --incognito` (`--incognito` dropped only with `asideSignedIn`), allowed `exec` and `browser_profiles`, blocked `repl` (any script on the open page) and `memory_search` (the user's personal memory), by the same Claude `--allowedTools`/`--disallowedTools` and Codex `enabled_tools`/`disabled_tools` rules. Only with Allow all. No output folder, so no screenshots in the Browser tab.
8. **Profile routes**: `GET /api/browser/profile` (found channel name only, never a path; whether the profile has content and its rough size; held by an agent or the sign-in window; whether `aside` exists). `POST /api/browser/profile/open` starts the found executable detached with exactly `--user-data-dir=<profile>` and `--no-first-run` (no address, the request body is not read); 409 while held. `POST /api/browser/profile/clear` deletes the folder after checking by real path that it is a regular folder inside the data folder (a link or junction there is refused; links inside are removed, not followed); 409 while held; the screen asks first. Under `OFFICE_CREW_FAKE_ONLY` the open route refuses an executable outside the test folder, by the same check as `spawnCli`.
9. **Read-only runs are unchanged**: the `browserUse` rule of 0029 decides whether any mode is attached (not for Read-only, Default, the goal's research, meeting, plan and criteria turns, team drafts).

## Checked (2026-12-05, Playwright MCP 0.0.86 started by hand without an AI, Windows, Chrome 158)

- `--isolated --headless`: the page saw the user agent `…HeadlessChrome/158.0.0.0…`; a site can tell an automated browser from that text alone.
- `--browser chrome --user-data-dir <folder>` without `--headless`: the same page saw `…Chrome/158.0.0.0…`; `browser_navigate` and `browser_take_screenshot` worked and the output folder got `page-<time>.png` under the same naming as before. The profile folder stays on disk (about 10 MB after opening example.com once).
- `navigator.webdriver` was `false` in both (Playwright MCP's own behaviour, nothing this change sets).

## Remaining risks

- The agent can act as every account signed in to the app-only profile (and, with `asideSignedIn`, every account signed in to Aside). The screen says to sign in only to the sites the agent should use.
- Page text can still steer the agent within the allowed tools (prompt injection); answered only by the head line and the permission levels, as in 0029. A logged-in session makes this worse.
- A real Chrome still carries automation marks (the debugging connection, other signals), so sites may still block it. The app doesn't hide them; the user passes a human check in the open window.
- The profile holds cookies and history on disk in the data folder until the user deletes it.
- The lock is per app process; two Office Crew processes on one data folder could both open the profile.

## Not done

Attaching to the user's own browser (`--extension`, `--cdp-endpoint`), `--user-agent`, `--init-script`, `--storage-state`, CAPTCHA solving or any stealth code (a test checks that none of those flags can appear for any combination of settings); `--executable-path`; screenshots for Aside; reading Aside's `browser_profiles` into the screen; the profile folder in the storage report.

## Not checked with a real CLI or a real browser

1. Whether Claude Code and Codex start the server with the `profile` arguments, and how a profile already held by another Chrome process fails.
2. Whether a site that blocks the headless browser lets the real one through.
3. Edge, macOS and Linux (paths, channel names, a window opening).
4. The sign-in window: that `chrome.exe`/`msedge.exe` stays the running process while the window is open (if Chrome was already running with that folder, the launched process may exit at once and the lock is freed early), and that a human check can be passed there.
5. Aside: `aside mcp` from both CLIs, the allow and block rules on its four tools, `--incognito`, and what `exec` does with the session.
6. Whether the app shutdown's kill of the CLI tree also closes the real browser window it started.

## To undo

Set `browserMode` to `isolated` (per install), or make `pickBrowserMode` always return `isolated` (for everyone). Saved `browserMode`, `browserChannel`, `asideSignedIn` and `browserMode` on old messages can stay; delete `<data folder>/browser-profile` to drop the profile.
