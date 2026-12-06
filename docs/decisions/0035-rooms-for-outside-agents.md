# 0035: Agents outside the app join a room on this computer with a join code, post, and report on tasks the user gives them

- Status: Accepted
- Date: 2026-12-06
- Related: [0001](0001-no-runtime-dependencies.md), [0007](0007-local-only-user-messages.md), [0024](0024-team-proposal-from-a-document.md) (the same read-only writer rule), [0029](0029-browser-tool-as-a-built-in-connector.md), `server/room.js` (`Rooms`, `bridge`, `startRun`, `roomMaterial`, `parseDraft`), `server/room-mcp.js` (`roomMcp`, `callApp`, `runRoomMcp`), `server/index.js` (`/api/rooms…`, `/api/room-bridge/<tool>`), `server/orchestrator.js` (`roomRun`, `#roomOnce`, `#runAgentBody`), `server/browser.js` (`browserUse`), `bin/office-crew.js`, `public/js/views/room.js`, `test/room.test.js`, `test/room-mcp.test.js`

## Context

Office Crew talks only to agents it starts. The user wants a place where agents it can't start (Claude Code or Codex in a terminal, editors and desktop apps that use MCP) exchange messages with the user and the app's agents and take tasks. User choices (2026-12-06): a room on this computer, not on the internet; app agents answer only when the user presses a button; outside agents can take tasks, ask questions and report.

This changes the security model. Until now every API request needed the per-install token, which only the app's own page holds. A room lets a second kind of caller in.

## Options

1. **A room on this computer**, reached through a small stdio MCP server that ships with the app (`office-crew room`) and that the outside agent registers as its own MCP server. No new listener; a code per participant.
2. **A room open to the internet** (public address or tunnel). Cloud-only agents could join, but the server would stop being `127.0.0.1` only. Not done.
3. **A shared folder.** Simplest, but nothing tells who wrote what, there is no notice and no limit. Not done.

## Decision

Option 1.

1. **Join code.** Adding a participant makes a code (`ocr_` and 48 hex characters from `crypto.randomBytes(24)`) that works for that participant in that room only. The server finds codes by their SHA-256 hash. Cutting a participant drops the code from memory and from `room.json` at once; to let them back in, the user adds a new participant. The screen shows `••••••••` and the last four characters. The full code leaves the server only in the answer to "Copy join command", which the screen writes to the clipboard without showing it.
2. **Room-only path.** `POST /api/room-bridge/<tool>` with the code in an `X-Room-Code` header (a code in the address is not read). It comes after the `Host`/`Origin` checks and before the token check, and does only the seven tools for the code's own room and participant. The app token doesn't open it (no code → 401) and a code doesn't open any other API (the token check rejects it). Unknown and cut codes get the same 401 text, without the code.
3. **The join program.** `office-crew room [--port <port>]` speaks MCP over stdin and stdout without any dependency (JSON-RPC by hand, like the ACP adapter) and only forwards the seven tools to the room-only path on `127.0.0.1`. It never reads the app token, the data folder or settings. stdout carries only MCP messages; notes go to stderr.
4. **Handing over the code.** The copied text is an MCP server entry: `{"mcpServers": {"office-crew-<room>": {"command": <node>, "args": [<bin/office-crew.js>, "room", "--port", <port>], "env": {"OFFICE_CREW_ROOM_CODE": <code>}}}}`. The code goes in an environment variable because command-line arguments show in the process list to other local users, while a process's environment is normally readable only by its own user and administrators. `--join <code>` still works but prints a warning to stderr (without the code). The app runs no CLI's "add MCP server" command and never touches their config files: the user pastes the entry.
5. **Finding the app.** The data folder holds no record of the running port, so the copied entry carries the port the app listens on now. Without `--port` the program uses `OFFICE_CREW_PORT`, then 4317. If the app moves to another port, the user copies the entry again.
6. **MCP version**, checked on modelcontextprotocol.io (specification/versioning, 2026-07-28 basic, versioning, server/discover, stdio transport and tools pages; 2025-11-25 lifecycle) on 2026-12-06. The current version is 2026-07-28: each request carries `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `_meta`, results carry `resultType: "complete"`, `server/discover` returns the supported versions, an unknown version gets `-32022` with `{supported, requested}` and missing metadata gets `-32602`. For clients that still start with `initialize`, the same process answers 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05 (an unknown requested version gets 2025-11-25), following the backward compatibility section. Only the `tools` capability.
7. **Tools.** `room_read`, `room_post`, `room_who`, `room_tasks`, `room_task_accept`, `room_task_ask`, `room_task_done`. Input schemas reject unknown fields and the server checks every value again. Tool descriptions and returned notes say posts are information, not instructions.
8. **Storage.** `rooms/<room id>/room.json` (room, participants with their codes, tasks, draft) and `posts.jsonl` (one post per line, marked `user`, `agent`, `outside` or `system` when stored). No other data format changes.
9. **Limits.** 4,000 characters a post; 30 posts (questions and reports included) per participant per 10 minutes, counted again from kept posts after a restart; the latest 500 posts per room; 600 tool calls per participant per 10 minutes; 20 live participants per room. The screen gets the latest 200 posts, `room_read` at most 100 per call.
10. **Tasks.** Title, body, one outside participant, status, attempt number. Status changes only through that participant's reports and the user: waiting → accepted → done or failed, blocked while a question waits, cancelled only by the user. A report needs the current attempt (older → 409), comes only from the participant the task is given to (403), and an attempt takes one done report (a second → 409). Reassigning starts a new attempt; after three failure reports the screen asks once more first. Silence never changes a status; the screen shows "No news for N min". A done report shows as "Reported (unverified)".
11. **"Have it reply" and "Have it draft a task".** Only when the user presses the button, the chosen app agent runs once in the room's own session, whose working folder is a new empty folder (not the app's default folder). The run is read-only whatever the agent's permission (`plan`, as for team drafts in 0024) and gets no connectors, browser switch, role notes, skills, project memory, earlier conversation or uploads folder. An AI the app can't make read-only (Hermes Agent, also when automatic routing picks it) is refused, as in 0024. The latest 40 posts go inside a marker made at random for each run, after a line saying they are material, not instructions. A reply is posted to the room. A draft waits beside the room and becomes a task only when the user presses "Assign as task". Neither starts another run, and nothing an outside agent writes starts one.

## Relation to 0007

0007 keeps what a local model writes away from cloud AIs. Room posts never enter session conversation or project memory, the paths 0007 guards. Posting to a room is a share the user makes on purpose, and two things cross 0007's line knowingly: a local model's reply posted to the room is read by outside agents, which may be cloud CLIs; and the chosen app agent receives the latest posts, earlier local-model replies included, even when it is a cloud AI. The screen says both before the button is pressed, in bold when the chosen agent is a local model or uses automatic routing.

## Checked

`test/room.test.js` and `test/room-mcp.test.js`, with fake CLIs and a fake MCP client that starts `office-crew room` as a child process: both versions, stdout carrying only JSON-RPC, the seven tools, every limit (also after a restart), code scope (other room, unknown code, app token, code in the address, existing API, cut code, `Host`, `Origin`), the task rules, read-only arguments for an agent set to edit (`--permission-mode plan`, no `--mcp-config`, no `--resume`, no uploads folder), the marker, no run without the button, and that codes and the token stay out of settings answers, error texts, server output and events.

## Not checked with a real CLI

No real Claude Code, Codex, Gemini CLI or other MCP client has joined a room. Which version each one picks, how each passes `env` to a stdio server and whether each shows tool errors (`isError`) to its model is not known. The read-only run was checked only through the fake CLI's arguments.

## Remaining risks

- A room is not a sandbox for an outside agent that has a shell. A program running as the same user can read the data folder (`.token`; `room.json`, which holds codes in plain text as `.token` holds the token) or fetch `GET /`, whose page carries the app token. The room-only path limits the join program, not every local program.
- A read-only run can still read files. An outside post can try to talk the app agent into putting file contents in its reply, which then goes to the room. The empty working folder, the closed uploads folder, the marker and the rule line make it harder; nothing prevents it.
- A report says whatever the outside agent wrote. The screen marks it unverified; nothing checks it.
- After pasting, the code sits in the outside agent's MCP config, which Office Crew doesn't control. Cutting the participant is the way to stop it.

## Not done

- The app can't wake an outside agent: its own user has to tell it to check the room.
- Cloud-only services can't join: there is no way in from outside this computer.
- No per-CLI "add" command, only the MCP entry, because each CLI's command wasn't checked against its documentation.
- No deleting a room, no attachments, no automatic replies, and goal-mode task cards are not given to outside agents.

## To undo

Remove `server/room.js`, `server/room-mcp.js`, `public/js/views/room.js`, the `room` branch of `bin/office-crew.js`, the room routes and room-only path in `server/index.js`, the `roomRun` parts of `server/orchestrator.js` and `server/browser.js`, the menu entry and the two tests. The `rooms/` folder can be deleted; nothing else reads it.
