# 0061: "Keep working" (∞): one confirmation, then the team goes on, and rests without AI calls when something needs time

- Status: Accepted
- Date: 2026-12-28
- Related: [0045](0045-auto-continue-goals.md) (auto-continue; extended by this record), [0014](0014-goal-mode-confirmed-goal-card.md) (goal cards), [0050](0050-usage-guard-and-context-meter.md) (usage guard), `server/mission.js` (`cleanAuto`, `findPrompt`, `parseFind`), `server/orchestrator.js` (`#findRun`, `#rest`), `public/js/work-clock.js`, `test/persistent.test.js`

## Context

The owner asked for the feature a coding app calls "Persistent": a ∞ button, a counter that shows how long the agent has been working, and an agent that carries on without new prompts. Its documentation describes three things: it is off by default, it keeps going through the stages of a task with the normal permissions, and it can rest between checks, which uses no model tokens. The feature exists only in that vendor's app, not in its command-line tool, so Office Crew can't switch it on there; it needs its own.

Auto-continue (0045) already starts the next goal without a person. What was missing: a switch where people type, a visible clock, and a way to wait. When the lead saw that a result was still to come, the only answers were a new goal or "nothing to do", which ended the chain.

## Options

- Turn auto-continue on by default: more usage for people who didn't ask for it.
- Re-check on a fixed interval until the user stops it: spends calls even when there is nothing to wait for.
- **A ∞ switch per session that fills in auto-continue on the goal card, and a "rest" answer the lead may give when it can say what it is waiting for.** Chosen.

## Decision

1. **The switch.** `session.persistent`, off by default, next to "To the goal". Turning it on turns goal mode on. The next goal card comes with auto-continue on (10 goals, 200 calls, usage guard on), and the user can change the numbers. The first goal still needs the user's confirmation (0014). Turning it off during a chain is the same as "Turn off auto-continue".
2. **Resting.** Only in a chain confirmed with ∞ (`autoChain.persist`), the lead's search for the next goal may answer `{ wait: minutes, why }`. The app then waits 5 to 720 minutes without any AI call and asks again. The reason must be given, is checked for injection patterns like other agent text, and goes back into the next prompt as reference, not as an instruction.
3. **Caps.** At most 24 rests per chain. Every check counts toward the goal's and the chain's call caps, and the usage guard and the subscription cap are looked at again before each check. A lead that has nothing to wait for answers "none", and the chain ends with its report as before.
4. **The user comes first.** A message sent during a rest ends the rest and runs next: as a new goal, or as a normal request when it names an agent (`@name`). The same goes for a message sent once the goal's result is settled: during the wrap-up, while the lead looks again (it runs after that check), or while paused (it runs after "Resume"). The team doesn't start a search for the next goal or a rest while a message is waiting. The finished goal's report is posted before the first rest, not after it. "Check now" ends the rest early; Stop and Pause work as usual. A rest isn't listed under "waiting for you", because nothing is asked.
5. **The clock.** While work is running, the bar above the input shows how long ("Working for 2h 20m 44s"), counted from the start of the run, or of the chain with ∞. It is wall-clock time and includes waiting.

## Consequences

- A check is read-only and has no connectors or browser, so the lead can only see what is in files. It can't check a website or an outside service.
- If the app closes during a rest, the goal shows as interrupted, like any running goal. Its report is already posted, so "Discard" keeps the goal's result (passed or accepted) and ends the chain, and "Resume" runs only the search again, not the wrap-up. If the app closes after the result was settled but before the first rest (during the wrap-up or the first search), "Discard" keeps the result too and posts the report then, without an AI call; "Resume" runs the wrap-up again. A goal outside a ∞ chain is still marked cancelled when it is discarded there. If a message sent after the goal's result was settled was still waiting, "Resume" runs that message next instead of searching. "Discard" doesn't run it: it stays in the chat and has to be sent again. Several goal requests that were waiting together go into one goal draft, the first as the request and the others as extra instructions, so a later one doesn't close the goal card of the one before it. Until one of the two is chosen, new goal requests are refused, as for any interrupted goal. The app doesn't resume by itself.
- With ∞ on, a request can use much more than usual. The caps limit it, and the button says so.
