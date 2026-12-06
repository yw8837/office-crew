# Security Policy

Office Crew runs AI command-line tools on your machine and serves a local web UI, so we take security reports seriously. Thank you for helping keep users safe.

## Supported versions

| Version | Supported |
|---|---|
| 1.0.x | ✅ |
| < 1.0 | ❌ |

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately through GitHub's private vulnerability reporting:

1. Go to <https://github.com/yw8837/office-crew/security/advisories/new>.
2. Describe the issue and how to reproduce it.

Helpful details:

- Office Crew version (`node bin/office-crew.js --help` prints it), OS and Node.js version
- Steps to reproduce, or a proof of concept
- What an attacker can achieve, and under which conditions (e.g. "a web page the user visits can …")
- Any suggested fix

The maintainer will acknowledge the report, keep you updated in the advisory, and credit you in the release notes unless you prefer to stay anonymous. Please give us reasonable time to release a fix before disclosing publicly.

## Scope

In scope: anything in this repository, especially:

| Area | Examples |
|---|---|
| **Local server** | Reaching the server from another machine or from a web page despite the `127.0.0.1` binding and `Host`/`Origin` checks (DNS rebinding, CSRF), path traversal in static files, uploads or skill IDs |
| **Token** | Leaking or bypassing the per-install API token (`.token` in the data folder, `X-Office-Token` header or `?token=`) |
| **XSS** | Agent output, file names, session titles, plugins or skins that execute script in the UI despite escaping |
| **Command execution** | Injecting arguments or shell commands through prompts, model names, settings or plugins; an agent running commands at a permission level that should forbid them |
| **Secrets** | API keys appearing unmasked in the UI, exports, plugin bundles or logs |
| **Rooms** | A room join code reaching anything beyond its own room and participant (other rooms, sessions, settings, files), a cut or replaced code still working, a working code readable from the data folder, the app token opening the room-only path, a join code or the token appearing in the UI, errors or logs, an outside agent's post starting an app agent run without the user pressing a button, a room post forging a line of its own (another post or the marker) in an app agent's prompt, a reply carrying a join code in use or the app token into the room (also with spaces, dashes, invisible characters, another case or `ocr_` dropped), a "Have it reply" run that isn't read-only, a goal card's room task ([decision 0038](docs/decisions/0038-goal-cards-for-outside-agents.md)) carrying an earlier card's full answer, an answer from a model on this PC, a secret, the app token or a join code in use, or an outside agent's report being used as a card's answer or as instructions, or starting an app agent call while "Continue automatically when an outside report arrives" is off |

Out of scope:

- Vulnerabilities in the third-party CLIs or AI services themselves (Claude Code, Codex CLI, Gemini CLI, Hermes Agent, API providers). Please report those to their vendors.
- Actions an agent takes within a permission level you granted. "Allow all" (and "Auto decide" for Gemini CLI and ACP agents) lets an agent run commands without asking by design.
- Attacks that require an attacker who already controls your user account or local machine.
- Prompt injection that only leads an agent to misuse permissions you granted, unless Office Crew itself crosses a boundary it is supposed to enforce.

## Security design at a glance

- The server binds to `127.0.0.1` only and rejects requests whose `Host` or `Origin` doesn't match the app.
- Every API request needs a token generated per installation.
- Agent output is escaped before markdown rendering.
- CLIs are spawned without a shell. If a Windows `.cmd` wrapper can't be resolved to its script, a strict argument allowlist is applied before falling back to the shell.
- API keys are stored only in the local data folder (`~/.office-crew` by default) and are masked in the UI, as are connector and ACP values whose names look secret (token, key, secret, password and similar).
- "Use a web browser" ([decision 0029](docs/decisions/0029-browser-tool-as-a-built-in-connector.md)) gives a Claude or Codex agent Microsoft's Playwright MCP server, which the user's CLI downloads and starts with `npx` at a pinned version (Office Crew itself adds no dependency). It is attached only at the permissions that can change files (Allow file edits, Auto decide, Allow all), never to Read-only, Default or read-only goal turns. The browser profile is kept in memory (`--isolated`), so your own sign-ins are not used. Only a chosen list of tools is allowed, by name; the tools that run arbitrary code (`browser_run_code_unsafe`, `browser_evaluate`) and the ones that hand files from this PC to a page (`browser_file_upload`, `browser_drop`, `browser_set_storage_state`) are removed through each CLI's rules. Six allowed tools can write a file through a `filename` argument: Codex runs the server with its working directory and workspace root set to the session's output folder (`cwd` and `--ignore-roots`); for Claude, where no documented way to set the server's working directory was found, calls with that argument are denied (`(filename:*)` rules). Under Claude's "Allow all" the allow list narrows nothing and only the block list holds. The allowed-origins setting is not a security boundary (it doesn't stop redirects), as the Playwright MCP documentation says; its entries are checked strictly. Screenshots are served only when recorded in that session, only from its folder, only as images, with `nosniff`. Page addresses (including any token in their query) and screenshots stay in the session until it is deleted. Text on web pages is passed to the agent with a line saying it is material, not instructions; a page that talks an agent into misusing the browser within that permission is prompt injection, which is out of scope above unless Office Crew crosses a boundary it is supposed to enforce. None of this was checked with a real CLI.
- Rooms ([decision 0035](docs/decisions/0035-rooms-for-outside-agents.md)) let agents the app doesn't start (MCP clients on this computer) read and post in one room and report on tasks given to them. Each participant gets its own join code; the outside agent runs `office-crew room`, a stdio MCP program that receives the code in the `OFFICE_CREW_ROOM_CODE` environment variable (not on the command line, which other local users can see in the process list) and forwards seven tools to `POST /api/room-bridge/<tool>` on `127.0.0.1` with the code in an `X-Room-Code` header. That path keeps the `Host`/`Origin` checks, takes only a join code (not the app token), and does only that room's tools; a join code is refused everywhere else, and cutting a participant refuses the code at once. Each press of "Copy join command" makes a new code and refuses the one before; `rooms/<room>/room.json` keeps only the code's SHA-256 hash and last four characters (the UI shows only those four), and the room folder and files get the same `0700`/`0600` modes as `.token` (Windows ignores them). The join program's requests skip proxies set by environment variables and don't reuse connections. App agents answer a room only when the user presses "Have it reply" or "Have it draft a task": that one run uses read-only settings whatever the agent's permission, and the app adds no connectors, browser switch, role notes, skills, project memory or uploads folder; it runs in an empty working folder, with each post on one line (outside text as JSON strings) inside a random marker labeled as material, not instructions. An AI whose CLI the app can't run with read-only settings (Hermes Agent) is refused, and an ACP agent that can't be put in a read-only mode (`plan` or `read-only`) isn't run; in that run ACP `fetch` requests aren't allowed without asking. Claude and Codex run in their light mode (`--safe-mode`; `--disable` for a list of features) so less of your own CLI setup loads; what that turns off is known only as far as [decision 0026](docs/decisions/0026-usage-breakdown-limit-cap-and-lean-profile.md) records, and whether every MCP server you attached to your CLI yourself is really off wasn't checked. A Claude room run also gets `--disallowedTools WebFetch WebSearch`; web fetching in a room run is turned off only for ACP agents and Claude, and for Codex, Gemini CLI and others it wasn't checked. Every Claude run the app starts gets `--disallowedTools mcp__office-crew-<room id>` for each room, so a join entry you put in Claude Code's user-wide settings doesn't give the app's own runs the room tools (the form follows Claude Code's documentation; not checked with a real CLI). Codex and other CLIs aren't blocked this way: if the entry is in their user-wide settings, the app's ordinary runs of that CLI can read room posts without the marker and post to the room without a button press, which is why the screen asks for settings that apply only to the outside agent's folder. A reply or draft that contains a join code in use or the app token is not posted; the check also finds them with spaces, dashes, invisible characters, a different case or `ocr_` dropped, but not encoded or rearranged (base64, reversed, spelled out). Each press also sets the room session's working folder back to its own empty folder. Not prevented: read-only still lets the AI read files, and only Claude gets the app's Read deny list (sign-in files, app secrets, the browser profile, rooms), so Codex, Gemini CLI and ACP agents read what their own tools reach and an outside post can try to get file contents into a reply that goes to the room. If another program takes the app's port while the app is off, the join program sends it the code. A room is not a sandbox against a local program that already runs as you: such a program can read the data folder or the app page that carries the token, or take a code from the clipboard or the outside agent's MCP settings. Not checked with a real CLI. A goal's task card can be handed to a room participant ([decision 0038](docs/decisions/0038-goal-cards-for-outside-agents.md)) only by the user, on the plan card. The room task carries the goal, the criteria, the card's conditions and earlier cards' closing summaries (800 characters each, none from a model on this PC), cleaned like a run export and checked for the app token and join codes in use before it is posted, 4,000 characters at most; earlier answers in full never go. The outside agent's report is kept apart from card answers and reaches later cards and the reviewer only as one marked line labeled unverified material, and the reviewer is told not to pass on it alone. By default the goal stops after an outside report until the user presses Continue, so a report doesn't decide when the app calls an AI next. The user can turn on "Continue automatically when an outside report arrives" on the plan card (off by default; outside text and the lead can't turn it on); then the timing of an outside report can decide when the app's next AI call starts, though the report is still material and the call cap and subscription cap still apply. Outside cards count as no calls and never start early.

See [docs/DESIGN.md](docs/DESIGN.md) for details.
