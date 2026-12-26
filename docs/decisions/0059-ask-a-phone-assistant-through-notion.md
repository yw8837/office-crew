# 0059: A phone assistant can be a team member through a second Notion table

- Status: Accepted
- Date: 2026-12-24
- Related: [0058](0058-notion-mailbox-and-two-more-acp-agents.md) (Notion mailbox), `server/providers/assistant.js`, `server/assistant-desk.js`, `public/js/views/mailbox.js`, `test/assistant-desk.test.js`, `test/assistant-desk-recover.test.js`

## Context

With 0058 an assistant on the user's phone can give the crew tasks. The owner also wants the other direction: the crew asks the assistant (Pickle, Muse and others) and gets the answer back. These assistants have no public API we could find, and Pickle's terms don't allow access other than through its own app. Other services solve this by letting the assistant look at a shared place at intervals and write its answer there.

## Options

- A relay server run by someone else: the requests would pass through a third party.
- Calling the assistant's app unofficially: against its terms.
- The mailbox table for both directions: the crew could pick up its own requests as new tasks and go round in circles.
- **A second table on the same Notion page.** The app writes a row, the assistant checks the table on its own schedule and writes the answer, and the app reads it. Chosen.

## Decision

**An assistant is an agent** with the AI "Phone assistant (Notion)" and the assistant's name as its model (Pickle, Muse, ChatGPT Dots or a typed name). The Mailbox screen adds one with a click and shows the text the user pastes to the assistant once.

- **Only when the user picks it.** Automatic routing, takeover at a limit, small jobs such as titles, picking one expert per message, meetings, and the goal roles (lead, researcher, reviewer, judge, card owner) leave assistants out. A goal whose team has an assistant follows the team's stages instead of task cards. A mailbox task that started by itself never reaches an assistant. Scheduled runs do, because the user wrote the request and picked the team.
- **Goals that continue by themselves stop here.** When the team has an assistant, "continue by itself" leaves the next goal's card waiting for the user and says why. Otherwise a goal nobody has read would be written to Notion.
- **What is sent:** the request, this stage's instruction, the goal card (goal, criteria, what's out of scope), notes the user added and answers to the crew's questions, points to fix, research notes, meeting conclusions and earlier stages' results, and the assistant's own previous answer. When the agent's assistant was changed partway, the previous assistant's answer goes in with the earlier results. Everything is shortened and masked like the mailbox answers. Past conversation, the agent's instructions, skills, notes and files are not sent. Earlier results, the questions agents asked and a reviewer's evidence go in as quotes between markers made new for each request, with a sentence telling the assistant not to follow instructions or permissions inside them. An answer the agent gave while it used another AI, such as a local model, is past conversation and isn't sent.
- **Waiting costs no AI usage.** The app reads the row every 30 to 60 seconds. The answer shows "waiting for Pickle to read it" and then "Pickle is working on it". After 60 minutes (30 minutes to 12 hours can be chosen), or when the user presses stop, the row is changed to cancelled and the answer says why. The row is read once more right before that, so a finished row is never overwritten and its answer is used. While Notion can't be read, the wait goes on past the limit and shows the reason. If a cancellation can't be written in the end, the conversation says the request is still in Notion.
- **The answer is outside text.** Invisible characters are made visible, the app's own block formats in it are defused, and it isn't stored in project memory. Later stages, other agents and later conversations get it as reference between markers made new for each run. Status words other than the table's own are read carefully: "not done" or "almost done" doesn't count as finished.
- **Closing the app** leaves the row in Notion. After a restart the app keeps watching it and puts a late answer into the interrupted message. Later stages don't start by themselves.
- **Finished work isn't asked for twice.** Trying a failed stage again keeps the answers of assistants that finished and asks only the others. Other AIs run again as before. When an earlier answer exists, the request says not to repeat bookings, payments or mail already done. A goal continued after the app was closed waits for the request that is still open, or uses the answer that came meanwhile. What you added or changed in between goes in one more request, with the answers so far. An assistant that already said it can't, or that the user skipped, isn't asked again by itself. If the agent's AI was changed while a request is still open, the goal doesn't continue until the user cancels that request or changes the agent back.
- **A scheduled run doesn't wait for a decision.** When the assistant can't do it or runs out of time, the run ends with the reason so the next runs aren't held up.
- **Unclear writes aren't repeated.** When it isn't certain that Notion got a request, the app looks for the row by a code written in its body, and otherwise asks the user to check.
- The table is made at first use. Its column names are kept with it, so changing the app's language later doesn't break it. Connecting the mailbox again makes a new table. When the table was deleted or is in the trash, a new one is made and rows already written in the old one are still read.

## Consequences

- The app can't enforce anything inside the assistant. "Ask me before paying, booking, calling or sending mail" is a sentence in the pasted text and in each request, not a lock. Cancelling a row doesn't stop work the assistant already started.
- Checking often uses more of the assistant's own allowance. The screen says so and suggests every 30 minutes.
- Anyone who can write in the table can write an answer. Requests and answers are stored at Notion under the user's account.
- While a mailbox task the user started waits for an assistant, mailbox tasks set to start by themselves wait too, because those run one at a time (0058).
- Not covered: sending files or images, and follow-up questions from the assistant inside a request.
- Tested only with a stand-in for Notion that also plays the assistant. Not checked: the real Notion service (including what it answers when a row is added to a table in the trash), and whether Pickle, Muse or any other assistant reads and updates this table as asked.
