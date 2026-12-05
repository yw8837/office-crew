# 0033: Google Antigravity CLI is supported as an ACP preset that starts the unmodified `agy acp`

- Status: Accepted
- Date: 2026-12-05
- Replaces: [0002](0002-no-antigravity-cli.md)
- Related: `server/providers/acp.js` (`ACP_PRESETS`), `test/review-fixes.test.js`, README "Using your accounts", `CHANGELOG.md`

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

Option 3. `ACP_PRESETS` gets `{ id: 'antigravity', command: 'agy', args: ['acp'] }`. Nothing else in the code changes.

- It is the interface the terms name first, and the existing adapter already does what the rest of Office Crew's rules need: the CLI asks before a tool runs and the adapter answers from the agent's permission, file reads and writes requested from the client stay inside the working folder, and connectors are passed as MCP servers.
- The user signs in in the CLI. Office Crew doesn't read, copy or move its sign-in or settings files, doesn't pass a token, and doesn't start it with changed binaries or a proxy endpoint. The rule "one person, one computer" in the README covers the third forbidden item.
- Option 2 would be a second code path for the same CLI. It can be added later if the ACP path turns out to lack something.
- The move of agents saved by pre-release builds (provider `antigravity` → auto-routing, `server/store.js`) stays: that provider id never came back.

## Checked with the real CLI

`agy` 1.4.12 on Windows, signed in with a personal account, 2026-12-05, eight calls.

| What | Result |
|---|---|
| `agy -p` with `--output-format json` and `stream-json` | An answer, a conversation id and token counts |
| `agy -p --conversation <id>` | Continued the conversation (`num_turns` 2) |
| A file read in headless mode | A `read_file` tool step, then the answer |
| ACP preset through the app, read-only permission, "read this file" | Answered with the file's content; usage was recorded |
| ACP preset through the app, edit permission, "create this file" | The file was created |
| ACP preset through the app, read-only permission, "create this file" | No file |
| ACP by hand, every permission request refused | The CLI sent `session/request_permission` (kind `edit`, options `allow_once`, `reject_once`) before writing, marked the tool call failed after the refusal, and no file appeared |

`initialize` reported protocol version 1, image prompts, session resume/load/list, and four sign-in methods; `session/new` listed the modes `default`, `accept-edits`, `auto`, `plan` and the account's models.

## Consequences

- An Antigravity agent runs with the CLI's own default model and its `default` mode. The agent editor's model box picks the ACP agent, not an Antigravity model; the adapter doesn't send a model or mode choice yet.
- As with every ACP agent, each message is a new conversation (`caps.resume` is false), and the role note goes in front of the prompt, because the CLI advertises its system-prompt support under its own `_meta` key, not the standard capability the adapter reads.
- Not checked: a shell command request (the run above stopped at the refused write), connectors over MCP, images, macOS and Linux.
- The terms are undated and changed once without notice. If they change back, this record is replaced and the preset removed.
- Tests don't start the real CLI; the preset test only checks the command line.
