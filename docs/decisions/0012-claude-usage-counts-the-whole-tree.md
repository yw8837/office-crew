# 0012: Claude usage counts sub-agents and is not counted twice in a continued conversation

- Status: Accepted
- Date: 2026-11-18
- Related: `server/usage.js` (`treeTotals`, `versionAtLeast`, `settleClaude`, `Usage.record`), `server/providers/claude.js` (the `result` event, `detect()` reads the version), `server/orchestrator.js` (`#onEvent`, `#settle`, `#runAgent`), `server/index.js` (clearing a session), `test/fake-cli/fake-claude.js` (`SUBUSE`, `CUMUL`, `ZEROCRASH`), `public/js/views/session.js`, `test/usage-accounting.test.js`

## Revision (2026-12-08): Codex results are running totals of the conversation too

Codex CLI 0.172.0, checked on 2026-12-08 by sending three short messages to one conversation (a new one, then `codex exec resume` twice): `turn.completed` reported `input_tokens` 20544, 41121 and 61731, `cached_input_tokens` 18688, 39040 and 59392, and `output_tokens` 6, 11 and 17 for one-word answers. So a continued run's usage is the total of the whole conversation, and the app was adding that total to each message. Now `codex.js` marks its usage event (`thread: true`) and `settleCodex` (a pure function in `server/usage.js`) settles it with the same baseline slots as Claude (`usageBase` next to `providerSessions`, a card's own conversation, a one-off turn's slot, and within one process the previous result), tagged `kind: 'codex'` so Claude and Codex totals never mix:

- Input, cached input, cache write, output and reasoning are each the total minus the baseline.
- If any of them is smaller than the baseline (a CLI version that doesn't report totals, or a compacted conversation), the values are counted as they are, and they become the new baseline, so the next result counts only what was added after them.
- The baseline also keeps the Codex version that `detect()` read (`codex --version`) when the totals were stored. If the version differs on the next continued run (an update, or a version that could be read only one of the two times; when it couldn't be read either time, the two count as the same, so a computer where the version can never be read isn't left with nothing counted on every continued run), the first continued run after the change is not subtracted: it is counted as unknown like the case below, because only 0.172.0 was checked to report running totals.
- A continued run without a baseline (a session from before this change, an imported conversation, or after the baseline was dropped) adds nothing, keeps its totals as the next baseline, and is marked `resumeUnknown: true`. The `*` under the message then says the earlier usage of the continued conversation wasn't known, instead of the sub-agent sentence. The same `*` (with the same reason) is shown on the session total, the agent card and the session's Usage tab when one of the counted answers has it, for Claude's partial count as well.
- Unlike Claude Code, Codex writes each result to its conversation record as it goes, so when the app stops a Codex process (stop, skip, the stall and loop checks) the last totals it received stay as the baseline. Tokens spent after that last result, if Codex recorded them, are counted with the next continued run.
- Several `turn.completed` events in one process are settled against the previous one; this wasn't seen with the real CLI. Added Codex accounts (their own `CODEX_HOME`) are settled the same way, and reading the Codex limits is unchanged.

Not covered: messages and records saved before this change keep their larger numbers; only version 0.172.0 was checked, and the version rule only notices a change the app detected; `test/fake-cli/fake-codex.js` (running totals by default, `CODEXMEASURED`, `CODEXSHRINK`, `CODEXTWICE`) checks the app's arithmetic, not the real CLI; whether a stopped Codex records the tokens of its unfinished turn was not checked.

## Revision (2026-12-11): a Codex sub-agent's usage may be missing, and the app can't tell

Codex can start sub-agents (`spawn_agent` and the other collaboration tools), each in its own thread. Whether their tokens are in the number Office Crew reads was looked at in Codex's public source (tag `rust-v0.172.0`), not with a running CLI:

- `codex exec --json` handles token usage, finished items and the end of a turn only for the main thread (`should_process_notification` in `codex-rs/exec/src/lib.rs` compares the thread id). Usage notices of a sub-agent's own thread are dropped.
- `turn.completed` carries the main thread's last total. The records of collaboration tool calls in the same output have no token counts.
- Not found out: whether the Codex core adds a sub-agent's tokens to the main thread's total before that. The official sub-agents page says only that sub-agents use more tokens.

So the answer is "not known, probably missing". Nothing in the app changes: a Codex answer gets no `*` for this, because the app has no sign to go by (it doesn't read collaboration tool calls). The tokens shown for a Codex agent that used sub-agents, and everything counted from them (session and agent totals, today's totals, the meeting usage limit), can be too low. The percentage of the subscription limit comes from the service, so it is not affected.

## Context

Claude Code's result message has three usage fields that count different things (Agent SDK cost tracking documentation, read on 2026-11-18):

- `usage`: the tokens of the main agent in that turn only. Tokens used by sub-agents (the Task/Agent tool) are not in it.
- `modelUsage` (model name → `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `costUSD`) and `total_cost_usd`: sub-agents included.
- These two are running totals. Office Crew sends the turns of one CLI process over standard input, and each result carries the total of that process so far. Claude Code saves a conversation's totals to its transcript only when the process exits normally, and restores them when a later process continues (`--resume`) or forks that conversation, so that process's results include the earlier spend too (from Claude Code 2.1.277; before that, a continued conversation started from zero). A process that is killed saves nothing, and the final result of a crash may carry zeros.

Office Crew added `usage` and `total_cost_usd` to each message as they came. So the tokens missed what sub-agents used, and the cost of a continued conversation was counted again on every call. The meeting usage limit, the session and agent totals and today's totals all read these numbers.

## Options

1. Keep `usage` only. Simple, but sub-agent work stays invisible, and the meeting limit undercounts an agent that delegates.
2. Use `modelUsage` and `total_cost_usd` as they come. Sub-agents are counted, but a continued conversation is counted again on every call, more each time.
3. Use `modelUsage` and `total_cost_usd`, and subtract the totals of the same CLI conversation's previous result (a baseline kept next to the conversation id). When the numbers can't be trusted, count less, not more: fall back to `usage` and mark the count as partial.

## Decision

Option 3.

- `claude.js` passes `modelUsage` and `total_cost_usd` along with `usage` in the usage event (`tree`); it does not compute anything. Other providers are unchanged.
- `settleClaude` (a pure function) decides the amount of one result. Besides the result, it gets the baseline (or none), whether the call continued a conversation, and the Claude Code version that `detect()` read from `claude --version` (or none):
  1. Whether the totals carry earlier spend: a later result of the same process always does; the first result of a process that continued a conversation does from 2.1.277 and does not before (`versionAtLeast`, a pure comparison); with an unknown version the app can't tell.
  2. Older than 2.1.277, first result of a process: the baseline is not used. The totals are that call's own amount (or `usage`, if that is larger).
  3. With a baseline: each item is the total minus the baseline. If the totals went down or grew by less than `usage`, a result the CLI never saved is in the baseline (the app stopped the process, or it crashed): only `usage` is counted and the count is partial; the whole conversation is never counted again. Only when the version is unknown and the call did not continue a conversation are the totals taken as that call's own amount.
  4. Without a baseline: a call that continued a conversation (an imported conversation, a session from before this change, or after the app dropped the baseline) may carry earlier spend, so `usage` is counted, no cost is added, and the count is partial. A new conversation counts its totals.
  5. The cost is the total cost minus the baseline's; when that is negative, 0 and partial. Without `modelUsage`, `usage` is counted as it is, the count is partial, and the cost follows the same rules.
  6. No item is smaller than `usage`. `sub` = the result's tokens minus `usage`'s tokens: what was used outside the main agent (sub-agents, and anything else the totals grew by), never below 0.
- The orchestrator keeps the baseline per session and agent in `session.usageBase[agentId] = { id, input, output, cacheRead, cacheWrite, cost }`, next to `providerSessions`. `id` is the CLI conversation id that a later call would continue. A call uses the baseline only when it continues exactly that id; a new conversation, another AI, a loop restart or an import therefore never uses it. Within one call, each further result (an extra instruction sent to the same process) is settled against the previous result of that call.
- A baseline that can't be trusted is dropped or not stored: when the app stops a process that had already produced a result (stop, skip, "End meeting", the stall and loop checks, quitting the app), because Claude Code may not have saved that result, and a result that arrives after the stop is not stored either; when a result has no `modelUsage`; when the totals are smaller than the baseline. Totals of zero (a crash) are not stored, and the previous baseline stays. Clearing a session removes all of them.
- The settled amount is what goes into `message.usage` (with `partial: true` and `sub` when they apply) and into the usage records by provider, day and agent, so the meeting usage limit, the session, agent and today totals all count the same thing.
- On screen, the token count under a message and on an agent's card in the right panel gets a `*` when the count is partial. The tooltip says that sub-agent usage may be missing, or how many tokens were used outside the main agent; the `*` carries the same text as its accessible name for screen readers.

## Consequences

- An agent that delegates to sub-agents now shows and spends more of the meeting usage limit, which is the point.
- Not covered: sub-agent usage of Codex, Gemini CLI and the other providers may still be missing. Messages and records saved before this change are not corrected. The cost is the CLI's own estimate. When the version could not be read, the app guesses by the rules above. The first call that continues an imported conversation or a session from before this change, and the first call after the app stopped a call that had already answered, count only the main agent, without sub-agents, add no cost and are marked partial. What background sub-agents used after a result was reported may be counted in the next call. If the same conversation was continued outside the app, that usage is counted once in the next call. This was checked with fake CLIs only, not reproduced with a real Claude Code.
- To undo: settle Claude results with `usage` and `total_cost_usd` again in `#onEvent`. The `usageBase`, `partial` and `sub` fields can stay; older code ignores them.
