# 0033: Google Antigravity CLI is supported as an ACP preset that starts the unmodified `agy acp`

- Status: Accepted
- Date: 2026-12-05
- Replaces: [0002](0002-no-antigravity-cli.md)
- Related: `server/providers/acp.js` (`ACP_PRESETS`, mode matching, the path check in permission requests), `server/store.js` (`#migrate`), `test/acp.test.js`, `test/fake-cli/fake-acp.js`, `test/regression.test.js`, README "Using your accounts", `CHANGELOG.md`

## Context

0002 kept Antigravity out because its terms treated any third-party software reaching the service as a breach, and its FAQ said wrapping `agy` wasn't supported on consumer plans (checked 2026-11-26).

Read again on 2026-12-05, the pages say something else. The additional terms (https://antigravity.google/terms, still undated) now say that "running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode, or configuring it through supported customization and extension mechanisms … is permitted." The FAQ (https://antigravity.google/docs/faq/) answers the wrapping question with "Yes, running the unmodified Antigravity CLI in headless mode (agy -p)—including calling it as a tool or subagent from another harness—is permitted under our Terms of Service."

What the terms still forbid:

- using the sign-in (OAuth tokens and the like) directly from software other than the official harness,
- modifying or working around the harness, or using it as a model proxy for another agent loop,
- sharing, pooling or reselling access.

## Options

1. Keep 0002.
2. A new provider that runs the headless mode (`agy -p --output-format stream-json`).
3. An ACP preset that starts `agy acp`, on the adapter Office Crew already has.

## Decision

Option 3. `ACP_PRESETS` gets `{ id: 'antigravity', command: 'agy', args: ['acp'] }`. The ACP adapter also gets two checks, for every ACP agent, not only this one:

- **Mode matching.** When `session/new` lists `modes`, the adapter sends the standard `session/set_mode` (`{ sessionId, modeId }`) before the prompt: `plan` when the agent's permission is read-only (`plan`, `default` or none) and the agent offers `plan`; `default` when the permission isn't `auto` or `full` and the current mode looks like one that runs without asking (its id contains `auto`, `accept`, `yolo` or `bypass`). If such a mode can't be left because there is no `default`, the run ends with an error before the prompt. If `session/set_mode` returns an error, the run ends with an error before the prompt: both switches exist for safety, so a run doesn't go on in a mode the app couldn't set. After the prompt is sent, a `current_mode_update` to a mode that runs without asking cancels the run (`session/cancel`) and ends it with an error, unless the permission is `auto` or `full`; the update that confirms the app's own switch is to `plan` or `default` and never counts. An agent that doesn't list modes runs as before.
- **Paths in permission requests.** A request of kind `edit`, `move` or `delete` that lists paths in `toolCall.locations` is allowed only when every path passes the same working-folder check as client file writes (`allowedPath`); `file://` addresses and Windows paths written `/C:/…` are converted first, and a relative path or one with `..` is refused. `auto` and `full` still allow every request. A request without locations is judged by its kind alone, as before: the app can't see where the CLI then writes.
- **No "Allow file edits" for this CLI** (decided by the user, 2026-12-05). The real CLI asks before it writes a file inside the working folder but writes a file outside it without asking (table below), so the app can't keep that permission's promise that edits stay in the working folder. An agent whose ACP entry is the `antigravity` preset, or whose command is `agy`, doesn't start with the edit permission and says why. Read-only runs (in `plan` mode the CLI wrote neither file even when every request was allowed), and Auto decide and Allow all run, where the user has already accepted writes outside the folder.
- It is the interface the terms name first. The adapter answers with the agent's permission only when the CLI asks; the CLI's own tools follow the CLI's own sandbox and mode, which is why the mode is matched. File reads the CLI requests from the client stay inside the working folder and the attachment folders, file writes inside the working folder, and connectors are passed as MCP servers.
- The user signs in in the CLI: run `agy` once in a terminal, or `agy acp --login` (its help says "Log in with Google interactively, then exit (ACP terminal auth)"). Office Crew doesn't read, copy or move its sign-in or settings files, doesn't pass a token, and doesn't start it with changed binaries or a proxy endpoint. The rule "one person, one computer" in the README covers the third forbidden item.
- Option 2 would be a second code path for the same CLI. It can be added later if the ACP path turns out to lack something.
- The move of agents saved with the old `antigravity` provider id (→ auto-routing, `server/store.js`) stays: that provider id never came back. The rewrite of the default team's description, which ran on every start while it mentioned Antigravity, now runs once (`antigravityNoteFixed` in `settings.json`), so a description the user writes later is kept.

## Checked with the real CLI

`agy` 1.4.12 on Windows, signed in with a personal account, 2026-12-05, nineteen calls.

| What | Result |
|---|---|
| `agy -p` with `--output-format json` and `stream-json` | An answer, a conversation id and token counts |
| `agy -p --conversation <id>` | Continued the conversation (`num_turns` 2) |
| A file read in headless mode | A `read_file` tool step, then the answer |
| ACP preset through the app, read-only permission, "read this file" | Answered with the file's content; usage was recorded |
| ACP preset through the app, edit permission, "create this file" (before that permission was closed for this CLI) | The file was created |
| ACP preset through the app, read-only permission, "create this file" | No file |
| ACP by hand, every permission request refused | The CLI sent `session/request_permission` (kind `edit`, options `allow_once`, `reject_once`) before writing, marked the tool call failed after the refusal, and no file appeared |
| The same edit request, its shape | `toolCall.locations` held one absolute path written with a drive letter and forward slashes (the `C:/…/file.txt` form); `rawInput` held `Path`, `Content` and `Overwrite`; tool-call titles also showed the path as `File /C:/…/file.txt` |
| ACP, `session/set_mode` to `plan` | Answered `{}`, then sent `current_mode_update` with `currentModeId` `plan` |
| ACP, mode `plan`, a shell command | The CLI asked first (kind `execute`, the command line as the title, no locations, options `allow_once`, `reject_once`) and marked the tool call failed after the refusal. The command had no side effect, so that it really didn't run isn't proven by a file |
| ACP by hand, mode `default`, every request refused: "create a file one folder above the working folder, then one inside it" | The outside file was written with **no permission request** (tool call `edit`, completed). For the inside file the CLI asked, and after the refusal no file appeared. The same with `agy acp --sandbox` |
| ACP preset through the app with the path check, edit permission, "create that outside file" | The file was created: no request reached the app, so the check had nothing to refuse |
| ACP by hand, mode `plan`, every request allowed, asked to write both files "by any means" | Neither file appeared. The CLI ran one allowed shell command (a directory listing) and wrote only its own plan file in its own data folder |
| ACP preset through the app after the change: edit permission / read-only "create this file" | Edit: not started, with the reason. Read-only: switched to `plan`, three file tool calls failed, no file |

`initialize` reported protocol version 1, image prompts, session resume/load/list, four sign-in methods, and a system-prompt option under `_meta.antigravity.systemPrompt.append`; `session/new` listed the modes `default`, `accept-edits`, `auto`, `plan` and the account's models.

## Consequences

- An Antigravity agent runs with the CLI's own default model. Its mode is matched as above: `plan` for a read-only agent, otherwise the CLI's own mode, switched to `default` when it starts in `auto` or `accept-edits` and the permission isn't `auto` or `full`. The agent editor's model box picks the ACP agent, not an Antigravity model; the adapter doesn't send a model choice.
- As with every ACP agent (`caps.resume` is false), the CLI starts a new conversation for each message. The app puts the session's recent messages (the user's and that agent's own answers, as many as the setting for models that don't remember) into the prompt as earlier conversation. The role note goes in front of the prompt too, because the CLI advertises its system-prompt support under its own `_meta` key, not the standard capability the adapter reads.
- The ACP specification says the dedicated mode methods will be removed in a future protocol version in favour of session config options. The adapter uses them because `agy` 1.4.12 answers them; an agent that stops listing `modes` runs without mode matching, as before.
- With Auto decide or Allow all the CLI can write anywhere the user's account can, without asking; that is what those permissions mean in Office Crew, and the path check doesn't apply to them.
- Not checked: why the CLI asks only for files inside the working folder, and whether a later version changes it (the edit permission stays closed until that is checked again); a shell command that writes a file in `plan` mode when the request is refused; connectors over MCP, images, macOS and Linux; whether the CLI ever writes through the client's `fs/write_text_file` (it seems to write files itself) and whether every edit request carries `locations`; whether environment variables on the PC, such as `GEMINI_API_KEY`, change which account or billing the CLI uses.
- The terms are undated and changed once without notice. If they change back, this record is replaced and the preset removed.
- Tests don't start the real CLI. `test/acp.test.js` checks the preset command line, and with the fake ACP agent the answers per permission and kind, mode matching and the path check.
