# 0058: Tasks can arrive through a Notion table, and Muse Code and OpenClaw get one-click ACP presets

- Status: Accepted
- Date: 2026-12-24
- Related: [0033](0033-antigravity-cli-over-acp.md) (ACP presets and permissions), [0035](0035-rooms-for-outside-agents.md) (agents on this PC join a room), `server/mailbox.js`, `server/providers/acp.js` (`unprovenCli`), `public/js/views/mailbox.js`, `test/mailbox.test.js`, `test/acp.test.js`

## Context

The owner asked whether AI assistants such as Pickle or Muse can work with the crew. Two kinds came up:

- Assistants with a command-line program that speaks ACP: Muse Code (`muse acp`) and OpenClaw (`openclaw acp`). These can join a team like the other ACP agents.
- Assistants that live only in their company's app, such as Pickle. No public API was found, and Pickle's terms (effective 2026-12-19) don't allow access other than through its own app. It does connect to Notion, so a Notion table can sit between it and the crew.

## Options for the mailbox

- An agent reads Notion through a connector on a schedule: every check costs AI usage even when nothing arrived, and a scheduled run can't answer a permission question.
- An unofficial relay to the assistant: against its terms.
- **The app calls Notion's official API itself**: checks cost no AI usage, and the app decides what runs. The user makes a token. Chosen.
- Webhooks need a public address, so the app asks Notion every few minutes instead.

## Decision

**Mailbox.** Off until the user pastes a Notion token and a page link. The app then makes one table on that page and asks for new rows every 1, 5, 15 or 60 minutes (5 by default) while it runs. A row becomes a task for the chosen team or agent, and the answer goes into that row with its status.

- By default nothing runs until the user reads the task and presses start. The run then has the agents' own permissions.
- "Automatic start" is a separate choice. Nobody has read the text, so those runs are read-only, get no connectors, outside tools or web access, start one at a time, stop at 10 a day, and neither read nor enter project memory. They follow the rules of scheduled runs (no questions, no goal mode, skipped when today's budget is used up). Web access is off because a task text could otherwise ask an agent to read a file and open an address that carries it away. Only an AI the app can lock this way takes part: Claude (plan mode; web, command and write tools denied even if the user's own settings allow them; no MCP servers from those settings) and AIs without tools (API and local models). Codex, Gemini, Hermes and ACP agents are left out, since the app can't turn off every MCP server or web tool they load from their own settings; one of the allowed AIs covers their turn when automatic takeover is on, and otherwise the task fails.
- What was shown is what runs: the text is fetched once and later edits in Notion are not picked up. A row is taken once two minutes have passed since the edit time Notion reports, so a half-written task isn't read. Invisible characters are made visible.
- A row is taken once. Its page ID is stored before Notion is told.
- Writing the answer isn't repeated when it is unclear whether Notion got it; the screen offers a button. Requests Notion certainly refused, and status changes that failed, are repeated at the next check.
- Only the first run's answer is sent, after the masking used for exports (saved keys, token-like text, mail addresses, home and work folder paths).
- The token is in `mailbox/state.json` in the data folder (mode 0600), not in the settings, and never in a response to the screen.
- Two apps on one data folder: only the one that runs schedules runs the mailbox.

**Muse Code and OpenClaw.** Added from their official documents; neither has been run with its real CLI. Their own rules may approve a tool without asking the app, so the app can't promise "edits only inside the work folder" or "read only". They run with Auto decide and Allow all, are refused with Allow file edits, and run read-only only when the CLI offers a `plan` or `read-only` mode. OpenClaw rejects MCP servers sent by the client, so connectors are left out and the answer says so.

## Consequences

- Anyone who can write in the table can give the crew tasks. With automatic start, a read-only agent can still read files on this PC and put them in an answer, and masking only catches values it recognises. The screen says not to turn it on if others can write there.
- Task text and answers are stored at Notion under the user's account.
- A session started automatically stays read-only if the user continues it; start a new session to change files.
- Not covered: images and files attached to a row, asking an assistant from the crew's side, and two PCs sharing one table (both could take the same row).
- Tested with a stand-in for Notion and test CLIs. Not checked yet: the real Notion service, whether Pickle can add rows to this table, the real Muse Code and the real OpenClaw.
