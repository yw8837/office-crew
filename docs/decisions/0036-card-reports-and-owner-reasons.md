# 0036: A task card ends with what is left open, and the plan names each owner's AI and why the owner got the card

- Status: Accepted
- Date: 2026-12-06
- Related: [0018](0018-goal-mode-task-cards.md) (this record changes its closing lines, its plan block and its plan prompt's roster; 0018 is otherwise unchanged; before this record the change was a fourth revision section of 0018, moved here under the rule in `README.md`), [0025](0025-goal-report-and-evidence.md) (its revision of the same day lists each card's "Left open" item in the goal report and gives the closing items to the lead's summary), `server/mission.js` (`newMission`, `cleanPlan`, `planBlock`, `planPrompt`, `hasTail`, `tailLeft`, `cardTail`, `tailClaims`, `tailRule`, `leadReply`), `server/orchestrator.js` (`#planStage`, `#cardsAfter`), `server/report.js` (`exportRun`), `server/providers/mock.js`, `public/js/report-lines.js` (`ownerLine`), `public/js/views/mission.js` (`PlanCard`), `test/goal-closing.test.js`, `test/mission-cards.test.js`, `test/fake-cli/fake-claude.js`

## Context

A task card's owner ended with two closing items, "Changed files" and "For the next card" ([0018](0018-goal-mode-task-cards.md)). What an owner didn't finish or couldn't check reached the user only when the owner happened to write it in its answer, and the user had to open each card's answer to find it. The plan's roster gave each member's name and role only, so the lead didn't see which AI a member runs on, and the plan card showed who got a card but not why. The maintainer asked for both on 2026-12-06.

## Options

1. A third closing item, "Left open", with the rule the other two already have (asked once more when missing, a gap after that). Chosen.
2. "Left open" as an optional line that is never asked for again. Not chosen: option 1 keeps one rule for all closing items instead of two.
3. A fourth item for what was found on the way. Not taken: the maintainer asked for "Left open" only.
4. In the roster, the company behind each AI (Anthropic, OpenAI, …) instead of the app's name for the AI. Not chosen: the app's name ("Claude", "Gemini CLI", …) is what the user sees in the app's screens.
5. Let the AI name or the reason take part in owner matching. Not chosen: `matchOwners` stays names only.

## Decision

A card's closing lines get a third item, "Left open" (what wasn't finished or checked; "none" when nothing), after "Changed files" and "For the next card" (`tailRule`, `hasTail`, `tailLeft`). A missing item follows the rule of the other two: the owner is asked once to write the closing lines again, and if they are still incomplete the card is a gap. A finished card keeps the item as `left` (one line, 200 characters, as the agent wrote it); the goal report lists it per card ([0025](0025-goal-report-and-evidence.md)'s revision of the same day). New goals carry `tail3: true`; a goal saved without it (by an older version) and continued after a cut still takes two items as closing lines, so answers finished before the cut aren't asked again and their cards have no `left`. The "Changed files" list ends at "Left open" as well as at "For the next card" (`tailClaims`). A card that ends skipped, blocked or as a gap keeps no closing lines and no `left` (an earlier round's are removed in `#cardsAfter`), and the lead's summary and the export take closing lines from finished cards only.

The plan prompt's roster names each person's AI as the app lists it ("Claude", "Gemini CLI", …; "Auto routing" for a routed agent; with the model name for OpenAI-compatible, ACP and local models), and the plan block takes an optional `why` per card (one line, 100 characters, empty allowed). The plan card shows "Owner: name · reason" ("Owner: name" without one), and the run export has `why` per card. A card whose owner the code had to replace, and the single card used when no plan could be read, get no reason, since the lead's reason was about someone else. `matchOwners` is unchanged (names only).

## Consequences

Fixed prompt text grew: `tailRule` 98 to 128 characters in Korean and 198 to 267 in English (in every card prompt), `planBlock` 295 to 316 and 375 to 405, `planPrompt` 1,035 to 1,098 and 1,876 to 1,992 (once per goal), `leadReply` 520 to 522 in English (`test/prompt-baseline.json`). A card whose answer ends with only the old two items costs one more call (the re-ask) and is a gap if the third is still missing.

Not covered: whether real CLIs write the third item and the reason reliably (fake CLI only); the reason is the lead's text and is shown as written, not checked.

To undo: drop the third head from `tailRule` and `hasTail` (or create goals without `tail3`, which makes every goal take two items) and drop `why` from `planBlock` and the roster's AI from `planPrompt`. The saved `tail3`, `why` and `left` fields are read by no code before this record (checked by searching the code at the commit before it), so older versions skip them.
