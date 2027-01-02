# 0063: Leave out of a run what it can't use

- Status: Accepted
- Date: 2027-01-02
- Related: [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) (light mode), [0054](0054-prompt-assembly-skill-candidates-and-rules-once.md) (the CLI's skill list), [0056](0056-outside-tools-on-request-and-light-runs.md) (tools on demand), `server/providers/claude.js`, `server/providers/codex.js`, `server/orchestrator.js`, `test/lean-skills.test.js` (5 and 6), `test/lean-light.test.js`

## Context

The owner asked why Mixdog, an app with its own engine, uses fewer tokens, and what of that can be used here. In Mixdog's published GPT-5.6 runs (445 each) it used 0.61 times Codex's weighted tokens for about the same score (385 against 383). Roughly 40% of the difference in input came from fewer requests, 32% from less text piling up during the work and 28% from a smaller first request (4.7K against 14.4K tokens). With Claude Opus 5 against Claude Code it was 0.80, from one run, and ten tasks made most of that difference. Removing repeated text, which its documentation names, happened 0 times in its three reports.

Office Crew starts the official CLIs, so it can't rewrite their tool descriptions or the text already sent. It can leave things out through documented arguments. In 23 Claude runs the app had started on one PC, the opening text and re-reading it made up about 64% of the weighted cost. Those runs were short (4.1 calls on average) and more than half were quality tests, so a long goal has a smaller share.

## Decision

1. **Claude: three tools are always denied** (`ScheduleWakeup`, `ListAgents`, `ReportFindings`). The first wakes an interactive loop, the second lists running subagents and other sessions to message (a subagent still reports back by itself), the third shows review findings in Claude Code's own screen. The list is the same, in the same order, for every ordinary run, because runs with different tool lists can't share the cached tool descriptions.
2. **Claude: light runs the app itself starts** (the lean ones of 0026) and a room's single run also lose `Agent` and `Workflow`. They answer in text from what is in the prompt, and a room's run reads text from outside. An agent the user set to light mode keeps both in its other work.
3. **Claude: `cliSkillTrim`** (off by default) caps the skill list at 8,000 characters through `SLASH_COMMAND_TOOL_CHAR_BUDGET` and denies `Workflow`. The documentation says names always stay and the least used skills lose their descriptions first. When the list from the user's skill folder is under the cap already, the cap alone might change nothing, so unattached skills also go name-only as in 0054. If the user set a budget (that variable, or the same variable or `skillListingBudgetFraction` in a user or project settings file the run reads), or such a file can't be read, the app leaves it alone and uses the older way of 0054.
4. **Codex: the two question tools are off** (`tools.experimental_request_user_input.enabled=false`). Nobody can answer them in `codex exec`, and the app has its own way to ask.
5. **Codex light mode really turns the multi-agent tools off** (`agents.enabled=false`, and `features.multi_agent_v2=false` for users who turned that on, because it wins over the first). Light mode already passed `--disable multi_agent`, but in 0.172.0 the model's own setting wins over that flag.

Only for versions this was checked on or later: Claude Code 2.1.358, Codex 0.172.0. An unknown or older version gets the same arguments as before.

## Measured

Both CLIs were pointed at a stand-in API server on the same PC, with a made-up key, and the requests were saved. No AI was called. Characters of the first request (tools, system text and messages) on a PC with 148 Claude skills and 359 Codex skills:

| Run | Before | After |
|---|---|---|
| Claude, ordinary | 103,005 | 93,935 (-9%) |
| Claude, ordinary, `cliSkillTrim` on | 90,665 (0054) | 70,684 (-22%) |
| Claude, light run started by the app | 56,024 | 32,455 (-42%) |
| Codex, ordinary | 113,847 | 110,874 (-3%) |
| Codex, ordinary, `cliSkillTrim` on | 110,874 (off) | 96,286 (-13%) |
| Codex, light mode | 57,377 | 42,068 (-27%) |

Also seen there: a Claude subagent (Explore) still starts and answers with the three tools denied, a continued Codex conversation starts normally with the new arguments, and a second Claude request in the same run adds only the new messages. A continued Claude conversation isn't sent a second skill list when the cap is turned on, but it keeps the long one it started with, so the setting helps new conversations. Haiku gets the same effect as Sonnet (90 made-up skills: 89 lost their descriptions on both). Of the 15,309 characters saved in Codex light mode, 2,973 are the question tools.

## Consequences

- Characters, not tokens. By weight the ordinary Claude saving is smaller than 9%, about 1.5 to 2% of a short run by estimate (9,070 characters at 3 to 4 per token, weighted as in those 23 runs), because tool descriptions are often read from the cache. Real runs will show it.
- With `cliSkillTrim` on, a skill that needs the `Workflow` tool doesn't run in the app, and Claude picks unattached skills on its own less often when their descriptions are gone. The 90,665 was measured separately on the same PC. Answer quality with the shorter list wasn't measured, which is why the setting stays off by default.
- Without `ReportFindings`, a review skill has to give its findings as text. That wasn't tried with a real AI.
- The first run of each model after the update writes the tool descriptions to the cache again. Tools come first in a request, so a conversation continued across the update, or across turning `cliSkillTrim` on or off, may write its whole earlier text to the cache again once.

## Not done

- **Five-minute cache for single runs.** A prefix written for five minutes isn't counted as read by a later one-hour run, so the next run could cost more.
- **Starting one agent first so the others read its cache.** In the 23 runs every cold start was the first of its kind, so there was nothing to gain that we could see.
- **Denying the user's own subagent types.** It saves 8,431 characters here, but other skills and instructions call them by name and would fail quietly.
- **Lower limits on tool output.** No result in the 23 runs was over 8,000 characters.
- **Lower reasoning effort by default.** Output was 10% of the cost, and 0052 already records what it would change.

To undo: empty `UNUSED_TOOLS` in `server/providers/claude.js`, and remove `NO_ASK` and `NO_TEAM` from the arguments in `server/providers/codex.js`.
