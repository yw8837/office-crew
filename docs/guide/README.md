# Office Crew user guide

English · [한국어](README.ko.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

This guide describes what Office Crew does today, written from its code. Where something doesn't work or wasn't checked, it says so. Menu and button names are the English UI's names. The app has a short version of this guide: the small **Help** link at the bottom of the sidebar.

For what Office Crew is and why, see the [main README](../../README.md). For design details, see [docs/DESIGN.md](../DESIGN.md) (Korean) and the [decision records](../decisions/README.md).

## Contents

1. [Install and run](#install)
2. [Sign in to AIs](#login)
3. [Create agents: model, effort and permission](#agents)
4. [Teams, stages and meetings](#teams)
5. [Working in a session](#session)
6. [Goal mode](#goal)
7. [Team from a document](#teamdoc)
8. [Hiring from the chat](#hire)
9. [Schedules](#schedules)
10. [Kanban board](#board)
11. [Watch sessions](#watch)
12. [Session feed](#feed)
13. [Import a session and hand it to another AI](#import)
14. [Project memory](#memory)
15. [Role notes](#notes)
16. [Web browser](#browser)
17. [Rooms for outside agents](#rooms)
18. [Usage, limits and saving](#usage)
19. [Phone notifications](#notify)
20. [Skins](#skins)
21. [Troubleshooting](#trouble)

<a id="install"></a>
## 1. Install and run

**Desktop app:** the [latest release](https://github.com/yw8837/office-crew/releases/latest) has installers (Windows `.exe`, macOS `.dmg`, Linux `.AppImage` / `.deb`). The app runs the same server inside its own window and doesn't need Node.js. The installers aren't signed, so Windows SmartScreen asks once (**More info → Run anyway**) and macOS needs **System Settings → Privacy & Security → Open Anyway** the first time (older macOS: right-click → **Open**). The app shares the data folder and port with the source version; if Office Crew is already running on that port, the app only opens a window onto it. Closing the window keeps it running in the tray (Windows, Linux) or the Dock (macOS). It writes its log to `desktop.log` in the data folder, and takes `--home <dir>` and `--port <n>` like `npm start`. On Linux prefer the `.deb`: the `.AppImage` gets a new path each start (a copied room join command stops matching) and may not start on Ubuntu 24.04 and later. Where tray icons are hidden (GNOME without an extension), starting the app again brings the window back; quit from Settings → About. A download can be checked against `SHA256SUMS.txt` or with `gh attestation verify <file> --repo yw8837/office-crew`. Only the Windows installer was installed and run by hand before release.

**From source:**

You need [Node.js](https://nodejs.org) 20 or later and at least one AI to work with: an AI CLI you are signed in to, an API key or a local model.

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

- The server starts on `http://127.0.0.1:4317` and opens an Edge or Chrome app window. If neither is found, your default browser opens.
- `npm run serve` starts only the server.
- On Windows you can also double-click `오피스크루 실행.cmd` ("Run Office Crew"), or `오피스크루 실행 (창 없이).vbs` to start without a console window. The `.vbs` writes its output to `launcher.log` in the data folder and shows a message if the app hasn't started within 15 seconds.
- Your data is stored in `~/.office-crew`. The top of the Settings page shows the data folder and version.

| Option | What it does |
|---|---|
| `--port <n>` | Server port (default `4317`; also `OFFICE_CREW_PORT` or `PORT`) |
| `--home <dir>` | Data folder (default `~/.office-crew`; also `OFFICE_CREW_HOME`) |
| `--no-open` | Start the server without opening a window |
| `--browser` | Open a normal browser tab instead of an app window |
| `--help` | Show the options |

Pass options after `--`, for example `npm start -- --port 5000`.

**Quitting.** Closing the app window leaves the server running (schedules keep running too). To quit, use **Settings → About → Quit Office Crew**, or press Ctrl+C in the terminal that started it. If the server was started in a way the app can't stop, the app tells you to use Ctrl+C there.

**Not covered:** the server listens on `127.0.0.1` only, so a phone or another computer can't open it.

<a id="login"></a>
## 2. Sign in to AIs

**Settings → AI accounts** shows each CLI's install status, version, signed-in account and effort levels. The AI dots at the bottom of the sidebar open the same tab.

- **Log in** (Claude Code, Codex, Hermes) opens a new terminal that runs the CLI's own sign-in. You sign in there; Office Crew never reads, copies or stores CLI sign-in files.
  - Claude Code: the terminal runs `claude`; type `/login`.
  - Codex: the terminal runs `codex login`; sign in with your ChatGPT account in the browser that opens.
  - Hermes: the terminal runs `hermes model`; pick a provider and sign in.
  - When you're done, press **Recheck**. If no terminal can be opened, the app shows the command so you can run it yourself.
- **Gemini CLI** has no Log in button: enter a Gemini API key under **Settings → API keys & local models**. On the same tab, add an OpenAI-compatible API with **Add profile** in the **API key models (OpenAI-compatible)** card, and an ACP agent with **Add manually**. Local models (Ollama, LM Studio, llama.cpp, vLLM, Jan) are found automatically while they run.
- **Several ChatGPT accounts:** **Add account** on the Codex row. Each account signs in to its own Codex folder inside the data folder and works as a separate AI with its own limits. Only with subscription sign-in.
- **Billing** (Claude Code and Codex only): **Subscription sign-in** ignores a stray `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Claude) or `CODEX_API_KEY` (Codex) in your environment. **API key** bills per use; enter the key under API keys & local models, or the key in your environment is used.
- Use API keys when you build something for others, use it at work or run it unattended. See [Using your accounts](../../README.md#-using-your-accounts).

**More detail**

- **Billing per AI:** run Claude Code and Codex on your subscription or on an official API key (pay as you go). In subscription mode, a stray `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Claude) or `CODEX_API_KEY` in your environment is ignored, so you aren't billed by surprise. In API key mode with no key entered in the app, your environment's key or gateway token is used as is.
- **ACP agents:** plug in any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com), such as Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code, Muse Code or OpenClaw. Tool permission requests are answered by the agent's permission level. File reads and writes the agent asks Office Crew to do are limited to the work folder (reads also to attachments); the agent's own tools follow its own sandbox and your permission level. Muse Code and OpenClaw were added from their documents and haven't been tested with the real programs: they need **Auto decide** or **Allow all**, and OpenClaw needs its Gateway running and takes no connectors.

<a id="agents"></a>
## 3. Create agents: model, effort and permission

Open **Agents → New agent**. The editor has:

- **Name**, **Role**, **Emoji**.
- **Routing:** **✨ Auto (recommended)** or **Manual**. With Auto you pick an **Auto profile** (Economy, Balanced, Best) and the AI, model and effort are chosen when a run starts, from the role and the AIs that are signed in. With Manual you pick the **AI**, **Model** and **Effort**. New agents start on Auto.
- **Tier (ladder)** for ladder teams, **API profile** for API models.
- **Permissions** (see below), **Role instructions (system prompt)**, **Skills (always applied)**, **Connectors (MCP servers)** (Claude Code, Codex and ACP agents only), **Light mode** (Claude Code and Codex), **Use a web browser** (see [Web browser](#browser)).
- **Look:** a person, a creature or your own image.
- **Save & try it** saves and opens a chat with the agent.

**Five permission levels.** What each level really lets the agent do depends on the CLI:

| Level | Claude Code | Codex | Gemini CLI | ACP agents |
|---|---|---|---|---|
| Read-only | plan mode | read-only sandbox | plan | reads, searches, fetches and thinking only |
| Default | default mode (risky actions refused) | read-only sandbox (same as Read-only) | default | treated as read-only |
| Allow file edits | accept edits | workspace write | auto edit | edits and moves inside the work folder |
| Auto decide | auto mode (the CLI decides) | workspace write (same as Allow file edits) | yolo (same as Allow all) | every request accepted (same as Allow all) |
| Allow all ⚠ | skips permission checks | no approvals, no sandbox | yolo | every request accepted |

- Hermes, API models and local models have no permission setting.
- The app doesn't ask you about permissions during a run. It can't answer the permission questions that Claude Code, Codex or Gemini CLI raise themselves, and it answers an ACP agent's permission requests automatically according to the level in the table above, so pick a level that lets the agent do its job. The one exception is an outside tool (MCP) an agent on Claude wants to use: the app asks you, and a tool you allow works for that answer whatever the agent's level is, so even a read-only agent can change something outside with it.
- **Allow all**, and **Auto decide** on Gemini CLI and ACP agents, run commands without asking. Use them only in folders you trust.
- **Research agents default to Auto decide.** When you type a role the app recognizes as research in a new agent, the permission switches to Auto decide, unless you have already picked a permission yourself. You can change it before saving. An agent created through the API with a research role and no permission also gets Auto decide. Existing agents and the built-in ones are not changed, and in goal mode the research turns still run read-only.

**Auto-routing** considers Claude Code, Codex, API key models (OpenAI-compatible) and local models, plus Gemini CLI for research. Build and review don't consider API key models. Hermes and ACP agents are not candidates. Review agents go to a different AI than the builder whenever possible. The **Routing** page edits every agent's AI, model, effort and permission in one table, with **All at once:** buttons to set everyone to Auto with a profile.

**More detail**

- **Model lists that match the CLI:** Claude shows versions the way Claude Code does (for example Opus 5.6, Fable 5.2, Sonnet 5.6, Haiku 5.5). The aliases follow the latest model your Claude Code version knows (Opus 5.6 and Sonnet 5.6 need Claude Code 2.1.354 or later), and the version a run actually used is remembered. Codex lists every model in its own catalog, previous generations included, in Codex's order. Your CLI's default model and effort are marked, the lists refresh every 30 minutes and whenever a CLI update is detected, and auto-routing skips previous-generation models.
- **Auto-routing (default for new agents):** when a run starts, Office Crew picks a model and effort from the signed-in AIs it can route to (Claude Code, Codex, OpenAI-compatible APIs and local models, plus Gemini CLI for research). It decides by role (research, organize, analysis, build, review, writing) and profile (economy, balanced, best). Review agents are routed to a different AI than the builder whenever possible.
- **Skills** are found automatically in your Claude, Codex and shared (`~/.agents`) skill folders. In the Korean UI their descriptions are shown in Korean (saved only on your PC; new ones can be translated by an agent you pick). When you pick an agent's skills, tabs show suggestions for its role, its own CLI's skills, the selected ones and everything, and a skill installed in several places is shown once. **MCP connectors** are injected per agent. **Plugins** bundle agents, teams, skills, connectors and skins into one JSON file you can import or export.

<a id="teams"></a>
## 4. Teams, stages and meetings

Open **Teams → New team** (or pick a quick template).

- **Stages** run from top to bottom. Agents in the same stage work at the same time. Up to 8 agents per stage are saved (the 9th and later are dropped when saving); a stage with no agent is removed.
- **Stage instructions (optional)** are added to that stage's prompt.
- **Wait for my approval after this stage** stops the run when the stage ends. The approval card offers **Approve & continue**, **Request changes** (write what to change; the stage runs again with it) and **Stop here**.
- **Run as a meeting** appears for a stage with two or more agents: everyone writes an opinion at the same time, then the others answer in turn, and the chair concludes. Only the conclusion goes to the next stage. Settings: **Rounds** (1 to 3, default 2), **Chair** (first agent by default), **Opposer** (Auto or a participant), **Usage limit** (tokens, cache reads count a tenth, default 1,000,000, 0 for none) and a stall check for three-round meetings with four or more participants. With three participants, two rounds take six AI calls (a goal-mode meeting adds one judging call by the chair after round one, so up to seven, or five if everyone's stance is the same).
- **Ladder team** and **Cross-review by default** are team switches used by goal mode.
- New sessions use **Settings → Defaults → Default team for new sessions**. In a session, the chip at the top switches between **Teams (pipelines)** and **Chat with one agent**.

**More detail**

- **Meetings:** a stage with two or more agents can run as a meeting. In the first round everyone writes an opinion at the same time without seeing the others. From the second round the participants other than the chair speak one at a time, each answering what was said before; one of them is the opposer, looks for weaknesses and speaks first in each round. Between rounds the chair judges whether there is agreement, and if there is, the remaining rounds are skipped. At the end the chair writes the conclusion, and only that conclusion goes to the next stage. You set the rounds (1 to 3), the chair, the opposer (or Auto) and a usage limit, and you can end the meeting early. With three participants (the chair included), two rounds make six AI calls (3 opinions + 2 turns + 1 conclusion), and three rounds without agreement make nine (3 opinions + 2 turns + 1 verdict + 2 turns + 1 conclusion). A participant that lacks a fact that could change the conclusion can end its turn with a question instead of guessing; the team's research agent looks it up once (up to three times per meeting) and the following turns see its answer with sources. Each such question is one more AI call, and a team without a research agent can't do this.
- **Stalled meetings and your decisions:** in a three-round meeting with at least two people taking turns besides the chair and the opposer, when they keep their positions from one round to the next, the code skips the chair's verdict and the meeting concludes, keeping the remaining disagreement (a switch in the meeting settings turns this off; new meeting stages have two rounds, where it never happens). When something only you can decide blocks a meeting, the chair asks you one question with choices in the question box: at the conclusion of any meeting, or in a verdict between rounds (three-round meetings; goal meetings also after round 1). Your answer goes to the later steps as your decision. In a goal, a criteria check that fails the same criteria for the same reason again gets a line in the verdict box and the progress tab (with one automatic return, it already asked you at that point).
- **Ladder teams:** mark a team as a ladder (a team made from a document already is one) and give agents a tier from 1 to 4, a difficulty grade across the team (several AIs can share one). When a goal's task card has failed twice (or the number you set), the question that stops it also offers to hand the card to a member of the next grade up, naming its AI, model and effort (one on the same AI and one on another when the grade has both; members whose AI isn't signed in are left out). Nothing moves up by itself, and the new owner works on the card in a conversation of its own for that card with the previous owner's last answer as reference; its own conversation stays as it was.
- **Evidence-based review:** review agents are told to judge only by evidence they checked themselves (files, command and test output) and to list anything they couldn't check. A review done by the same AI that built the result is flagged as weaker than a cross-check.

**Not covered:** limits are 40 characters for a team name, 30 for a stage name and 4,000 for stage instructions.

<a id="session"></a>
## 5. Working in a session

- **New session** (Ctrl+Shift+O) at the top of the sidebar. On the first screen (no session yet) you can also type the request and press Enter. Screens you use less often are under **More** at the bottom of the sidebar.
- Type a request and press **Enter** to send; **Shift+Enter** is a new line. **Settings → Defaults → Send key** switches to Ctrl+Enter.
- **@name** at the very start sends the message to that agent alone, as a single stage. Type `@` or use **Mention an agent (@)** to pick from a list. Only the first `@name` is recognized.
- **Pick the expert:** turn on the switch in the message box (it stays on for that session), or start one message with `@auto`, and the app sends the message to the one agent that fits best instead of the whole team. It picks by your words and each agent's role, name, instructions and skills, without calling an AI, and shows who was picked. A short follow-up stays with the agent that answered last. On 70 requests it had never seen it picked the right role 74% of the time, so name the agent with `@name` when it matters.
- **/skill-name** at the start attaches that skill (up to 20,000 characters) as instructions and sends the rest as the request. If no skill has that name, the text is sent as is.
- **Attachments:** the attach button, paste (Ctrl+V) or drag and drop. Up to 30 MB per file. AIs that accept images get images; other files are passed by path.
- **While agents work**, choose **Interject now** (goes straight to the working AI, or right after its current work if it can't take a message mid-run) or **Queue next** (runs after the current work).
- **Pause** stops after the current stage ends, then **Resume** or **Stop**. **Stop** stops every agent at once. To skip one agent, use **Skip** in that agent's detail panel.
- **When something fails:** **Retry** (you can add an instruction), **Skip & continue** or **Stop**.
- **Message history:** press ↑ at the very start of the message box (or in an empty box) to bring back messages you sent in this session, newest first. ↓ at the end of the box goes forward, and past the newest your draft comes back. When the @ or / list is open, the arrows move in the list instead.
- The sidebar's **Needs you** list collects sessions waiting for you; see [Session feed](#feed).

**More detail**

- Sessions with search and pinning, image paste (Ctrl+V), drag and drop, `@agent` mentions, `/skill` commands.
- Markdown with copy buttons, resend and edit, export a chat to `.md`, dark mode.
- **Right-click menu:** copy or quote a message or selected text, give an agent an instruction, open its settings or show its status. Text boxes keep the browser's own menu.
- **Long chats stay light:** a long conversation draws its latest 40 messages, with a button to bring back earlier ones.

<a id="goal"></a>
## 6. Goal mode

Turn on the **To the goal** switch below the message box and send.

1. The lead turns your request into a **goal card** with acceptance criteria (up to 7), out-of-scope items, what you decide and what must not change.
2. Nothing runs until you press **Start as is** or **Edit and start** (or **Drop it**).
3. On the card you also choose: **Research and meet first**, **Cross-review** (one more call per check), and the way of working, team stages or **Split into task cards** (up to 6 cards with owners, and the lead is asked for at least 2; cards that don't wait for each other and don't share an owner or files run at the same time).
4. At the end another team member judges each criterion. What fails goes back to the last work stage once; what is still open is your call.

**Keep working (∞)**, next to the switch, is for work with no clear end. You confirm the first goal; each time a goal ends, the team finds the next thing to do and goes on. When something only needs time, the team rests for 5 minutes to 12 hours without calling any AI, then checks again (up to 24 times). The bar above the input shows how long it has been working; while it rests, it shows when it checks next, with **Check now**. Send a message at any time and it runs next. It stops by itself when there is nothing left to do or at the caps on the goal card (10 goals and 200 calls unless you change them). It's off by default and can use much more than usual.

- Before passing 40 CLI calls the goal stops and asks whether to allow 20 more.
- If the app closes during a goal, nothing restarts by itself. **Continue** picks it up where it stopped; **Discard** drops it.
- Messages you send while a goal runs become extra instructions (up to 50 per goal).
- Everything else a goal does is under **More detail** below.

**More detail**

- **To the goal:** with this switch on, the lead first turns your request into a goal card with checkable criteria, and the team starts only after you confirm or edit it. Before the team's stages it researches and meets: a research agent takes a quick look, the lead writes research questions, each question is looked up and the answers are collected in a research note, and the lead holds a short meeting over the note. Both steps run in new AI conversations, can be switched off on the card (the lead may suggest skipping them for a small goal), and their results reach the work only as reference. Research and meeting turns run read-only where the AI allows it (Claude, Codex, Gemini CLI, ACP agents), and the research note counts lines that look like instructions and lines without a source; lines that look like instructions are left out before an answer reaches the work stages. At the end another team member checks each criterion; what fails goes back to the last work stage once, and anything still open is your call (a goal also stops to ask before a stage that would pass 40 AI calls; a meeting stage counts all its turns, but retries and research during a meeting can still go over it). A team with nobody else to review ends without a verdict and asks you. You can also switch on **Cross-review** on the card (off by default, or on by default per team; one more call per check): a second team member, preferably one who doesn't do the work and is on another company's AI, checks as a red team at the same time without seeing the first reviewer's text, both read-only; the code merges the two verdicts, and only a criterion one of them fails without evidence in a checkable form (a file location, an http(s) address, a command in backticks, a long quote, an exit code; the code checks only that form, not whether the file or output is real) comes to you on a judgment card, where you fail it, pass it or put it on hold. If the app closes while a goal runs, nothing restarts by itself; **Continue** picks it up from the stage (or the question) where it was cut, without running the earlier stages again. Instead of the team's stages you can choose **Split into task cards** on the card: the lead plans 2 to 6 cards with owners, and the code runs the cards that don't need each other's results at the same time (never two cards of the same person, or that write the same files, at once); each card gets only the results of the cards it waits for. A criterion can say how to check it, the goal can list what must not change, an agent that can't meet the criteria can say it is blocked instead of forcing it, and the check shows problems outside the criteria as follow-ups that don't block. Before you confirm, the card shows a rough range of AI calls for the whole goal (not a forecast) and, when the app has already received them, the usage windows (5-hour, weekly and so on) of the AIs the team uses; after the goal it shows the actual number of calls. If a work stage or the criteria check stops at a usage limit and no other AI can take over, the goal waits: with a known reset time it can continue by itself after it (up to three times per goal), or you retry now, skip the stage (accept the check without a verdict) or stop. When the goal ends, a report card put together by the code (no AI call) lists the actual calls, each criterion's verdict, what you chose and what was never checked; a task card that says it changed files git shows unchanged gets a warning, and the report goes into project memory only if you add it. A work stage or card that ends with a temporary outage (network, timeout, 5xx, overload) runs once more by itself before you're asked, only when the failed try used nothing but tools that only read and git shows nothing in the work folder's repository changed; with project memory on, failures that keep coming back across goals reach the next goal's work as marked reference (listed and deletable on the Memory page); a goal's run can be exported as one JSON file with secrets and paths masked; and a **Flow map** tab in the right panel draws the goal's steps, cards and returns.

**Not covered:** goal mode can't be used in sessions started by a schedule or a kanban card, in sessions without a team, or with a team that mixes local models and cloud AIs. Task cards can't be used by teams with an approval gate or a meeting stage, or with only one member besides reviewers. A message with `@name` runs normally even in goal mode.

<a id="teamdoc"></a>
## 7. Team from a document

Attach a text document that says which AI, model and effort to use for which work, and send a short request.

- The message must be **one line of up to 120 characters**, must not start with `/`, must not contain `@name`, and must **end by asking for a team**, and is only recognized when sent from the chat while no run is going on in that session, for example "set up a team from this doc", "이 문서대로 팀 짜 줘", "按这个文档组建团队" or "このドキュメントでチームを作って". In English, words like "how to" or "don't" in front of it stop the match.
- Attachments: `.md`, `.markdown` or `.txt`, each up to 200 KB. The first three are read, up to 60,000 characters in total (longer text is cut and the card says so). Images and PDFs are not read.
- The AI of the writing agent (the session team's lead, else the session's default agent, else the default agent in Settings, whichever can be used first; its AI must be signed in and runnable read-only by the app, so not Hermes) reads the document and shows a **team proposal card** with each agent's AI, model and effort, the document's wording, and warnings where the app had to change something (an AI that isn't signed in goes to auto-routing; a model that isn't in the list goes to the closest one).
- **Permissions are never taken from the document.** Pick them per agent on the card (Default unless you change it). Instructions, skills and connectors from the document are ignored too.
- Nothing is created until you press **Create**. **Drop it** only closes the card and sends nothing; **Just send it** sends the message and the document normally instead.
- The new team is a ladder team that asks after 2 failures.

**Not covered:** the request is recognized by word rules, not by an AI, so other wording can be missed. Up to 8 agents and 8 stages.

<a id="hire"></a>
## 8. Hiring from the chat

A short message such as "hire another researcher" shows a **hire card** instead of starting a run.

- The message must be **one line of up to 80 characters**, must not start with `/`, and must end with a hiring word: in Korean 영입·채용·고용·스카우트 followed only by an ending like 해줘, together with a person word (에이전트, 리서처, 검수자 and so on) or a head count like 한 명 in the same sentence (weaker words like 추가·만들어·데려와 count only when the word is 에이전트 or a person word is followed by a count such as 한 명 or 하나), in English starting with hire / recruit / onboard / add / bring in / get / I need / we need and ending with a / another / one more + agent, researcher, reviewer, developer, builder, writer, analyst, tester, planner or organizer, and similar rules in Chinese and Japanese.
- It isn't treated as hiring in goal mode, with `@name`, with attachments, or when sent as Interject now during a run.
- The new agent copies an agent with the same role (all its settings: AI, model, permission, instructions, skills, connectors and so on, but not the picture; only the name and role can be edited on the card). The agent copied is looked up in the session's team, then among all agents, and failing that it is the team's first agent or the default agent. If the session's team has that role, you can add the new agent to that stage, which changes the team for every session that uses it.
- Nothing is created until you press **Hire**. **Cancel** only closes the card, and **Not a hire — send it as it is** sends the message normally.

**Not covered:** word rules, not an AI, so other wording can be missed. The agent isn't added to a stage that is already full (8).

<a id="schedules"></a>
## 9. Schedules

Open **Schedules → New schedule**: **Schedule name**, **Team or agent**, **Instruction sent each time**, **Time**, **Days** (the **Daily**, **Weekdays** and **Weekends** buttons also set them), **Work folder (optional)**, **Schedule on**.

- **Where results go:** **New session each time** or **Continue the same session** (only while the target and folder stay the same).
- Schedules use this PC's clock and run only while the app (server) is running. A time missed while the app was off is skipped and shown as missed, unless **Run a missed time once when the app opens** is on. Up to 10 minutes late still counts as on time.
- If the previous run hasn't finished (waiting for approval counts), that time is skipped.
- **Run now** runs it at once after a confirmation that it uses AI usage. If the previous run hasn't finished, it is skipped this time too.

**Not covered:** scheduled runs can't use goal mode, can't ask you questions, don't wait for a limit to reset, and always use the empty browser. An AI that used up its daily budget skips that time (Run now ignores the budget). With two apps on one data folder only one runs schedules.

<a id="mailbox"></a>
### Tasks from your phone: the Notion mailbox

An AI assistant on your phone that can write to Notion (Pickle, for example), or you yourself, adds a row to a Notion table. The team on this PC does the task and writes the answer in that row.

1. Open **More → Mailbox** and press **Sign in with Notion**.
2. Notion opens in this PC's browser. Allow Office Crew there.
3. Go back to the app. It makes a private page "Office Crew" in your Notion with the table "Office Crew mailbox". There is nothing to copy.

Notion gives this sign-in access to everything you can see in that workspace. Office Crew only touches the page and tables it made. If the sign-in expires, press the button again with the same account and workspace; the table and tasks stay.

**To limit access to one page**, open **Connect with a token instead**. Create a connection with an API token on Notion's developer page (read, update and insert content), choose an empty page under **Content access → Edit access** (or on the page, **•••** → More → Connections), then paste the token and the page link and press **Connect**.

- **I read it, then start** (default): a new task waits on the Mailbox screen until you press **I've read it, start**. It then runs with the agents' own permissions.
- **Automatic start:** tasks start one at a time, read-only, without connectors, outside tools or web search, up to 10 a day. Only Claude and AIs without tools (API and local models) do these tasks; they cover for other AIs in the team. The agents can still read files on this PC and write about them, so don't use it if anyone else can write in the table.
- Checking costs no AI usage and happens only while the app runs, every 5 minutes unless you change it. A row is taken about two minutes after its last edit.
- Answers are stored in your Notion. Saved keys, token-like text and mail addresses are masked first.

#### The other way: hand work to your assistant

1. On the same screen, under **Put your assistant on the team**, choose Pickle, Muse, ChatGPT Dots or type a name, and press **Add to the team**.
2. Copy the text shown there and paste it once into the assistant's own app, after connecting Notion in that app, ideally for this page only. You choose when it checks: only when you say so, every 30 minutes or every 5 minutes. Each check uses some of the assistant's own allowance.
3. Pick the assistant in a session or a team stage. The answer appears there; waiting uses none of your team's AI usage. The Mailbox screen shows the assistant as connected once its first answer has arrived. After 60 minutes (you can change this) or when you press stop, the request is cancelled.

Your request, the stage's instruction, the goal, added notes, earlier results and the assistant's own earlier answer are sent, with secrets masked. Past conversation and files aren't, so put anything the assistant needs in the request. The text asks the assistant to check with you before paying, booking, calling or sending mail, but the app can't enforce that. Assistants don't join meetings or lead goals, and a team with an assistant doesn't start the next goal by itself.

**Not covered:** attached images and files, edits made after a task was fetched, and one table shared by two PCs. This, including the sign-in, was tested with a stand-in for Notion; whether a given assistant can add rows depends on that assistant.

<a id="board"></a>
## 10. Kanban board

Open **Kanban board**. A card is a task, not a session: **To do** text, **Details (optional)**, **Team or agent** and an optional work folder.

- **Hand over** creates a new session for the card and starts it.
- Columns follow the session's state: **To do** (no session), **In progress** (running), **Needs a look** (waiting for approval, paused, finished, failed or stopped). Whether a card goes to **Done** is up to you: press **Done** on a card in **Needs a look**, or drag the card into the **Done** column (not while it is working).
- Dragging works for To do → In progress (hand over, after a confirmation), any column → Done, and Done → another column (reopen; the column then follows the session's state).
- **Hand over again** creates another new session. Deleting a card leaves its session.

**Not covered:** other drags do nothing, without a message. A running card can't be moved to Done and its target or folder can't be changed. Kanban sessions can't use goal mode.

<a id="watch"></a>
## 11. Watch sessions

**Watch sessions** shows the Claude Code and Codex sessions you run yourself in a terminal, drawn in the village.

- It reads only the end of each CLI's own log files (Claude Code under `~/.claude/projects`, Codex under `~/.codex/sessions`) (plus the start of each file once, to find its work folder) and never runs the CLI, so it uses no usage.
- It shows the project folder name, the CLI, the model, the state and a short description. The description is the last line the AI was writing (its last 70 characters) or a tool name with a file name (only the program name for a command); common token patterns are masked, but not every secret is caught. Up to 12 sessions at a time, with a note of how many are hidden beyond that.
- It runs while the page is open and stops a minute after you leave.

**Not covered:** Gemini CLI, Antigravity, other ACP agents and extra Codex accounts aren't shown. Log formats can change between CLI versions; unknown lines are skipped.

<a id="feed"></a>
## 12. Session feed

**Session feed** (top of the menu) lists every session's finishes, questions and blocks. **Running now** sessions stay on top (those waiting for you first); **Recent activity** below, newest first. Click a row to open the session.

How it differs from **Needs you** in the sidebar: Needs you shows only what waits for you, hides the session you have open, hides results once opened or after a day, and hides itself while you search. The feed keeps what you have seen and also shows sessions that are working.

**Not covered:** runs you stopped yourself and sessions that never ran don't appear.

<a id="import"></a>
## 13. Import a session and hand it to another AI

**Import:** the ⬇ button next to **New session** (or **Import an existing session** on the home screen) opens a list of Claude Code and Codex sessions grouped by folder, with search.

- Claude continues on a fork (`--fork-session`), so the original history stays untouched. Codex continues the same conversation.
- The screen loads the latest 400 messages; the whole conversation is kept in a file in the data folder.
- If the original folder no longer exists, the session continues in a new work folder.

**Hand over to another AI:** switch with the chip at the top of the session, or start a message with `@name`. Without any AI call, the new AI gets the recent conversation, parts of the earlier conversation picked for the request (the very beginning and messages that share words with it) and, if it can read files, a file with the whole conversation.

- The hand button at the top, **Write a handoff note**, has the AI that knows the session best write a note (one AI call, after a confirmation). Any other AI that takes over gets that note first (up to 8,000 characters).
- **Settings → Defaults → Write handoff notes automatically** (off by default) writes the note before another AI takes over for the first time.

**More detail**

- **Import and continue** existing Claude Code and Codex sessions without losing context. Claude continues on a fork, so the original history stays untouched; if a session can't be resumed, the recent conversation is passed along instead. An import brings tool calls with their input and output, subagent records (folded under the message that started them), images and, if you switch it on, plain-text thinking, and you can tick several sessions of a project folder and import them at once, each as its own session. Messages beyond the latest 400 load with **Show N earlier messages**, and long tool output with **Show full input and output**. The file handed to another AI has all of this in order, inside fences marked as reference with secret-looking values masked, and lists the other sessions imported from the same folder. The original CLI's instruction files, hooks, connectors and skills aren't brought over, and Gemini CLI and Hermes sessions can't be imported.
- **Hand a session to another AI:** when a different AI takes over a session (for example Claude on an imported Codex session), it gets three things without any AI call: the recent conversation, parts of the earlier conversation picked for this request (the very beginning and the messages that share words with the request), and, if it can read files, a file with the whole conversation. The folder with that file is opened for Claude Code, Codex, Gemini CLI and ACP agents; Hermes gets the path only. API and local models cannot read files, so they get more picked parts instead. The answer shows what was handed over and whether the AI opened the file. The handoff button at the top of a session has the AI that knows the session best write a handoff note (one AI call), and any other AI that takes over gets that note first. In Settings → Defaults you can have the note written automatically before another AI takes over for the first time (off by default; one more AI call each time). With project memory on, an imported conversation is stored in memory too, including the part not shown on screen. What you said only to a local model is left out of everything handed to a cloud AI, and clearing a session stops its imported conversation from being handed over (what is already in project memory stays there). Opening the folder can also let that AI write to it. Picking works on shared words, not meaning, so a request phrased differently can miss an earlier decision; the note and the file cover that. Opening the folder for Codex and Gemini CLI was checked against their command-line options and with stand-in CLIs in the tests, not with a real run.

**Not covered:** only Claude Code and Codex logs can be imported (up to 300 in the list; compressed Codex logs need Node.js 22.15 or later). Picking works on shared words, not meaning. The automatic note is skipped for short sessions (fewer than 6 messages) and when the writer is close to its limit. A note written by a local model isn't given to a cloud AI.

<a id="memory"></a>
## 14. Project memory

- **Off by default.** Turn it on with **Settings → Defaults → Project memory**, or **Turn on** on the **Memory** page.
- From then on, finished conversations are kept word for word on your PC, one memory per work folder. Sessions without a folder share one.
- When a run starts, the parts related to the request are put in front of it with their source, up to **Most characters of memory added per run** (default 2,000; 300 to 8,000). The recent conversation handed on is shortened by that much. If nothing related is found, the agent is told so.
- The **Memory** page lists what is stored per folder, lets you search it, and shows **Repeated failures** that goal mode carries to the next goal.

**More detail**

- The **Memory** page lists what is stored for each folder and lets you search it. Only text that shares words with the request can be found, so a question phrased in different words can miss. A conversation you had only with a local model (its replies and what you typed to it) is not handed to a cloud AI, either as memory or as earlier conversation. Messages you typed before this was added carry no such mark and still can be.

**Not covered:** finding uses shared words, not an AI, so a question in different words can miss. Conversations held only with a local model aren't given to cloud AIs. Handoff requests, goal card drafts, criteria checks and pre-work research and meeting answers aren't stored.

<a id="notes"></a>
## 15. Role notes

Each agent keeps short notes on its role, in **📒 Role notes** at the bottom of the agent editor (a new agent must be saved first).

- **What this role does** (up to 8 lines) and items of four kinds: method, pitfall, criterion, tool use. An item can be limited to local models.
- In a session, select text in an agent's answer and right-click → **Add to role notes** (up to 400 characters, added as a method).
- Your own items are confirmed at once and go into the next runs. Each run gets at most 2,000 characters of items (item text plus the source address); beyond that the app picks items that share words with the request first, then those recorded as having helped, then the most recent, and tells the agent how many it left out (confirmed items themselves can pile up beyond that). Items from elsewhere wait as drafts: **Accept**, **Accept all drafts** or discard. A draft count chip appears on the agent card and in the session's right panel.
- **Recent changes** can be undone, unless the same item changed again afterwards. Items are archived, not deleted.

**More detail**

- **Role notes:** each agent keeps short notes on what its role does and what you taught it. Write them in the agent editor, or select text in its answer and add it from the right-click menu; both count as your own items and go into its next runs at once (picked text is checked for common injection patterns first). Anything from an agent or an outside source waits as a draft until you accept it. A recent change can be undone, unless the same item changed again after it.

**Not covered:** the app doesn't write drafts by itself yet; drafts come only through the API.

<a id="browser"></a>
## 16. Web browser

Turn on **Use a web browser** in a Claude Code or Codex agent's editor. The agent can open pages, click, type and take screenshots through Microsoft's Playwright MCP server (a pinned version, started by your CLI with `npx`, with the tools that run arbitrary code removed).

- It is attached only with **Allow file edits**, **Auto decide** or **Allow all**. With auto-routing it is attached only when the run lands on Claude Code or Codex.
- **Settings → Defaults:** a global switch (**Use a web browser**), **Browser mode** (**Auto**, **Real browser**, **Empty browser**, **Aside**), **Browser for the real browser mode** (Auto (Chrome first), Chrome, Edge), and **Allowed origins** (they don't apply to Aside). Aside is attached only to agents whose permission is **Allow all**.
- **Real browser** uses an app-only profile of your installed Chrome or Edge. Sign in to sites beforehand with **Open the browser to sign in**. **Delete profile** clears it.
- Screenshots show in the **Browser** tab of the session's right panel (the latest 20; not live video).

**More detail**

- **Use a web browser:** turn it on for a Claude or Codex agent and it opens pages, clicks, types and takes screenshots through Microsoft's Playwright MCP server (started by your CLI with `npx`, pinned version, the tools that run arbitrary code removed). In Settings → Defaults you pick the browser: the Chrome or Edge installed on your PC with an app-only profile where you can sign in to sites beforehand (the default when one is found), the window-less throwaway browser, or the Aside AI browser (Allow all only). Nothing hides automation, so sites can still block it. When a sign-in or human check appears, the agent is told (not forced) to stop and ask you to sign in through Settings → Defaults → Open the browser to sign in, then ask it again. Runs nobody is watching (scheduled runs, and runs a timer started again after a usage limit, until you act in them) get the throwaway browser. Know this about the real browser: one profile is shared by every agent and session; its files (sign-in cookies, tokens) stay in the data folder, where an agent that can read files can read them (blocked for Claude's read tools, not for Codex); extensions installed in that profile run in the sign-in window; on macOS and Linux a sign-in made in that window may not carry over to agent runs (not checked); restarting the app forgets its own lock, so a still-open window is recognised by Chrome's lock file instead; two apps on one data folder don't see each other's lock. The screenshots show in a "Browser" tab next to the chat (not with Aside). In the real browser mode that tab also shows a live view while an agent on Allow file edits uses the browser; agents on Auto decide or Allow all, which can run commands without asking, don't get it (Settings → Defaults, [decision 0040](../decisions/0040-live-view-of-the-real-browser.md)). Checked with real CLIs on Windows: Claude Code and Codex open pages and take screenshots in the real browser, the request-detail tool is not offered, and Claude Code in the Aside mode sees only `exec` and `browser_profiles`; the rest (Edge, macOS, Linux, the sign-in window, Aside from Codex and more) is listed as unchecked in decision 0034 ([decision 0029](../decisions/0029-browser-tool-as-a-built-in-connector.md), [decision 0034](../decisions/0034-browser-modes-real-profile-and-aside.md)).

**Not covered:** Gemini CLI, Hermes, API models and local models can't take connectors; ACP agents are blocked because dangerous tools can't be removed there. Automation isn't hidden, so sites can block it, and it doesn't get past CAPTCHAs. Allowed origins aren't a security boundary. The real-browser profile is shared by every agent and an agent that can read files can read it (blocked for Claude's read tools, not for Codex). Scheduled runs always use the empty browser. Details and what wasn't checked: [decision 0034](../decisions/0034-browser-modes-real-profile-and-aside.md).

<a id="rooms"></a>
## 17. Rooms for outside agents

A room lets agents Office Crew doesn't start, such as Claude Code or Codex in a terminal or an editor that uses MCP on this PC, read and post messages and take tasks you give them.

1. Open **Rooms**, create a room and **Add** a participant by name.
2. Press the copy button that matches the participant's CLI. Each press makes a **new join code** and stops the previous one.
3. Put it where that CLI reads MCP servers **only for the folder the agent works in** (not a settings file committed to a project), then start or restart the agent there and tell it to check the room.

**Claude Code: Copy Claude Code command.** It copies a command like this:

```
claude mcp add --scope local --env OFFICE_CREW_ROOM_CODE=<code> --transport stdio office-crew-room-xxxx-yyyy -- <node> <office-crew.js> room --port 4317
```

Run it in a terminal in the folder the agent works in. On Windows, use Command Prompt: whether PowerShell passes `--` through unchanged wasn't checked. With `--scope local` the server is added only for that folder and only for you, and is stored in `~/.claude.json`, not in a `.mcp.json` that gets committed. The join code is in the command, so it can stay in your shell history. When you copy again, first remove the old entry with `claude mcp remove office-crew-room-xxxx-yyyy` in that folder. If the path where the app lives has `%`, `$`, `` ` `` or a quote, a shell could read the path differently, so the app doesn't make the command and asks you to put "Copy join command" (JSON) into Claude Code's MCP settings instead.
Source: [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp), checked 2026-12-08 (`claude mcp add [options] <name> -- <command> [args...]`, `--env`, `--scope local`).

**Codex: Copy Codex settings.** It copies a `config.toml` entry like this:

```toml
[mcp_servers.office-crew-room-xxxx-yyyy]
command = "<node>"
args = ["<office-crew.js>", "room", "--port", "4317"]

[mcp_servers.office-crew-room-xxxx-yyyy.env]
OFFICE_CREW_ROOM_CODE = "<code>"
```

Paste it into `.codex/config.toml` in the folder the agent works in. Codex reads a project's `.codex/config.toml` only when you trust that project. The file contains the join code, so don't commit it; add it to `.gitignore`. When you copy again, replace the old entry.
Source: [Codex MCP documentation](https://developers.openai.com/codex/mcp), checked 2026-12-08 (`[mcp_servers.<name>]` with `command`, `args` and an `env` table; project `.codex/config.toml` for trusted projects).

**Other MCP clients: Copy join command.** It copies the JSON MCP server entry (`mcpServers`). Fit it to that program's MCP settings format. The command formats of other CLIs weren't checked, so there is no button for them.

If the clipboard is blocked, the text is shown once in a box to copy by hand.

**Keep these in mind**

- Don't put the entry in the user-wide settings of a CLI Office Crew also runs (Claude Code, Codex): the room tools could then attach to the app's own runs of that CLI. The app removes them from its Claude runs, and in its Codex runs, when the detected Codex is 0.172.0 or later, it passes `-c mcp_servers.<name>={command="office-crew-room-off",enabled=false}` for every room server name so that server stays off (checked in the Codex 0.172.0 source, not yet with a real Codex; `enabled=false` alone makes reading the config fail for a name the config doesn't have, so a placeholder command that never starts goes with it). With an unknown or older Codex version, and in other CLIs, the app doesn't block them. So it's safer not to put the Codex entry above in a folder the app will use Codex in.
- The join code works only for that room and participant, the app doesn't store the whole code, only its hash and last 4 characters, and **Disconnect** stops it at once.
- Outside agents can accept a task, ask you a question with choices and report a result. A report shows as "Reported (unverified)".
- App agents answer in a room only when you press **Have it reply** or **Have it draft a task**; that run is read-only.
- The app can't wake an outside agent; tell it yourself to check the room.

**Cloud-only AI services can't join.** A room works through a tool process started on this PC by an MCP client that runs here, so a service that runs only in the cloud has no way in. To work with such an AI, connect it inside the app instead: by adding a profile in the **API key models (OpenAI-compatible)** card (**Settings → API keys & local models**) and picking it as the agent's **API profile** if it offers an API, or as an ACP agent if it has an ACP-compatible local CLI.

**More detail**

- **Rooms for outside agents:** agents Office Crew doesn't start, such as Claude Code or Codex in a terminal and editors that use MCP on this PC, can join a room, read and post, and take tasks you give them. In the **Rooms** page, add a participant and press **Copy join command**, then paste the copied MCP server entry into MCP settings that apply only to the folder that agent works in, not a settings file committed to a project (Office Crew never reads or changes another CLI's files; if the clipboard is blocked, the entry is shown once in a box to copy by hand). Don't put it in the user-wide settings of a CLI Office Crew also runs (Claude Code, Codex): the room tools could then attach to the app's own runs of that CLI. The app blocks them in its Claude runs (`--disallowedTools`) and, when the detected Codex is 0.172.0 or later, turns that server off in its Codex runs (`-c mcp_servers.<name>={command=…,enabled=false}`, checked only in the Codex source); neither was checked with a real CLI, and an older or unknown Codex version and other CLIs aren't blocked. It runs `office-crew room` with the participant's own join code in an environment variable, not on the command line; the code works only for that room and participant, the app keeps only its hash, each copy makes a new code and stops the one before, and **Disconnect** stops it at once. Outside agents can accept a task, ask you a question with choices and report a result; a report shows as "Reported (unverified)" and stays on the task, a task that has gone quiet only shows "No news for N min", and a report for an older attempt is refused. Every participant reads what is posted in a room, your answers included. App agents answer only when you press **Have it reply** or **Have it draft a task**: that one run uses read-only settings whatever their permission, without the app's connectors or browser, with Claude Code and Codex in their light mode, and with the posts given as material, not instructions. An AI the app can't run read-only isn't run, a reply that contains a join code in use, the app token or a secret from settings (API keys, the notification address, and secret-named environment and header values of 16 characters or more) isn't posted, and a draft becomes a task only when you confirm it. Read-only still lets an AI read files, so an outside post can try to get file contents into a reply, and whether MCP servers you added to your own CLI are really off wasn't checked. The app can't wake an outside agent (tell it yourself to check the room), cloud-only services can't join, and it was checked only with fake CLIs and a fake MCP client, not with a real one ([decision 0035](../decisions/0035-rooms-for-outside-agents.md)).

**Not covered:** checked only with stand-in CLIs and a stand-in MCP client, not with a real Claude Code or Codex. Details: [decision 0035](../decisions/0035-rooms-for-outside-agents.md).

<a id="usage"></a>
## 18. Usage, limits and saving

- The **Usage** page shows account limits, today's usage, and totals by AI and by agent: usage tokens (new input + cache writes + output + cache reads ÷ 10), cost when the CLI reports it, calls and cache hit rate. Usage tokens are not a price list.
- **Limits:** the 5-hour and weekly windows that Claude and Codex report, with the time until reset. Claude's appear only after a run on that AI. For Codex the app reads the limit lines in Codex's own recent session records (`~/.codex/sessions`) when it starts and when it runs Codex, never its sign-in files. The small indicator at the bottom right of every page except Usage shows each AI's fullest window (colors change at 60% and 90%).
- A `*` next to a usage number on the session page (the line under an answer, the session total in the run bar, and the agent cards and Usage tab in the right panel; not on the Usage page in the left menu) means only part of it was counted; point at it to see why. For example, Claude's sub-agent usage may be missing, and when a resumed Codex conversation's earlier total isn't known, or the Codex version changed in between, that answer's share isn't counted.
- **Routing page:**
  - **Automatic handoff** (on by default) moves work to an AI with headroom when one hits its limit. **Avoid in advance at** (95% by default) skips AIs above it before a run starts.
  - **Subscription cap** (90% by default; off, 70 to 100): a goal asks before starting new work when its AI is above it. Ordinary runs don't ask.
  - **Wait for a limit that resets soon** (minutes, 0 to 30, default 0 which is off; it applies to an AI you picked yourself and needs automatic handoff on), **Daily budget** (off by default), and **Retry a temporary outage once** (on by default: a goal's work step or card that ends on a network, timeout or server error is retried once).
- **Saving (the default):** **Settings → Defaults → How much text is handed on → Lean** hands on half the recent conversation (to AIs that can read files), the research note as a file with a summary, and only the last stage's result in full (earlier ones cut to their first 300 and last 1,200 characters, with the middle left out). Whatever is cut is written to a file in the app's data folder and the path is in the prompt, so the agent can read it if it needs more. A goal's task cards and the criteria check get an earlier card's closing lines and the path of its full answer, in either profile. Two switches sit beside it: **Use light mode when lean** (off by default: when on, one-off read-only writing turns (two-option summaries, the lead's answers, small meetings) run in Claude's or Codex's light mode, except runs with connectors; light mode leaves out the CLI's own global instructions, plugins and hooks, and the agent can't read those back) and **Give skills by file path** (on by default: the agent gets each skill's name, one line and the path of its SKILL.md instead of the text; turn it off, or turn on **Include skill text as is** in an agent, if an AI doesn't read the file; not yet checked with every real CLI). With Lean the agent reads the cut text from files. In a check with real Claude Code (one task for each of the three cuts) it got everything right just like Normal and opened the files on its own (for the earlier conversation, the excerpt the app picks already held the answer); that is a small sample, and an answer given without reading the file can miss something. Normal also differs from before in a few ways: a goal's task cards get closing lines plus file paths, a stage result over 12,000 characters goes into a file, and skills go as a path list. A data folder from before 1.3.1 is switched to Lean once, at the first start; if you pick Normal after that, it stays. The skill path points to a copy of the skill folder in the data folder (the original is never opened to the CLI, so an agent can't change it).
- **Outside tools only when needed (the default):** agents on Claude start with only the connectors attached to them, which is faster and uses fewer tokens. If a job needs another tool connected to your Claude Code (mail, documents and so on), the agent asks and the app turns all of them on for that answer only. If a tool needs permission, the app shows what the agent wants to send and asks you first; naming a server registered in your Claude Code user settings turns them on from the start (connectors from your claude.ai account aren't recognized by name). **Turn off my hooks in agent runs** skips your Claude Code hooks only when no guard hook and no plugin is found. Both are in **Settings → Defaults**. Your own hooks can also check the environment variable `OFFICE_CREW_AGENT=1`.
- **Auto profiles:** Economy moves the model down a grade, Best uses the top grade.

**More detail**

- **Usage you can read and guard:** totals are shown as usage (new input + cache writes + output + cache reads ÷ 10) with the four parts beside them, each agent's cache hit rate, where a session's usage went by kind of work and by agent, and the fixed text each agent sends with every new conversation. A goal asks before starting new work when the AI that would do it is over a subscription cap (90% by default). How much text is handed on and the light-mode switch are under **Saving (the default)** above; a new data folder starts with Lean.
- **Automatic handoff:** when an AI hits its usage limit mid-task, another AI with headroom takes the same role and finishes from where it stopped. It receives the original request, everything written so far and a handoff note the server pulled from the tool log (tools used, files changed and the last commands; a command keeps only its program, well-known subcommands and plain file names, and its other arguments, where tokens and passwords usually sit, are left out), and is told to check the current state first. A CLI that hit its limit (Claude Code, Codex, Gemini CLI, Hermes) rests until the reset time in its usage data or, without that, the time stated in the error message (30 minutes when neither says). AIs that are resting, or above a usage threshold (95% by default), are avoided before a run starts. Turn it off, change the threshold or release a resting AI on the Routing board. The same switch covers an agent whose AI isn't installed or signed in: another connected AI that can do the role takes the turn, and the answer says so.

**Not covered:** limits are shown only for Claude and Codex. Gemini CLI cost is recorded as 0.

<a id="notify"></a>
## 19. Phone notifications

**Settings → Storage & performance → Phone notifications.**

- Turn on **Send approvals, finished work and failures to my phone**, pick where to send (**ntfy** or **Webhook**), enter the address and press **Send a test**.
- A notification goes out when a run starts waiting (approval, goal verdict, call cap, limit wait, subscription cap, a fork or another decision), finishes or fails. The same state of the same run is sent once.
- It contains only a status title (such as approval needed, finished, failed) and the team or agent name ("Office Crew" if there is none), never the session title or the conversation. A webhook body carries `title`, `message`, `status`, and the same text as both `text` (Slack) and `content` (Discord).
- **Desktop notifications** on the same tab show only while the window is in the background, and also cover agent questions.

**Not covered:** no email or SMS. Agent questions don't go to the phone. A failed send isn't retried. There is no field for an auth header.

<a id="skins"></a>
## 20. Skins

- **Settings → Display & language → Office skin:** Crew Workshop (default), Crew Village, Modern Office, Cozy Wood or Night City. The same tab has the theme (system, light, dark) and the UI language.
- **Customize village** replaces the house picture (resized to 256 px). **Create a skin from an image** opens the image skin editor: a floor picture (resized to 2048 px), up to 12 desks, the special spots and the character size. Images stay on your PC.
- An agent's look is set in the agent editor: a person, a creature or your own image.
- On a slow PC, set **Settings → Storage & performance → Office graphics quality** to Lite or Static, and turn on **Reduce motion** if animation bothers you.

**More detail**

- **Crew Workshop.** One scene for the step that is being worked on, with step pills on top. **Research:** a search bar shows what is being looked up, and what was read is pinned to a board. **Meeting:** the team sits at a table. The last thing said is in a speech bubble, three dots mean someone is writing, and the conclusion appears as a card. **Building:** everyone sits at a desk with a card that shows their state and their last three actions. A running command makes the card look like a terminal. **Checking:** the goal's criteria are a checklist. Each one reads "checking" while the check runs, the verdicts appear together when it ends, and a stamp appears when all of them pass. A band at the top says when the team waits for your answer, hit a limit or stopped on an error. Only real records are shown. Files and the paths in a command appear by name without their folders, the part of a web address after `?` is dropped, and anything shaped like a key or a token is replaced by dots. Click a person to open their details. A scene shows up to four people (three when checking, eight in a meeting); the others are counted as "+N".
- **Above the chat: the flow stage.** In the default split view the picture above the chat lays out the team's stages from left to right: who holds the work card, what each agent is doing (a shape and an icon, not just a color), a meeting's chair, opposer and speaker, a goal's criteria verdicts and returns, and a yellow gate where the run waits for you; the gate and the "your turn" pill take you to the box where you answer. Folded, it is one line with the stages and the pill. The **Large office** view (the building button at the top) fills the screen with the skin you chose. Make the picture above the chat taller by dragging its handle, and the workshop is drawn there too.
- **Crew Village** is an isometric village drawn in plain SVG, with no game engine. Every agent has a house. Idle agents stay inside (the windows light up), commute to the **office** when work starts and go home after they finish. Tools send them around the village: reading to the **library**, searching to the **lookout tower**, running commands to the **workshop**, planning and long thinking to the **plaza** fountain.
- **Readable when small:** when the picture is too small (too narrow or too low) to show the whole village at a readable size, it zooms to where the agents are working. Name tags show a status mark and the name (model, tokens and cost appear when you select the agent or point at its tag); the mark uses a shape as well as a color (thinking, tool, waiting for approval, error, done). A row of chips along the bottom gives each agent's name and state, with the ones that need you first. During a meeting the participants gather at the plaza (at the meeting room in the office skins).
- Characters raise a hand when they need approval, sweat on errors, carry documents when handing work to the next stage, and sub-agent helpers appear when an agent delegates. While a Claude agent's sub-agents work, its name tag and the flow stage show how many ("↳2").

<a id="trouble"></a>
## 21. Troubleshooting

**"Sign-in expired" or "not logged in".** When a Claude Code or Codex run on a subscription sign-in fails with a sign-in error, a hint in your UI language is put in front of the error and the original error follows it unchanged. The app checks that AI's install and sign-in status again (not more than once in 30 seconds per AI). Such a run isn't retried in a new conversation on the assumption that resuming broke, and isn't recorded as a repeated failure in project memory. An error the CLI only printed to its error output (stderr), not in its result, counts as a sign-in error only with a phrase the CLI itself writes (such as telling you to run `/login`). A line such as "401 Unauthorized" printed there by a connector (MCP server) doesn't add the hint, and retries and failure records work as usual.

- First, press **Log in** on that AI's row in **Settings → AI accounts**, press **Recheck**, then send again. For an extra ChatGPT account, press **Log in** on that account's row.
- To do it in a terminal yourself, run `claude auth login` for Claude Code or `codex login` for Codex. Both commands are in the official documentation: [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference), [Codex CLI reference](https://developers.openai.com/codex/cli/reference) (checked 2026-12-08).
- In API key mode and for other AIs the original error is shown unchanged. The texts that count as a sign-in error were taken from documentation and source, not seen from a real CLI.

**The port is already in use.** Office Crew doesn't move to another port. It prints that the port is in use, opens a window at that address (unless `--no-open`) and exits, assuming Office Crew is already running there. If another program uses the port, start with `--port <n>`.

**Windows has reserved the port.** Windows can set aside blocks of ports when it starts (Hyper-V, WSL and Docker do this), and the blocks change from one restart to the next. If the default `4317` is in one, Office Crew starts on `14317` instead (then `24317`, `34317`, `44317`, then any free port) and opens its window there. On Windows only one Office Crew runs per data folder, and it writes its port to `.port` there, so starting it again opens the window of the running one, even with another `--port`. Things tied to the address start fresh on another port: the window's own layout settings, and a room join command you copied earlier, which you copy again. A port you chose with `--port` is never changed; if it is reserved, Office Crew says so and stops.

**An agent goes in circles or stops responding.**

- **Treat a run as stalled after (minutes)** in Settings → Defaults (default 30, 0 turns it off, up to 1,440): a run with no output that long is stopped (up to four times longer while a tool is running). Hermes isn't watched.
- Repeating the same notice 10 times, or calling the same tool with the same input 20 times in a row, stops the run even when the stall check is off. Retry starts a new conversation.
- Then choose **Retry** or **Skip & continue**. Goals also stop before passing 40 CLI calls, and meetings have a usage limit.
- **Not covered:** two calls repeated in turn aren't caught.

**"Can't connect to the server".** Look at the terminal that started the server; there is no separate server log file. If you started it with the `.vbs`, see `launcher.log` in the data folder. CLIs left over after a crash are cleaned up on the next start.
