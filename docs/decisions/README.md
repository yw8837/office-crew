# Decisions

Short records of decisions that shape Office Crew and why they were made. Add one when a change touches a shared boundary (license, runtime dependencies, supported CLIs, data format, security model). Copy `0000-template.md`, take the next number and add a line below.

Keep a record under about 100 lines. When a decision changes, add a dated "Revision" section at the top of its record; after three revisions, write a new record that replaces it and mark the old one "Replaced by NNNN".

| No. | Decision | Status |
|---|---|---|
| [0001](0001-no-runtime-dependencies.md) | No runtime dependencies | Accepted |
| [0002](0002-no-antigravity-cli.md) | Google Antigravity CLI isn't supported | Replaced by 0033 |
| [0003](0003-dual-license.md) | AGPL-3.0 or a commercial license | Accepted |
| [0004](0004-project-memory-on-disk.md) | Project memory is verbatim text on disk with a rebuildable keyword index | Accepted (revised by 0030; revised 2026-12-08) |
| [0005](0005-meeting-stage.md) | A team stage can be a meeting with fixed rounds and a chair | Accepted (its flow from round 2 is replaced by 0010; revised by 0023) |
| [0006](0006-hire-proposal-in-chat.md) | A hire request in the chat becomes a proposal the user approves | Accepted |
| [0007](0007-local-only-user-messages.md) | What you type to a local model stays away from cloud AIs | Accepted |
| [0008](0008-handoff-to-another-ai.md) | Another AI that takes over a session gets the earlier conversation three ways | Accepted |
| [0009](0009-agents-ask-with-a-marked-block.md) | An agent asks the user by writing a marked block in its answer | Accepted (revised by 0031) |
| [0010](0010-meetings-take-turns.md) | Meetings take turns, and the chair judges after each round (replaces the flow part of 0005) | Accepted (see also 0031: two options after a goal meeting) |
| [0011](0011-meetings-pause-for-research.md) | A meeting turn can ask a question, and the team's researcher looks it up once | Accepted |
| [0012](0012-claude-usage-counts-the-whole-tree.md) | Claude usage counts sub-agents and is not counted twice in a continued conversation | Accepted (revised 2026-12-11) |
| [0013](0013-agents-keep-role-notes.md) | Agents keep short role notes, and only what the user accepts goes into their work | Accepted (revised by 0023; study and learning drafts added by 0044) |
| [0014](0014-goal-mode-confirmed-goal-card.md) | Goal mode turns a request into a goal card the user confirms, and only the confirmed values become instructions | Accepted (revised 2026-12-09: criteria can change while the goal runs; revised 2026-12-10 with 0045) |
| [0015](0015-goal-mode-fresh-review.md) | Goal mode checks each confirmed criterion with a fresh reviewer, returns the work once, then asks | Replaced by 0032 |
| [0016](0016-goal-mode-continue-a-cut-goal.md) | A goal cut off by closing the app continues from where it stopped, only when the user asks | Accepted (revised 2026-12-07) |
| [0017](0017-goal-mode-research-and-meeting-first.md) | Goal mode researches and holds a meeting before the work, every turn in a new conversation | Accepted (revised by 0026; see also 0031: two options after a goal meeting) |
| [0018](0018-goal-mode-task-cards.md) | Goal mode can split the work into task cards the lead plans and the code orders | Accepted (see 0027, 0030 and 0031 for later changes; its closing lines and plan roster are changed by 0036; see 0037 for cards that start before their step's turn; see 0038) |
| [0019](0019-goal-mode-call-estimate-and-limit-wait.md) | Goal mode shows a rough call estimate before confirming, and waits for a usage-limit reset when no other AI can take over | Accepted (revised by 0026, 0030 and 0031) |
| [0020](0020-flow-stage-default-picture.md) | The split view shows a flow stage above the chat; the village stays in the Large office view | Accepted |
| [0021](0021-no-demo-team.md) | No demo team; the simulated AI stays for tests and is hidden from the screens | Accepted |
| [0022](0022-goal-mode-records-and-block-allow-list.md) | Goal mode keeps one table of the blocks each step takes, records who actually ran and why, and names failures only by facts the code knows | Accepted (revised by 0027, 0030 and 0031) |
| [0023](0023-prompt-assembly-for-cache-and-fresh-meeting-turns.md) | An agent's system instructions stay the same on every call; per-call lines go at the front of the prompt, meeting turns send only what is new, and long sessions hold meetings in new conversations | Accepted (revised 2026-12-11) |
| [0024](0024-team-proposal-from-a-document.md) | A document attached in the chat becomes a team proposal the user approves | Accepted (revised by 0027) |
| [0025](0025-goal-report-and-evidence.md) | A goal ends with a report the code puts together, and agents' claims are checked against facts where the code can check them | Accepted (revised by 0030; revised 2026-12-06) |
| [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) | Usage is shown split and weighted, a goal asks before new work when a subscription window is over a cap, and a lean profile hands on less | Accepted (revised 2026-11-28 and 2026-12-11) |
| [0027](0027-ask-before-raising-a-stuck-card.md) | Goal mode asks before handing a stuck task card to a higher-tier agent; it never raises one by itself | Accepted (revised by 0030) |
| [0028](0028-stalled-meetings-and-asking-the-user.md) | Code notices a stalled meeting and a return that makes no progress, and a meeting can ask the user | Accepted (revised by 0031) |
| [0029](0029-browser-tool-as-a-built-in-connector.md) | The "Use a web browser" switch is a built-in Playwright MCP connector, and the browser tab shows the screenshots from its output folder | Accepted (revised 2026-11-27 and 2026-11-28, point 6 changed by 0034) |
| [0030](0030-goal-run-records-retry-and-flow-map.md) | Goal mode remembers repeated failures, retries a temporary outage once, exports a run as one file and draws a read-only flow map | Accepted (revised 2026-12-06) |
| [0031](0031-two-options-and-asking-the-lead.md) | A goal meeting split between two options lets the user pick from one-page summaries, and a task card can ask the lead, who can ask the user or request a small meeting | Accepted (revised 2026-12-11) |
| [0032](0032-goal-mode-criteria-check-and-cross-review.md) | Goal mode checks each confirmed criterion with a fresh reviewer, can add a second red-team reviewer whose verdict the code merges, returns the work, then asks (replaces 0015) | Accepted |
| [0033](0033-antigravity-cli-over-acp.md) | Google Antigravity CLI is supported as an ACP preset that starts the unmodified `agy acp` | Accepted |
| [0034](0034-browser-modes-real-profile-and-aside.md) | The browser switch can use the installed Chrome or Edge with an app-only profile, the old throwaway browser, or the Aside browser; one CLI call holds the profile at a time | Accepted (point 3's argument list gains `--config` in 0040) |
| [0035](0035-rooms-for-outside-agents.md) | Agents outside the app join a room on this computer through a stdio MCP program and a per-participant join code, post, and report on tasks; app agents answer only when the user presses, read-only | Accepted (revised 2026-12-07 with 0038) |
| [0036](0036-card-reports-and-owner-reasons.md) | A task card ends with what is left open, and the plan names each owner's AI and why the owner got the card (changes 0018's closing lines and plan roster) | Accepted |
| [0037](0037-ready-cards-start-early.md) | A task card whose waits are done starts before its step's turn; its result is judged and asked about at that turn (supplements 0018's ordering) | Accepted |
| [0038](0038-goal-cards-for-outside-agents.md) | A goal's task card can be handed to an outside agent in a room; the app sends a summary only, the report is unverified material, and by default the user presses Continue before app agents run again (adds an owner kind to 0018; revises 0035) | Accepted (revised by 0039) |
| [0039](0039-outside-reports-only-to-a-read-only-reviewer.md) | A goal switch (off by default) keeps outside reports out of later task cards' prompts and gives them only to a criteria check run that is read-only (revises 0038) | Accepted |
| [0040](0040-live-view-of-the-real-browser.md) | In the real browser mode the browser opens a local debugging port for the call, and the browser tab shows its screencast while someone watches (a setting, on by default; never for agents on Auto decide or Allow all; changes 0034 point 3) | Accepted |
| [0041](0041-speed-bench-and-asset-caching.md) | Speed is measured with a synthetic bench (no AI); app files are cached by a version tag and preloaded, the session list redraws only changed rows, the running dot animates on the compositor, and large sessions save less often while streaming | Accepted |
| [0042](0042-next-step-suggestions.md) | A finished goal suggests next steps in code from its own report (no AI call), and picking one only fills a goal card the user still confirms | Accepted |
| [0043](0043-role-templates-and-permissions.md) | One table of role templates fills a new agent's permission and skills and names the goal cards each role takes; existing agents change only when the user applies the template, a raised permission is shown and asked about, and the plan card only warns about cards that don't fit | Accepted |
| [0044](0044-agents-study-and-learn-from-work.md) | A Study button spends one read-only call to bring sourced role-note drafts; corrections in chat and failed goal reviews become drafts with no extra call, and review results count helped/harmed; a finished task card can add drafts of what it taught (extends 0013) | Accepted (revised 2026-12-11) |
| [0045](0045-auto-continue-goals.md) | A goal card switch (off by default) lets the team start the next goal without confirmation, first from what was left unmet (in code), else from one read-only chair candidate, until a goal count or a chain call cap; any doubt stops it with a report (revises 0014) | Accepted |
| [0046](0046-team-layers-and-goal-team-proposal.md) | A layer table in the settings (any number of layers, each with the role kinds it covers and a model and effort per AI) is read first by auto routing, the agent editor and team drafts, with the old name-based guess as the fallback; a goal card waiting for confirmation can ask for a one-call proposal to add or remove team members, applied only when the user ticks and applies it (revises 0024 and 0043) | Accepted |
| [0047](0047-roles-on-a-goal.md) | The plan prompt's roster carries facts the app already has (layer, card kinds, signed out or resting, limit), a task card's owner can be changed to another team member before it starts, and a goal can stop once before its first card to show who does what (off by default); no extra AI call | Accepted |
| [0048](0048-residents-outside-the-village.md) | A per-agent switch (off by default) keeps a resting resident out of the village picture; it walks in through the door when it has work, waits, errors or meets, and leaves a few seconds after it rests again. Houses go only to residents inside; one settings list, no AI call | Accepted |
