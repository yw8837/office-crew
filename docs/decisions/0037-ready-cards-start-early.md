# 0037: A task card whose waits are done starts before its step's turn

- Status: Accepted
- Date: 2026-12-07
- Related: [0018](0018-goal-mode-task-cards.md) (this record supplements its ordering part: the steps, their names and the order the code decides stay; only when a later step's card may start changes), [0016](0016-goal-mode-continue-a-cut-goal.md) (its revision of the same day: what continuing does with a card started early), [0019](0019-goal-mode-call-estimate-and-limit-wait.md) and [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) (the call cap and the subscription cap, checked before an early start), [0025](0025-goal-report-and-evidence.md) and [0030](0030-goal-run-records-retry-and-flow-map.md) (the changed-files check and the temporary-outage retry, which use the git state taken when the card started), [0027](0027-ask-before-raising-a-stuck-card.md), [0031](0031-two-options-and-asking-the-lead.md), `server/mission.js` (`cardClean`, `aheadCards`, `outsideCard`, `AHEAD_MAX`), `server/orchestrator.js` (`#together`, `#aheadPump`, `#aheadOnce`, `#aheadStart`, `#aheadTake`, `#aheadSettle`, `#missionWork`, `#runStage`, `#cardResult`, `#proofCheck`, `#syncCards`, `resumeMission`), `public/js/stage-model.js`, `public/js/views/stage.js`, `test/mission-ahead.test.js`, `test/fake-cli/fake-claude.js`

## Context

The code orders task cards into steps ([0018](0018-goal-mode-task-cards.md), `planWaves`), and a step starts only when every card of the step before it has finished. A card whose waits finished early still waits for the slowest card of the earlier step: with k1 (research, quick), k2 (build, slow) and k3 waiting for k1 only, k3 waits for k2 although nothing it needs comes from k2. The maintainer asked to start such cards early without changing what the user sees as the plan.

## Options

1. Replace the steps with one scheduler that starts every card as soon as its waits are done. Not chosen: the stage list, its names, the cut point (`mission.at`), the flow stage, the estimate and every question are built on steps; all of them and the saved data would change.
2. Keep the steps and let the code start a later step's card early when it is ready; judging its result and any question about it stay at its own step's turn. Chosen.
3. Let the lead say which cards may start early. Not chosen: [0018](0018-goal-mode-task-cards.md) keeps the order in code.

## Decision

Option 2.

- **When the code looks**: while a card step runs forward (not a return) and at least one of its cards is still running, each time a card of the goal finishes the code picks cards of later steps (`aheadCards`, in card order). Nothing is picked while a question is open (`run.hold`), a pause or stop is requested, or the closing-lines re-ask is open.
- **Which cards**: waiting; not limited by the retry cap, not raised to another agent ([0027](0027-ask-before-raising-a-stuck-card.md)), not a build or write card without files (those run alone), not the lead's card, not owned outside the room (`outside`, or an owner id starting with `room:`); started fewer times than its cap; already started early (`ahead`) is not picked again. Every card it waits for is done or finished cleanly (`cardClean`: no error, stop, skip or retry-cap result, some text, no blocked block, every closing item). The owner holds no CLI, owns no other card picked now, and has no unfinished card in the steps between; no unfinished alone-running card is in between; its files don't overlap a running card, a card picked now or an unfinished card in between.
- **How many**: at most 4 cards run at once (`AHEAD_MAX`, the step's own running cards count). Calls ([0019](0019-goal-mode-call-estimate-and-limit-wait.md)): for each card in turn, used calls plus one per running card (a possible closing-lines re-ask) plus this card's call must fit the cap. The hourly start rate must have room, and the owner's AI must not be over the subscription cap or full ([0026](0026-usage-breakdown-limit-cap-and-lean-profile.md)); when a cap would ask, the card waits for its own step, where the question comes as before.
- **Starting**: the card counts a start and an hourly start at once (its step doesn't count it again), turns `running`, and gets `ahead: { msgId, at }` on the card (nothing else is added); `msgId` is its answer message, set as soon as the message exists. The answer belongs to the card's own step (its `stageIndex` and label), so the chat and the reviewer's material name that step. Extra instructions not yet given go into its prompt and are marked given then. A log line says the card started before its step's turn.
- **Its step's turn**: the step takes the early result with its other cards (a card still running is waited for, not run again), and then judges it, asks for missing closing lines and handles a blocked, error or limit result there, as for any card. Before that, a card that waits for it gets its clean result as the waited card's result (`#cardResult`), while its status stays `running`.
- **Checks that need a before-state**: the changed-files check ([0025](0025-goal-report-and-evidence.md)) and the temporary-outage retry ([0030](0030-goal-run-records-retry-and-flow-map.md)) of an early card use the git state taken just before it started; once any card started early, another card's files count as "someone else's" across the whole goal, not just its step.
- **The run ends**: cards still running early are stopped when the work run ends (stop or an error that ends it).
- **Flow stage**: a later step with a card started early shows as working, with a "Started early" tag, the owner shown as holding work and the card's line marked "started early"; the folded strip adds "N started early".

## Consequences

The same cards run as before, so calls and starts don't change; a later card's wait can end sooner. More CLIs can run at once than one step's cards: early starts stop at 4 running cards in all. The cut point still names one step; a card started early is recorded on the card.

Not covered: a card started early can still ask the user or the lead from inside its answer, as any card turn can ([0009](0009-agents-ask-with-a-marked-block.md), [0031](0031-two-options-and-asking-the-lead.md)), so such a question can appear while the earlier step runs. A blocked or failed early card is asked about only at its step's turn, which can be later than it could be. Nothing starts early during a return, for the lead's cards, for alone-running cards or for cards owned outside the room. How real CLIs behave with it isn't measured: the tests use fake CLIs only.

Screens checked in a real browser with the fake Claude CLI (a separate port and data folder): during step 1 of a three-card chain, step 2's station shows as working with the "Started early" tag, its tooltip and the card line, the folded strip reads "2/4 … · 1 started early" (Korean and English), and there are no console errors. Not checked on screen: Simplified Chinese and Japanese (covered by the translation test only), and continuing after a cut (covered by `test/mission-ahead.test.js`).

To undo: make `aheadCards` return no cards (or set `AHEAD_MAX` to 0). The saved `ahead` field is read by no code before this record (checked by searching the code at the commit before it); an older version continuing such a goal turns the card back to waiting and runs it again at its step.
