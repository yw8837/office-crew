# 0062: Connect the mailbox by signing in with Notion

- Status: Accepted
- Date: 2026-12-28
- Related: [0058](0058-notion-mailbox-and-two-more-acp-agents.md) (Notion mailbox), [0059](0059-ask-a-phone-assistant-through-notion.md) (phone assistants), `server/notion-login.js`, `server/mailbox.js`, `public/js/views/mailbox.js`, `test/notion-login.test.js`, `test/fake-notion-login.js`

## Context

Connecting the mailbox (0058) meant opening Notion's developer page, making a connection, copying a token, adding the connection to a page and pasting two values. A person who has never seen a developer page gets stuck there. The owner wants one button.

## Options

- **A public OAuth app for Notion's REST API.** It needs a client secret. A secret inside an open-source desktop app isn't secret, and a relay server to hold it would put a third party in between.
- **Guide the token steps better.** Still a developer page and two values to copy.
- **Sign in to Notion's own hosted MCP server.** It accepts public clients with PKCE, registers an app on the spot, and allows a loopback address to come back to. No secret, no relay. Chosen.

## Decision

**One button.** "Sign in with Notion" on the Mailbox screen opens Notion's consent page in the user's browser. After the user allows it, the app makes a private page "Office Crew" and puts the mailbox table in it. The assistants' table (0059) goes in the same page. Connecting with a token stays, folded below the button.

- **Same mailbox, another way to call.** The mailbox and the assistants still ask for the same nine Notion API shapes. For a signed-in connection `NotionLogin.call()` turns each one into a tool call on Notion's MCP server and answers in the same shape. The app calls the tools itself; no AI is involved and checking still costs no AI usage. The token way is unchanged.
- **Only its own pages.** The sign-in can read and edit everything the person can in that workspace, and Notion offers no narrower choice. So the code refuses, before calling Notion, any page, table or row that isn't the page it made, a table it made there, or a row it read from or wrote to those tables. Before every read and every write of a row the app looks at where the row is now: a row that was moved to another table or out of the table is refused, so an answer isn't written into a page other people share. The screen says what the permission covers, what the app touches, and that the token way can be limited to one page.
- **The sign-in.** OAuth 2.1 with PKCE S256, `resource` in both steps, a `state` of 32 random bytes that works once and for 10 minutes, and a check that the answer came from Notion (`iss`). The state, the verifier and the client id of a sign-in in progress are kept in memory only, so closing the app means pressing the button again. The app registers again when its port, and so the return address, changes.
- **The return address.** `GET /notion/callback` is the one path a browser may open from another site without the app's token. The Host and Origin checks still apply. It does nothing unless a sign-in is waiting and the `state` matches, a wrong `state` doesn't disturb the sign-in that is waiting, and it answers with a small page without scripts under a strict content policy.
- **Tokens.** They are kept in `mailbox/state.json` (mode `0600`), like the token of 0058, and are never in the app's answers to the screen, events, logs or exports. The consent address has to reach the browser and holds the client id and the state; it is given only in the answer to the button press. The access token is renewed five minutes before it ends, one renewal at a time, and the new pair is written to the file before it is used. When Notion refuses a renewal and says why, or refuses three times without a reason, the app stops asking and shows "Sign in to Notion again". An app registration Notion no longer knows is replaced by a new one. When Notion only asks to slow down, the app waits and goes on with the token it still has. Signing in with the same account and workspace keeps the tables and tasks; another one is refused and that new permission is given back. If Notion doesn't say who signed in, this time or the time before, the app checks that it can still see its own table; when that check itself fails, the new permission is given back and the app asks to sign in again. A permission that arrives after the user disconnected or cancelled, or after they started connecting with a token, or after another sign-in finished first, is given back or not taken at all.
- **Reading by saved view.** The app makes one saved view for each filter it uses and reads rows only through it, because Notion's other ways to query share an hourly allowance on some plans. Rows are filtered again in the app. If the view is deleted the app makes another one, at most once an hour. If the connection broke while it was being made, the app looks for the new view first.
- **Tool output isn't a fixed format.** When something the app needs is missing in a reply, it says what is missing and stops. A single row it can't read is skipped and named on the screen, and the rows after it are still taken. That includes a row whose last edit time can't be read and a row whose page is too large to read (over 4 MB). The app looks at a skipped row again when it sees the row has changed, or after an hour. When the user presses "Check now", it also looks again at once at rows whose last edit time couldn't be read. It doesn't guess, for example about when a row was last edited or whether a column was renamed.
- **Text stays text.** What the app writes into a page's body has Notion's formatting marks escaped, so a link, a mention or a tag inside an answer isn't turned into one. The short text in a table cell is sent as it is; whether Notion reads marks there as formatting isn't known yet.
- **Two small differences in the tables.** The mailbox table has an extra column for the last edit time, because rows read through a view carry it only as a column. The assistants' table has a text column for the assistant's name instead of a choice, because Notion refuses a value that isn't among the choices and names can be typed freely.
- **Disconnecting** forgets the tokens at once and asks Notion to withdraw them when Notion's metadata names an address for that. It can also be removed in Notion's own settings.

The Mailbox screen also shows the assistants' part as two steps, and says "connected" for an assistant only after its first answer has arrived.

## Consequences

- The permission is as wide as the person's own. The limit to its own pages is in this app's code, not at Notion. Anyone or anything that can read the data folder gets that permission; before, a token limited to one page was the worst case. That includes an AI you allowed to run commands: only Claude gets the app's list of files it may not read (SECURITY.md). The screen says so next to the button.
- The user has to be at this PC's browser when signing in, because the return address is this PC itself.
- The app depends on the wording and shape of tools Notion can change. The message then points to the token way.
- A connection made with a token isn't moved over. Disconnecting and signing in makes new tables.
- An assistant that was already answering before this version shows "No answer yet" until its next answer.
- Tested only with a stand-in for Notion's sign-in and tools, written from Notion's documentation and the tools' published input shapes. Notion's sign-in information (it says that answers carry `iss` and names an address for withdrawing permission), the registration, the redirect to the consent page and the text a page is returned as were seen on the live server. Not checked with a real account: the consent page to the end, the exact text and fields the tools answer with, the time formats in a view, whether text in columns is read as formatting, and withdrawing permission.
