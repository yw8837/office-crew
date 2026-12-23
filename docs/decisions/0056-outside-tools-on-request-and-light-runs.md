# 0056: A Claude run starts with only the agent's connectors, the user's hooks are off when that is safe, a turn ends at its result, and small progress marks use a slow beat

- Status: Accepted
- Date: 2026-12-22 (point 5 added 2026-12-23)
- Related: [0029](0029-browser-tool-as-a-built-in-connector.md) (connectors per agent), [0035](0035-rooms-for-outside-agents.md) and [0044](0044-agents-study-and-learn-from-work.md) (runs that already used `--strict-mcp-config`), [0041](0041-speed-bench-and-asset-caching.md) (speed bench), [0054](0054-prompt-assembly-skill-candidates-and-rules-once.md) (`skillOverrides` in the same settings file), `server/outer-tools.js`, `server/providers/claude.js`, `server/orchestrator.js` (`callCli`, `toolsTalk`), `public/js/beat.js`, `test/outer-tools.test.js`, `test/speed.test.js`, `test/measure/latency.js`

## Context

The owner asked for an app about as light as a terminal, with measured latency. Measured on one Windows PC (Claude Code 2.1.354, 2026-12-22):

- **CPU.** Idle, the desktop app used 0.1 to 0.5% of one core. While a team worked, its drawing process used 21 to 30% of a core. Three small CSS animations (a 7 px dot, a spinner, a text cursor) kept the browser drawing at the screen's refresh rate. With "reduce motion" on, the rule only shortened the duration to .01 ms, so infinite animations ran without a pause.
- **Start and exit of Claude Code.** An agent run loaded every MCP server connected to the user's Claude Code: ready after 0.9 to 7.0 s, gone 1 to 2 s after its result. Without those servers and hooks: ready after 0.52 to 0.57 s. `/context` (no model call) showed about 20,000 tokens per call for those servers' tools, instructions and names.
- **Hooks.** The user's own hooks ran in every agent run, including ones that check each finished answer.

## Decision

1. **Outside tools on request** (`cliTools`: `need` by default, or `all`). Runs on the default Claude provider get `--strict-mcp-config`: only connectors attached to the agent. An agent that can't do the job without another outside tool ends its answer with an `oc-tools` block; the app removes the block, says so in the answer, and continues the same conversation with all of the user's servers on. The next answer starts without them. A request that names a server from the user's own Claude Code settings starts with them on; project servers, plugin servers and claude.ai connectors aren't recognized by name, so those cost the extra call. One-off runs and meeting turns can't ask.
2. **Hooks off only when safe** (`cliHooks`: `safe` by default, or `all`). The per-run settings file gets `disableAllHooks` only when the settings files that run can read (the user's, and for runs that aren't read-only the work folder's, its repository root's and, for a worktree, the original checkout's) have only hooks that can't stop or change an action before it happens, and no plugin is found. Those hooks are on a list (`QUIET`): `SessionStart`, `SessionEnd`, `Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `MessageDisplay`, `Interrupt` and `PostCompact`. Any other hook name, including one a later Claude Code adds, keeps all hooks on. Plugins count when they are enabled, synced from the account, kept in the settings folder's `skills` folder, or named by `CLAUDE_CODE_PLUGIN_DIRS`. Hooks also stay on when a skill, agent or command file in those settings folders has `hooks:` in its header. Read-only runs follow the same rule, because a command the user's own rules allow still runs there. If a file can't be read, hooks stay on. The user's settings files aren't changed. Every Claude run gets `OFFICE_CREW_AGENT=1`, so a user's hook can skip itself.
3. **A turn ends at its result.** With no connector, no outside tool, no error, no message added midway, and only tools that finish on the spot (reading, searching, editing files, web), the turn ends when Claude Code reports the result, not when its process is gone. A turn that ran a command or a subagent waits for the process as before: a slow command moves to the background by itself, and Claude Code answers again when it ends. The next call that continues the same conversation waits for that process, so the record is complete. A process still there after 15 seconds is stopped.
4. **Slow beat.** Marks that stay on screen while work runs change four times a second through one `data-beat` attribute instead of infinite CSS animations, and not at all with reduced motion or a hidden window. "Reduce motion" now also sets the iteration count to 1. Streamed text is drawn at most ten times a second.
5. **Ask before a refused outside tool is used** (added in 1.4.1). Agent runs have no screen for Claude Code's own permission prompt (`--permission-prompts none`), so an outside tool that needs permission is refused there. The app reads the refused calls from the tool result's refusal text and from the final result's `permission_denials`, shows each outside tool with the content it was about to send (up to 60 fields, nested ones by path, short values first, long values shortened, and the last three calls of a tool; the card says what it left out), and asks about up to four tools at a time. Allowed tools, by exact name, are passed as `--allowedTools` when the same conversation continues, for that answer only. Commands, file changes, whole servers and the built-in browser's blocked tools are never offered. An allowed tool can be called again in that answer with other content, and the card says so. The agent's permission level doesn't limit it either: a read-only agent can change something outside through a tool the user allowed. Runs that can't ask (scheduled runs, or questions from agents turned off) say which tool wasn't used; meeting turns and one-off runs only show the refused call in the answer. What the user chose is kept as a notice, not in the answer's text, because some answers are read from their last block. If nothing was allowed the answer ends there, except in a team or goal turn that had been told to stop at a refusal: that turn continues once without the tool. Instructions the user sends while the card is open go in with the permission, before the refused call is made again. After an error the permission is dropped, so a conversation that starts over asks again. A goal that continues on a timer waits on the card, as it does for any question from an agent. A refusal that came before asking isn't kept as a repeated failure in project memory. The user's own deny rules still win. One answer asks at most five times and about each tool once. The card has no number-key shortcut and ignores clicks for its first half second, so a stray key or double click doesn't allow a tool.

## Consequences

Measured again with the same scripts:

| | Before | After |
|---|---|---|
| Desktop app while a team works, share of one core (reduced motion on / off) | 26 to 37% / 35% | 12% / 16% |
| One answer from send to finish (test CLI that needs 1.5 s to exit) | 1,868 and 1,911 ms | 317 and 408 ms |
| Three-stage team, same test CLI | 5,551 and 5,474 ms | 890 and 1,002 ms |
| Send to CLI start | 40 and 52 ms | 45 and 73 ms |
| Stage end to next stage | 2 ms | 3 ms |

The last four rows are medians of two rounds, old and new code run in turn on the same PC with the final 1.4.0 code. The PC was busy at times, so differences of a few tens of milliseconds mean nothing.

- A message sent within the 1.5 s in which the previous process is still exiting waits for it, as before.
- When outside tools are turned on, all of the user's servers come on. Turning on a single one would mean copying the user's server definitions, which can hold keys.
- An agent that used an outside tool without being told to now needs one extra call. An agent may also answer without asking for a tool that would have helped; that was not measured with a real AI.
- Checked with a real Claude (Opus 5.6, five calls, 2026-12-23): reading a file, a follow-up question, turning tools on by name and on request, and hooks off all worked. Using the tool after it was turned on did not: it was refused. Point 5 is the answer to that. It has been tested with the test CLI only, not yet with a real Claude.
- With a guard hook or any plugin, all agents keep the user's hooks and stay as slow as before there. A hook can skip itself with `OFFICE_CREW_AGENT=1`.
- `Stop` hooks are among those switched off: a user's own check of each finished answer doesn't run in agent runs. Set `cliHooks` to `all` to keep it.
- Whether `disableAllHooks` also affects hooks in a skill's or agent's header wasn't checked; the app keeps hooks on when it finds one.
- The village and office pictures keep their own animations; they only run in the large view.
- To undo: set `cliTools` and `cliHooks` to `all`; remove the early `h.resolve` in the `result` case.
