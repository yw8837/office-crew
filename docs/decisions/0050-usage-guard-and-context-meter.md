# 0050: A usage guard before each auto-continued goal, a run-out forecast and a context meter

- Status: Accepted
- Date: 2026-12-13
- Related: [0045](0045-auto-continue-goals.md) (auto-continue; this record adds a stop condition), [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) (subscription % cap; the guard reuses it as its threshold), [0008](0008-handoff-to-another-ai.md) (handoff note; reused for "summarize and continue"), [0012](0012-claude-usage-counts-the-whole-tree.md) (why a result's usage is not a context size), `server/usage-guard.js` (`guardCheck`, `guardText`), `public/js/usage-forecast.js` (`pushSample`, `forecast`, `pickForecast`, `contextWindow`, `contextPct`, `lastContext`), `server/usage.js` (`limitHist`), `server/orchestrator.js` (`#usageGuard`, `#chainAfter`, `#autoGo`, `#handoffNote`, the `context` event), `server/providers/claude.js` (the `context` event), `server/index.js` (`POST /api/sessions/:id/handoff` with `restart`), `public/js/views/usagemeter.js` (`ForecastLines`, `CtxMeter`), `test/chain-usage-guard.test.js`

## Context

Auto-continue (0045) can start several goals in a row without a person. Its stop conditions count goals and calls, but not the subscription windows: a chain could start a new goal with the 5-hour window at 95% or after today's share of the weekly window is gone. The subscription % cap (0026) only asks once a goal is already running. Users also could not see whether the current pace would run a window out before it resets, or how full an agent's conversation is.

## Options

- Rely on the 0026 cap inside each goal. It asks mid-goal, after the next goal has already been started and its first calls spent.
- Estimate usage by reading CLI history files or calling a usage API. Against the rule that the app never reads CLI files, and adds calls.
- Before each continued goal, look only at what the app already received (limit events in the CLI stream, the daily share, the % cap) and stop with a written reason when any AI the next goal uses is at risk. Chosen.

## Decision

1. **Usage guard.** The app checks every AI of the current team (stage members and the chair; auto-routing members have no fixed AI and are skipped). It calls no AI. It runs at two points: before the chair's next-goal search, when the goal left nothing unmet (if it would stop, the search's one call is skipped and the reason is kept in `m.autoFind`), and in `#chainAfter`, after the existing stop conditions and before the next goal is set up.
   - A 5-hour window (or any other short window) at or above the threshold is at risk, unless it resets within 30 minutes: then what is left may be used.
   - A window that is already full (100% or more, or a rejected record's window with a reset time that hasn't passed) is at risk too, unless it resets within 30 minutes; with no reset time it stops. It is not left to the usage-limit wait (0019): with the default `waitForResetMin` of 0 the goal would start on that AI and stop at its first work step waiting for a person, which is the goal this guard is meant not to start.
   - A weekly window at or above the threshold is at risk (unless it is full and resets within 30 minutes), and so is a weekly window whose spending today is over the daily share. The daily share is the daily budget % (`dailyBudgetPercent`) when the daily budget setting is on; when it is off it is the % left at the start of today divided by the days until the reset (at least one day), so the share grows as the reset nears.
   - The threshold is the % cap (`limitCap`); when the cap is off (0) the guard uses 90. The goal card shows the threshold and the daily-share rule in use.
   - An AI with no live usage record is not blocked and is written as "unknown". Records older than "Use now again" are ignored, as with the cap. Models on this PC are skipped.
   - If any AI is at risk the chain stops with the reason `usage`, and the chain report says which AI, which window, the %, and when it resets. Otherwise the next goal's progress log gets one line with the same summary.
   - The goal card's auto-continue section has a **Usage guard** switch, on by default, and the chain line says whether it is on. Off sends `guard: false` and the chain behaves as before this record.
2. **Run-out forecast.** Each limit event adds a sample per window (`usage.limitHist`, up to 48, always keeping the window's first sample; a new reset time or a lower value starts over; a sample older than the last one is dropped; while the value stays the same only the last sample's time moves, so the start of a flat stretch is kept). The rate for a 5-hour window is the change over the last hour (at least 10 minutes apart). For a weekly window it is the average since the first sample of that window, shown only after 6 hours: a busy hour's slope stretched over days would say "runs out" too easily. The usage dock and the session's usage tab show one line per AI: the window that runs out first before its reset, or the one expected to be fullest. Too few samples, an old last sample or an unknown reset time shows nothing.
3. **Context meter.** The Claude adapter reports the input of each main-agent API call (new input + cache read + cache write) from the stream's assistant messages, and the main model's context window when the result's `modelUsage` carries it. The result's `usage` is not used: it adds up many calls. The agent card shows "Context n%" for the last finished answer that stays in that agent's conversation (not one-off runs, criteria checks, goal-card drafts or a card's own conversation). If that answer has no context value, for example because another AI answered for it, nothing is shown. The window comes from the CLI when it reports one, otherwise from a table of models whose window is published; any other model shows nothing.
4. **Summarize and continue.** Over 80% a button asks the same agent for a handoff note (0008, the same request text and route, `restart: true`). When the note is written, the app forgets that agent's CLI conversation; its next turn starts a new conversation and receives its own note (normal notes are still not given to their writer). An agent with no ongoing conversation gets a 400 that says so (for example while its first run hasn't saved a conversation yet).

## What this does not cover

- The guard runs at goal boundaries, not before every step; the 0026 cap still asks inside a goal.
- AIs for which the app has no limit record (for example Gemini, ACP agents and API profiles) are always "unknown". Auto-routing members and failover targets are not checked.
- Context % is shown for Claude only. Codex reports a whole-thread total, Gemini and ACP per-run totals, so their context size is unknown. The model table follows the public model list, which may differ from what a CLI plan really allows; a CLI-reported window wins.
- The forecast is a straight line from the app's own samples; usage made outside the app between samples is only seen as a jump.
- The goal card shows the daily-share rule, not each AI's computed share; the computed number appears in the chain report when it stops a chain.
- Tests: `test/chain-usage-guard.test.js`.

## Consequences

A chain no longer starts a goal it is likely to cut off at a limit, and the reason is visible. To undo: turn the guard off on the goal card; removing `#usageGuard`'s call in `#chainAfter` restores 0045 exactly. The forecast and the meter are display only.
