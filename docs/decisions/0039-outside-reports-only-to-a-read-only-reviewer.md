# 0039: A goal can keep outside reports out of later cards' prompts and give them only to a read-only criteria check

- Status: Accepted
- Date: 2026-12-07
- Related: [0038](0038-goal-cards-for-outside-agents.md) (outside cards; this record narrows what it listed as not prevented, and revises it), [0017](0017-goal-mode-research-and-meeting-first.md) (read-only goal turns), [0032](0032-goal-mode-criteria-check-and-cross-review.md) (cross-review, whose read-only reviewer run this reuses), [0037](0037-ready-cards-start-early.md) (early starts use the same card prompt), `server/mission.js` (`cardPrompt`, `OUTSIDE_HELD`, `reviewPrompt`), `server/orchestrator.js` (`#cardResult`, `#reviewStage`, `#runAgentBody` `noConnectors`, `outsideGuard`, `cardOwner` `guard`), `server/index.js` (`/api/sessions/:id/mission/outside-guard`), `public/js/views/mission.js` (`OutsideGuard`, `OwnerPicker`), `test/mission-outside.test.js`

## Context

0038 gives an outside agent's report to later cards and to the criteria reviewer as marked, unverified material, and says plainly that those runs keep their normal permissions: text written by an agent the app doesn't start reaches an app run that can change files and run commands, and the markers and "not instructions" labels are guidance, not enforcement. The maintainer asked for a way to narrow that without taking the outside agent's claims away from the reviewer, whose job is to check them.

## Options

1. **Both read-only:** later cards and the reviewer that get a report run read-only. Not chosen: a later card exists to build on the outside card's work, and read-only it can't do its own work.
2. **Report text out of both:** later cards and the reviewer get only "an outside agent reported it finished". Not chosen: the reviewer could no longer see what the outside agent claims to have done.
3. **Mixed:** later cards don't get the report text and keep their permissions; the reviewer gets it in a run that is read-only and has no user connectors. Chosen.

## Decision

Option 3, as a switch per goal, off by default.

1. **Data.** The goal gets `outsideGuard` (true only when the user turned it on; an older build ignores it).
2. **Turning it on and off** follows the rule of `outsideAuto` (0038 item 10). The plan card shows "Only a read-only reviewer reads outside reports" next to the automatic-Continue switch when the goal has an outside card (`POST /api/sessions/:id/mission/outside-guard`, `{ missionId, on }`: 400 unless `on` is a boolean, 409 unless the goal works with task cards and is active, waiting or cut). The "Change owner" form has the same switch and sends it (`guard`) only when the user touched it. The value changes only when it differs, with a line in the progress log saying the user did it. Confirming the goal, the lead's answers and outside text can't set it, and the room-only path can't reach the API. A change applies from the next run that starts; a run already going keeps the prompt it got.
3. **Later cards (on).** Where a card's prompt would carry the report line of an outside card it waits for, it carries that card's id and title inside the usual markers and one code-written line outside them: the outside agent reported it finished, the app hasn't checked it, the report text is held back by this goal's setting, check the work folder. The card runs with its own permissions. Every app card's prompt is built by the same function (`#cardResult` then `cardPrompt`): the card's turn in its step, an early start (0037), a rerun after a return, a retry after an error or a transient failure, the closing-lines request, and the prompt rebuilt for another AI after a usage limit. The value is read each time that prompt is built.
4. **Criteria check (on, and its material has at least one outside report).** That reviewer run is read-only through the path cross-review uses (`once.readOnly`): the stored permission stays, the run uses `plan`, the prompt head says this turn is read-only, and the review prompt says commands can't be run and only what was read counts. That run also gets none of the connectors the user attached to the reviewer agent (`once.noConnectors`, the way the lead's closing summary drops them: only the connector list is emptied, and the work folder, role notes and skills stay). The value is read when each reviewer run starts (the retry for a broken verdict block reads it again). A check whose material has no outside report (no outside card, or none reported because it was skipped, cancelled or blocked) keeps the reviewer's own permission and connectors. Cross-review runs were already read-only; one that is read-only only because of cross-review keeps its connectors.
5. **Not changed.** The room task written for another outside card (`outsideTask`, which carries a one-line "Outside report (unverified)" summary of an earlier outside card) goes to an outside agent, not an app run, so it stays. The Continue panel, the question panels, the outside card's report on the plan card, the goal report and the room screen still show the full report to the user.
6. **Checked against 0038.** The lead's answer (`leadPrompt`), small meetings (`smallOpinionPrompt`, `smallConcludePrompt`) and the lead's closing summary (`sumPrompt`: the goal report's fact table, which says only whether an outside card's report was a done or a failure report, plus the closing items of done cards, which outside cards don't have) have no field for report text. A task card's prompt and the review prompt are the only two places where the app puts it into an app run.

## Consequences

With the switch on, the app puts an outside agent's report text only into a run it starts read-only and without the user's connectors, and later cards work from the work folder instead of from what the outside agent wrote about it.

What this doesn't do, said plainly (SECURITY.md lists the same):

- It is off by default. Off, everything works as in 0038.
- The reviewer can't run commands or tests in that run, so it checks by reading files only, and more criteria may come back "couldn't check".
- Read-only is only as strong as each AI's read-only setting, as for the other read-only goal turns: Claude's and Gemini CLI's `plan` mode, Codex's read-only sandbox, an ACP agent's `plan` or `read-only` mode. An ACP agent that offers neither continues with a notice, as in other read-only goal turns (the Antigravity CLI is refused). Where the app can't set read-only at all (Hermes Agent, which has tools; API profiles and models on this PC, which get no tools from the app) it is only a written instruction. Read-only still lets the AI read files.
- Criteria checks never get the built-in browser, with or without the switch. With it on, the run that reads a report leaves out the connectors the user attached to the reviewer agent in the app, for every AI the app gives connectors to: Claude (no `--mcp-config`), Codex (no `mcp_servers` settings) and ACP agents (an empty `mcpServers`). Gemini CLI, Hermes Agent, API profiles and models on this PC never get the app's connectors. MCP servers set up in a CLI's or ACP agent's own settings, outside the app, still load, as in every other run; the app doesn't control them.
- A later card can still read the files the outside agent wrote in the work folder, including any text in them that looks like instructions.
- Report text sent while the switch was off stays where it went: a card's CLI conversation that continues keeps its earlier prompts, and an app card's answer or closing items that copied report text go on to the cards that wait for it.
- The reviewer reads the report, and its evidence (its own text, which can quote the report) goes into the return prompt of app cards, which run with their own permissions and connectors, and into the lead's closing summary. The app doesn't stop this: report text the reviewer quotes reaches those cards on a return.
- It wasn't checked with a real CLI; the tests use fake CLIs and a fake MCP client, and look at the connectors only in Claude's arguments (for Codex and ACP agents the code was read, not tested).

To undo: remove the switch, the form's `guard` and the route. A goal that has `outsideGuard` then behaves as off.
