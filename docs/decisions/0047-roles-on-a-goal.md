# 0047: The plan sees who can take what, the owner of a task card can be another team member, and a goal can wait for you before its first card

- Status: Accepted
- Date: 2026-12-11
- Related: [0007](0007-local-only-user-messages.md) (goals that use only models on this PC), [0014](0014-goal-mode-confirmed-goal-card.md) (goal mode), [0018](0018-goal-mode-task-cards.md) (plan and task cards), [0027](0027-ask-before-raising-a-stuck-card.md) (handing a card up), [0036](0036-card-reports-and-owner-reasons.md) (why a card went to its owner), [0037](0037-ready-cards-start-early.md) (starting ready cards early), [0038](0038-goal-cards-for-outside-agents.md) (handing a card to an outside agent), [0043](0043-role-templates-and-permissions.md) (role templates), [0046](0046-team-layers-and-goal-team-proposal.md) (layer table), `server/mission.js` (`rosterPrompt`, `sameAiMakers`, `planWaves`, `resumePoint`), `server/orchestrator.js` (`#rosterFacts`, `#awayWhy`, `cardOwner`, `#planReview`), `public/js/views/mission.js` (`RolesTable`, `OwnerPicker`), `test/roles-rnr.test.js`

## Context

In one project several agents work together like a small company. The lead's plan splits a goal into task cards and names an owner for each. The plan prompt's roster said only each member's name, role and AI, so the lead could hand a card to someone who was signed out or resting after a usage limit. After the plan, the user could hand a card only to an outside participant of a room (0038), not to another team member, and the first wave started at once, so there was no calm moment to look at who does what.

## Options

1. A separate "assign roles" call after the plan. One more AI call per goal, for what the plan already decides.
2. A fixed table of roles and head counts. Simple, but the number of people and layers differs per project (0046).
3. Give the plan the facts the app already has, show the result as one table, and let the user change owners, with an optional stop before the first card. No extra AI call. Chosen.

## Decision

1. **Roster facts.** In the plan prompt each member's line also says, only when the app knows it: the layer from the layer table (0046), or the model's grade as a guess when there is no table; the card kinds the role template takes (0043); that the member is not signed in, or is resting and until when; otherwise the highest subscription limit percentage seen. Nothing is written for a value the app doesn't know, and an auto-routing member gets no AI state because its AI is picked per run. The facts go into the plan prompt, which is written fresh each time, not into system instructions. They are capped at 120 characters per member. Layer names are text the user wrote, so once any fact is present the roster sits between random markers and is labeled as material, not instructions. Without facts the roster is as before.
2. **Roles table.** A goal's progress tab lists every card in one table: card, owner, layer and AI, why (the lead's reason, or "Changed by you"), and files. A value the app doesn't have is left empty.
3. **Changing the owner to a team member.** `POST /api/sessions/:id/mission/card-owner` also takes a team member's id in `to`. The times it works are those of 0038: only a waiting card whose wave hasn't started. It is refused when the person can't take cards (not on the team, or a reviewer), already owns the card or another card in the same wave, is signed out or resting, is read-only on an AI the app can't hold to read-only, or, in a goal that uses only models on this PC, is a cloud or auto-routing member. The waves stay as planned (`planOwner` keeps the planned owner, and `planWaves` uses it). After a change the role check runs again, the remaining-call estimate is counted again, the user's action is logged, and the lead's reason is removed (it comes back if the owner goes back). When a check card goes to the same company's AI as a card it checks, the app says so and doesn't block it.
4. **Start after seeing the plan.** A checkbox on the goal card, off by default. When on, the goal stops after the plan and before the first card, shows the roles table with owner changes, and starts on **Start as is**. No AI is called. It is kept across an app restart: continuing asks the same question again without a call, and once started it isn't asked again.
5. **Asked once, at the first start.** A goal that auto-continue ([0045](0045-auto-continue-goals.md)) starts from an earlier goal doesn't ask: this setting isn't carried over to it.
6. **Races.** A change and the start of a card can't both win: the check and the change happen in one step with no wait between them, and a card counts as started before its CLI does. A ready card picked to start early (0037) whose owner changed while the app was checking is checked again for the new owner's limit before it starts.

## Consequences

- The lead has what it needs to avoid members who can't work now, at about 100 more characters of fixed text once per goal plus the facts (`planRoster` in `test/prompt-baseline.json`).
- The goal data grows by `planReview`, `planOk` and each card's `planOwner`. All are optional and absent on older goals.
- Not covered: the roster facts are advice, and a plan that still names a resting member isn't corrected; a read-only member on an ACP agent without a read-only mode is found only when it runs; the AI state of an auto-routing member isn't known before it runs; cards can't be moved to another wave, split or added here; without the checkbox the first wave still starts right after the plan; stopping the goal at the question ends the goal, as Stop does anywhere else; with parallel changes to the team, the table shows the team as it is now.
- To undo: remove the checkbox and the question, and refuse a string in `to`. Goals already waiting at the question can be stopped.
