# 0049: Sessions can be marked done, snoozed or archived, and the waiting list becomes a queue

- Status: Accepted
- Date: 2026-12-13
- Related: [0041](0041-speed-bench-and-asset-caching.md) (the session list redraws only changed rows), [0009](0009-agents-ask-with-a-marked-block.md) (agent questions), `server/store.js` (`cleanTidy`, `wakeTidy`, `Store.setTidy`, the snooze wake timer), `server/index.js` (`PATCH /api/sessions/:id` with `tidy`, the `phoneSkipDone` setting), `server/notify.js` (`waitLine`), `public/js/session-tidy.js`, `public/js/tidy-actions.js`, `public/js/main.js` (sidebar, window title, the Next bar), `public/js/contextmenu.js`, `test/session-tidy.test.js`

## Context

With many sessions the sidebar grows long, and it is hard to find the one that needs an answer now. The list had only pinning. The "Waiting for you" list shows what needs a person, but after answering one item the user had to go back and pick the next. Phone notifications also went out for every normal finish, which buries the ones that need an answer.

## Options

- Delete old sessions. Loses the record, and a deleted session cannot come back.
- Folders or tags. More to manage; does not say when a session should come back.
- Three small states with clear rules for coming back, stored as one small value on the session. Chosen.

## Decision

1. **Stored value.** A session may carry `tidy: { state, at, until? }`, where `state` is `done`, `snoozed` or `archived`, `at` is when it was set, and `until` (snoozed only) is when to wake. No value means a normal session, so all existing data reads as normal with no migration. `PATCH /api/sessions/:id` takes `{ tidy, until }`; `tidy: null` returns the session to normal. A state outside the three, or a snooze without a wake time in the next 30 days, is refused with 400 before anything else in the request changes. Tidying never deletes: the file, the messages and the runs stay, and search still finds the session.
2. **Coming back.** The server clears the value (and saves, which moves the session to the top) when:
   - done: a message not written by the user (an agent answer, a question, a card, a system line) is created after `at`, or the last run has a new waiting state or result after `at`;
   - snoozed: `until` has passed (a timer wakes it, also after a restart), or the last run starts waiting for an answer (question, approval, verdict, roles, call cap, usage wait, two options, decision after an error) or ends with an error after `at`. A normal finish does not wake it;
   - archived: never on its own; only the user takes it out.
3. **The list value.** A tidied session's list value has `attention: null` and `tidy: { state, at, until? }`, so it leaves the "Waiting for you" list, the session feed and the window title count, all from one place.
4. **Sidebar.** Normal sessions are ordered: needs an answer (or an error not yet seen) first, then running, then by last change. Done and snoozed sessions sit in folded sections under the list; archived sessions show only in search, marked "Archived". The more menu on a session row and the right-click menu on a row offer Mark as done, Snooze (in 1 hour, in 3 hours, tomorrow at 9:00, next Monday at 9:00, in this PC's time zone), Archive, and the way back (Back to the list, Wake now, Unarchive). Each change shows a toast with an Undo button for 6 seconds that restores the previous value. By keyboard, the row's more button is reached with Tab and opens with Enter, and its items are buttons. The right-click menu keeps its old rule: Shift+right-click (and Shift+F10, which the browser reports with Shift held) shows the browser's own menu.
5. **Window title.** When any normal session needs an answer, the browser title is "(n need you) Office Crew" in the chosen language; otherwise the app name as before.
6. **Queue.** A session opened from "Waiting for you" is remembered. When it no longer needs an answer (the question was answered, the approval given, or it was a result to look at), a bar offers "Next" to the next waiting item, also with Alt+N. Picking options of an agent question with the number keys 1–9 already existed (0009) and still leaves digits to text fields.
7. **Phone.** A setting "Skip work that finished normally" (off by default, so nothing changes for existing users) stops the notification for a normal finish. Waits, questions and failures are still sent. Agent questions are now sent too (once per question), as the user listed them among what must reach the phone. The body gets a second line saying what it waits for, built only from names and numbers the app already has: the stage name for an approval or an error decision, the agent name and question count, the call count at a cap, the number of blocked or retry-capped task cards. Question text, error text, conversation text and the session title are still never sent, and the address stays masked in responses and out of error messages.

## Consequences

- Old sessions need nothing; a session list file written before this change has no `tidy` field and reads as normal.
- A user message alone does not bring a done session back; the agent's reply does. An archived session stays archived even if the user keeps working in it; the session view does not show a banner for that.
- Snooze wake times are in the PC's local time; "tomorrow" and "next week" are fixed at 9:00.
- The storage report's list of old sessions that the user can clean up counts tidied sessions like any other (only pinned and running ones are left out); archiving does not protect a session from a clean-up the user starts there.
- Not covered: snoozing to a custom date and time, bulk tidy of many sessions, a banner inside an archived session, and moving sessions between devices.
- To undo: remove the `tidy` handling from `PATCH`, `wakeTidy` and the sidebar groups; stored `tidy` values are then ignored, and every session reads as normal again.
