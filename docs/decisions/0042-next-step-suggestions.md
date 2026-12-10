# 0042: A finished goal suggests next steps from its own report, and picking one only fills a goal card

- Status: Accepted
- Date: 2026-12-09
- Related: [0014](0014-goal-mode-confirmed-goal-card.md) (goal cards are confirmed by the user), [0025](0025-goal-report-and-evidence.md) (the goal report), [0036](0036-card-reports-and-owner-reasons.md) (each card's "left" note), [0007](0007-local-only-user-messages.md) (what a model on this PC saw stays on this PC), `server/mission.js` (`nextSteps`, `nextDraft`), `server/orchestrator.js` (`#missionEnd`, `#nextCard`, `#goalCardMsg`, `nextStep`), `server/index.js` (`POST /api/sessions/:id/mission/next`), `public/js/views/mission.js` (`NextCard`, `GoalCard`), `test/next-step.test.js`

## Context

Users want a team that, when a goal ends, says what to do next instead of stopping silently. Everything needed is already in the goal when it ends: criteria the check didn't pass, cards that were blocked or left a hole, what the last check saw left over or saw break among the things that must not change, and each finished card's "left" note. The goal report (0025) already shows these, spread over several tables.

## Options

- Ask the lead for next steps after the goal ends. One more AI call on every goal, and the answer is new agent text to trust.
- Start the next goal on its own. Breaks 0014: nothing runs before the user confirms a goal card.
- Pick next steps in code from what the goal already recorded, and let the user turn one into a goal card draft. No AI call; the user still confirms.

## Decision

1. **When a goal ends** (passed, accepted, stopped or cut short by the call limit), right after the goal report is written, the code gathers next steps from the goal (`nextSteps`), in this order and at most 6: criteria not passed (failed, not checkable, or never checked), cards blocked or with a hole (with the card's reason), what the last check said broke among the things that must not change, what the last check saw left over, and finished cards' "left" notes that aren't "none". The same text is not listed twice. No AI is called.
2. **If there is at least one, a "Next steps" card** (a message with role `proposal`, kind `next`, no text) is placed right after the report. Each item shows where it came from, its text, and whether the user confirmed it (a criterion) or an agent wrote it (everything else). Text that looks like an instruction is marked, not removed; the check runs on the original text, so invisible or control characters that cleaning removes still mark the item. A goal only models on this PC saw marks its card `local`.
3. **If there are none, no card.** The goal's progress log gets one line saying so. When there are some, the log gets one line with the count. Either line goes just before the goal's end line, so the end line stays the last line of the log.
4. **"Make this a new goal"** on an item fills a goal card from it in code (`nextDraft`): the goal is a short heading plus the item's text; a criterion item keeps its text and check method as the one criterion; a blocked card keeps its "done when" as the criterion; other items have no criterion and the card asks the user to write one; the things that must not change carry over. The server adds one user message with a fixed sentence written by the code, not the suggestion text (`nextOf`; shown as picked from a suggestion, without Edit or Send again, left out of the input history, of the conversation passed to agents and of project memory), and the goal card after it, and the new goal waits for confirmation. The work's `[User request]` is that fixed sentence; the goal and criteria reach the team only as the confirmed goal card, so a goal the user edited carries none of the original suggestion text. The progress log's "picked" line names the kind and id, not the text. **Nothing starts until the user confirms that card**, the same confirm as any goal card, which refuses a card with no criteria.
5. It is refused when: the card was already used or closed; another goal came after the one that made the suggestions; a goal is still live; a run is going; goal mode is off; the session can't run a goal; or the card is `local` and the session's team isn't made only of models on this PC (0007).
6. **"Close"** marks the card closed. The goal and its log don't change.

The data format grows: a `proposal` message of kind `next` (`missionId`, `reportMsgId`, `end`, `items`, `status` open, closed or used, `used`), a user message's `nextOf`, a goal card's `from: 'next'` and `nextOf`, and a log line of kind `next`. Older data has none of these and reads as before.

## Consequences

- A next goal is two clicks away, with no AI cost and no new agent text beyond what the report already showed.
- The suggested text is agent text from the finished goal (except criteria, which the user confirmed). The one the user picks becomes the next goal card's draft as is; it reaches the team only after the user confirms that card (twice chosen: pick, then confirm), and the goal card says it may come from agent text and shows the instruction-like mark. The user decided on 2026-12-10 that this is enough and no further blocking is added.
- Not covered: the run export and the flow map don't show the suggestions card; there is no ranking beyond the fixed order; items without a criterion need the user to write one before starting.
- To undo: stop calling `nextSteps` in `#missionEnd`; old cards then stay in sessions as closed history, and the route can be removed.
