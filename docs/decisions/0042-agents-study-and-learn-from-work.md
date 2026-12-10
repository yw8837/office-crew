# 0042: Agents study ahead when the user presses Study, and learn drafts from corrections and failed reviews

- Status: Accepted
- Date: 2026-12-09
- Related: [0013](0013-agents-keep-role-notes.md) (role notes; this fills its "not covered yet" about study and learning), [0007](0007-local-only-user-messages.md) (what only a local model saw stays away from cloud AIs), [0017](0017-goal-mode-research-and-meeting-first.md) (read-only research turns with web search), [0032](0032-goal-mode-criteria-check-and-cross-review.md) (criteria check and returns), [0035](0035-rooms-for-outside-agents.md) (the one-off run that Study reuses), `server/learn.js` (`studyPrompt`, `parseStudy`, `isCorrection`, `correctionTarget`, `reviewNote`, `Learning`), `server/notes.js` (`addDrafts`, `count`, `setStudy`), `server/orchestrator.js` (`roomRun` kind `study`, `#runAgentBody`, `#learnReview`, `#learnCorrection`), `server/index.js` (`POST /api/agents/:id/notes/study`), `public/js/views/rolenotes.js`, `test/learning.test.js`

## Context

Role notes (0013) gave agents a place for what they learn, but nothing in the app wrote to it: agent and web items could only come through the API, and `helped`/`harmed` never moved. The research behind 0013 found that guidance an AI wrote for itself without review made results worse, while short sourced items used only after a person accepted them helped. So whatever the app learns has to arrive as drafts, carry where it came from, and count only after the user accepts it.

## Options

1. Let agents add confirmed items themselves, with a notice. Fastest, but that is the unreviewed self-written guidance the research warns about. The user chose "only what I accept" when role notes were designed.
2. Ask an AI after each task what it learned. Costs a call every time and produces exactly the self-reflection that tends to be wrong.
3. Two paths that make drafts only: a Study button that spends one call the user asked for, and learning from real signals in text the app already has (a user correcting an answer, a failed goal review), with no extra AI call. Count helped/harmed from review results.

## Decision

Option 3. Every item these paths make is a draft (0013's table) and goes into the next task only after the user accepts it ("accept, then use" is the only mode; there is no auto-accept switch).

### Study (prepare ahead)

- The Role notes part has a "Study" button. Next to it the screen says that each press calls this agent's AI once, read-only with web search, and that results arrive as drafts.
- `POST /api/agents/:id/notes/study` starts one run and returns at once (`{ started, sessionId, calls: 1 }`); 404 for an unknown agent, 409 while that agent is already studying or its study session is busy. When it ends, a `notes` event tells the screen. Whether it is running is kept in memory only (`studying` in the `GET` response and in the event).
- The run reuses the room's one-off run (`roomRun`, kind `study`) in a session of its own per agent (`📒 Study: name`, working folder the empty session folder). Like a research turn (0017), the run is read-only for that run only and has web search on (the "web search in research turns" setting turns it off). Like a team draft or room run, it gets no role notes, skills, connectors, browser or uploads folder, and it runs only on an AI the app can hold to read-only or that has no tools (`safeWriter`); otherwise it ends with a reason. The subscription cap check (0026) applies as for room runs. The session shows a short request line instead of the prompt; the request and the answer stay out of the conversation passed to agents and out of project memory (`roomRun` and `prep` marks). Usage counts it as research.
- The prompt gives the role and the role's tasks, asks for 3 to 8 items, one thing each in one sentence of at most 400 characters, with the address of the page each is based on, and says to leave out facts that fit one task only and claims that some tool doesn't work. It must end with one `oc-notes` block carrying a one-time key; only the last block with the right key is read. A broken or missing block is not asked for again (the press stays one call); the result line says so.
- Each item becomes a `web` item: the address goes in `ref` when it is an `http(s)` address of up to 300 characters; otherwise `ref` is empty and the item gets `unsourced: true`, shown as a "No source" chip. Unknown kinds become `method`; text over 400 characters is dropped; items after the eighth are dropped.
- Items go through `addDrafts`: each gets 0013's injection, invisible-character and control-character checks (refused ones are skipped and counted), and an item whose text already exists in the notes, in any status, is not added again.
- The notes file gains `study: { sessionId, last: { at, ok, added, unsourced, skipped, dup, error?, stopped? } }`; the screen shows the last result. It is not logged.

### Learning while working (no extra AI call)

- Correction: when a person sends a plain chat message (not in goal mode, not a handoff, not a schedule or board session) that looks like a correction by a word rule in Korean, English, Chinese and Japanese ("that's wrong", "not X but Y", "don't use", 8 to 400 characters), and the latest answer after the user's previous message is a finished normal answer (the `@mentioned` agent's, if one was named), the message becomes a `pitfall` draft for that agent when the run ends: source `agent`, `ref` `chat:<session>/<message>`, `origin: "correction"`. The same message never makes a second draft.
- Failed review: when a goal's criteria check gives a verdict with failed criteria, each failed criterion's evidence becomes a `pitfall` draft (`Goal review failed the criterion "…": evidence`, up to 400 characters), source `agent`, `ref` `goal:<goal id>/<criterion id>`, `origin: "review"`, once per goal and criterion. It goes to the agents of the step the return goes to, by the same rule as the return (the set return step, or the last work step and the deferred card steps after it); for a meeting step only the chair, and never an outside room agent. Leftover work outside the criteria (`extras`) is not turned into drafts.
- Local models (0007): a draft is `localOnly` when it came from text only local models saw: a study answered by a local model; a correction whose message only local models received, whose corrected answer was a local model's, or whose agent is a local model; a review where the blamed agents, the reviewers or a review answer of that round are local models.
- Counting: the app records which confirmed items each work turn of a goal run received (not one-off runs). When a criteria check gives a verdict, if every criterion passed, each item used since the previous verdict gets `helped + 1`; if any failed, the items the blamed agents received get `harmed + 1`. A round with no verdict or only "couldn't check" counts nothing. The record then starts over, so after a return only the returned step's items count in the next round. Counting is not logged and does not change `notesKey`, so it never resends notes to a continued conversation. An item whose `harmed` is above `helped` shows a "Needs another look" chip; nothing is archived or deleted by itself.
- The item list labels these drafts "Correction in chat" and "Failed goal review".

This adds `study` to the notes file and `origin` and `unsourced` to items. Older versions ignore them.

## Consequences

- Study costs one call per press and is never started by the app. Learning while working costs no calls; it reads the user's message and the review verdict that already exist.
- The correction rule is words only. It misses corrections phrased otherwise and catches some messages that are not corrections ("not only… but also"); those become drafts the user can discard.
- A review draft can be specific to that task; the user decides. When several agents share the blamed step (a wave of task cards), each of them gets the same drafts.
- `helped`/`harmed` count whole review rounds, not which item caused what; they are a hint for the ranking (0013's `pickForPrompt` already uses `helped − harmed` when items don't fit) and for the chip.
- Not covered: re-reviewing items that went stale, and cleaning up or merging overlapping items (later steps). Study takes only the agent's role and tasks, not its existing notes (duplicates by exact text are skipped). Whether the drafts make results better has not been measured. Only fake CLIs and a fake local model server were used; nothing was run with a real CLI.
- To undo: remove the Study route and the two calls in the orchestrator (`#learnReview`, `#learnCorrection`); existing drafts stay in the files and are handled as any agent or web item.
