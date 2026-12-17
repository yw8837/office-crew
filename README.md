<div align="center">

<img src="public/icon.svg" width="96" alt="Office Crew logo">

# Office Crew

**Bring a session you started in Claude Code or Codex and let another AI carry it on. Run the AI CLIs you already use as one team, and watch them work in a live isometric office.**

English · [한국어](README.ko.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js ≥ 20](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](#-faq)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="Office Crew demo: in Crew Village the AI team leaves their houses, works at the office, waits for approval and goes home when done" width="900">
</p>

Office Crew is a local workspace for running several AI agents together. It runs the **official CLIs you have installed and signed in to** (Claude Code, OpenAI Codex CLI, Gemini CLI, Nous Hermes Agent) and any ACP-compatible agent, plus OpenAI-compatible APIs and local models. You can import a conversation from Claude Code or Codex and hand it to a different AI, arrange the agents into a pipeline, and while they work watch each one move around an office and step in at any point.

## 💡 Why Office Crew

- **Carry a session over to another AI.** Import a conversation you had in Claude Code or Codex and let a different AI continue it. Without any AI call, the new AI gets the recent conversation and parts of the earlier conversation picked for your request (the very beginning and the messages that share words with it); an AI that can read files also gets a file with the whole conversation. A button (after one confirmation, because it is an AI call) has the AI that knows the session best write a handoff note for whoever takes over. The details and limits are under Features below.
- **Use the subscriptions you already have.** Office Crew launches the official CLIs on your machine with their existing sign-in. It never asks for or stores your passwords.
- **A team instead of a single chat box.** Each agent has its own model, effort level, permissions, skills and MCP connectors. Stages run in order, agents inside a stage run in parallel, and with auto-routing, reviews are cross-checked by a different AI than the one that did the build whenever possible.
- **See and steer every step.** The agents live in Crew Village: they stay home while idle, commute to the office when work starts, and walk to the library, the lookout tower, the workshop or the plaza depending on the tool they're using. They raise a hand when they need approval and sweat when something fails. You can redirect or skip any agent mid-run, pause the run before its next stage, or stop it. In the default view a flow stage above the chat shows where the work is and where it waits for you; the village is in the Large office view.
- **Light on resources.** Zero runtime dependencies, no build step, about 80 to 90 MB of RAM when idle (server only, empty data folder). The server listens on `127.0.0.1` only.
  - Measured on 2026-12-08 on Windows 11 with Node.js v25.9.0, server only with an empty data folder, as the process's resident memory (RSS): it went down from about 89 MB to about 79 MB. Other systems, Node.js versions and more data will differ.

## ✨ Features

### Agents and auto-routing

- **Per-agent routing:** provider, model, effort (the same levels each CLI offers: low, medium, high, extra high and max, plus ultra on Codex models that support it), permission (Read-only → Allow all), system prompt, skills, MCP connectors and avatar (a person, an original creature or your own image).
- **Model lists that match the CLI:** Claude shows versions the way Claude Code does (for example Opus 5.5, Fable 5.2, Sonnet 5.5, Haiku 5.5). The aliases always follow the latest model, and the version a run actually used is remembered. Codex lists every model in its own catalog, previous generations included, in Codex's order. Your CLI's default model and effort are marked, the lists refresh every 30 minutes and whenever a CLI update is detected, and auto-routing skips previous-generation models.
- **Auto-routing (default for new agents):** when a run starts, Office Crew picks a model and effort from the signed-in AIs it can route to (Claude Code, Codex, OpenAI-compatible APIs and local models, plus Gemini CLI for research). It decides by role (research, organize, analysis, build, review, writing) and profile (economy, balanced, best). Review agents are routed to a different AI than the builder whenever possible.
- **Routing board:** edit every agent's AI, model, effort and permission in one table.
- **Role notes:** each agent keeps short notes on what its role does and what you taught it. Write them in the agent editor, or select text in its answer and add it from the right-click menu; both count as your own items and go into its next runs at once (picked text is checked for common injection patterns first). Anything from an agent or an outside source waits as a draft until you accept it. A recent change can be undone, unless the same item changed again after it.

| Agent editor | AI accounts and sign-in |
|---|---|
| ![Agent editor with provider, model, effort, permission, system prompt, skills and avatar](docs/screens/app-agent-editor.png) | ![Settings page listing each AI CLI with version, sign-in status and supported effort levels](docs/screens/app-accounts.png) |
| Provider, model, effort, permission, skills and avatar for each agent | Each CLI's version, sign-in status and supported effort levels |

### Teams, approvals and live intervention

- **Pipelines:** stages run in order, agents in the same stage run in parallel, and each stage's output is handed to the next one automatically.
- **Approval gates:** a stage can wait for you. Approve it, or request changes, which reruns the stage with your feedback attached.
- **Error gate:** when an agent fails, choose retry, skip or stop.
- **Intervene while agents work:** steer a running agent (Claude receives the message inside the running process), queue a message for the next turn, pause and resume, stop, or skip a single agent.
- **Real-time usage:** tokens per message, agent and session (estimated while streaming, exact once the turn ends), cost when the CLI reports it, and account limits (Claude 5-hour and weekly %, Codex weekly %).
- **Usage you can read and guard:** totals are shown weighted (new input + cache writes + output + cache reads ÷ 10) with the four parts beside them, each agent's cache hit rate, where a session's usage went by kind of work and by agent, and the fixed text each agent sends with every new conversation. A goal asks before starting new work when the AI that would do it is over a subscription cap (90% by default), and a lean profile (off by default) hands on less text: half the recent conversation, the research note as a file with a summary, only the last stage's result in full, and an earlier task card's long result as a file with its end; it also runs one-off read-only writing turns (two-option summaries, the lead's answers, small meetings) in Claude's or Codex's light mode.
- **Needs you:** the top of the sidebar collects sessions that need you (approvals, decisions after an error, paused runs, failures and results you haven't opened yet). Click one to jump straight to it. Results and failures leave the list once opened; approvals, decisions and paused runs stay until handled.
- **Session feed:** one list of every session's finishes, questions and blocks, opened ones included. Running sessions stay on top; below them, the most recent first, with the title, what happened, the start of the latest message and when.
- **Evidence-based review:** review agents are told to judge only by evidence they checked themselves (files, command and test output) and to list anything they couldn't check. A review done by the same AI that built the result is flagged as weaker than a cross-check.
- **Meetings:** a stage with two or more agents can run as a meeting. In the first round everyone writes an opinion at the same time without seeing the others. From the second round the participants other than the chair speak one at a time, each answering what was said before; one of them is the opposer, looks for weaknesses and speaks first in each round. Between rounds the chair judges whether there is agreement, and if there is, the remaining rounds are skipped. At the end the chair writes the conclusion, and only that conclusion goes to the next stage. You set the rounds (1 to 3), the chair, the opposer (or Auto) and a usage limit, and you can end the meeting early. With three participants (the chair included), two rounds make six AI calls (3 opinions + 2 turns + 1 conclusion), and three rounds without agreement make nine (3 opinions + 2 turns + 1 verdict + 2 turns + 1 conclusion). A participant that lacks a fact that could change the conclusion can end its turn with a question instead of guessing; the team's research agent looks it up once (up to three times per meeting) and the following turns see its answer with sources. Each such question is one more AI call, and a team without a research agent can't do this.
- **Stalled meetings and your decisions:** in a three-round meeting with at least two people taking turns besides the chair and the opposer, when they keep their positions from one round to the next, the code skips the chair's verdict and the meeting concludes, keeping the remaining disagreement (a switch in the meeting settings turns this off; new meeting stages have two rounds, where it never happens). When something only you can decide blocks a meeting, the chair asks you one question with choices in the question box: at the conclusion of any meeting, or in a verdict between rounds (three-round meetings; goal meetings also after round 1). Your answer goes to the later steps as your decision. In a goal, a criteria check that fails the same criteria for the same reason again gets a line in the verdict box and the progress tab (with one automatic return, it already asked you at that point).
- **Hire from the chat:** a short message such as "hire another research agent" shows a proposal card instead of starting a run. Nothing is created until you press Hire. The new agent copies an existing agent with the same role (model, permission, instructions, skills and connectors) and can be added to that stage of the session's team, which changes the team for every session that uses it. The request is recognized by word rules, not by an AI, so a request worded another way can be missed.
- **Team from a document:** attach a text document (`.md` or `.txt`) that says which AI, model and effort to use for which work, and send a short request such as "set up a team from this doc". The team's lead reads it once and a team proposal card appears with each agent's AI, model and effort, the document's own wording and warnings where the code had to change something (an AI that isn't signed in, a model that isn't in the list). Nothing is created until you pick the permissions and press Create; permissions are never taken from the document. The request is recognized by word rules (the message has to end by asking to make a team). Only the text documents are read; pictures attached with them are not passed to the AI that writes the draft.
- **Ladder teams:** mark a team as a ladder (a team made from a document already is one) and give agents a tier from 1 to 4, a difficulty grade across the team (several AIs can share one). When a goal's task card has failed twice (or the number you set), the question that stops it also offers to hand the card to a member of the next grade up, naming its AI, model and effort (one on the same AI and one on another when the grade has both; members whose AI isn't signed in are left out). Nothing moves up by itself, and the new owner works on the card in a conversation of its own for that card with the previous owner's last answer as reference; its own conversation stays as it was.
- **To the goal:** with this switch on, the lead first turns your request into a goal card with checkable criteria, and the team starts only after you confirm or edit it. Before the team's stages it researches and meets: a research agent takes a quick look, the lead writes research questions, each question is looked up and the answers are collected in a research note, and the lead holds a short meeting over the note. Both steps run in new AI conversations, can be switched off on the card (the lead may suggest skipping them for a small goal), and their results reach the work only as reference. Research and meeting turns run read-only where the AI allows it (Claude, Codex, Gemini CLI, ACP agents), and the research note counts lines that look like instructions and lines without a source; lines that look like instructions are left out before an answer reaches the work stages. At the end another team member checks each criterion; what fails goes back to the last work stage once, and anything still open is your call (a goal also stops to ask before a stage that would pass 40 AI calls; a meeting stage counts all its turns, but retries and research during a meeting can still go over it). A team with nobody else to review ends without a verdict and asks you. You can also switch on **Cross-review** on the card (off by default, or on by default per team; one more call per check): a second team member, preferably one who doesn't do the work and is on another company's AI, checks as a red team at the same time without seeing the first reviewer's text, both read-only; the code merges the two verdicts, and only a criterion one of them fails without evidence in a checkable form (a file location, an http(s) address, a command in backticks, a long quote, an exit code; the code checks only that form, not whether the file or output is real) comes to you on a judgment card, where you fail it, pass it or put it on hold. If the app closes while a goal runs, nothing restarts by itself; **Continue** picks it up from the stage (or the question) where it was cut, without running the earlier stages again. Instead of the team's stages you can choose **Split into task cards** on the card: the lead plans 2 to 6 cards with owners, and the code runs the cards that don't need each other's results at the same time (never two cards of the same person, or that write the same files, at once); each card gets only the results of the cards it waits for. A criterion can say how to check it, the goal can list what must not change, an agent that can't meet the criteria can say it is blocked instead of forcing it, and the check shows problems outside the criteria as follow-ups that don't block. Before you confirm, the card shows a rough range of AI calls for the whole goal (not a forecast) and, when the app has already received them, the usage windows (5-hour, weekly and so on) of the AIs the team uses; after the goal it shows the actual number of calls. If a work stage or the criteria check stops at a usage limit and no other AI can take over, the goal waits: with a known reset time it can continue by itself after it (up to three times per goal), or you retry now, skip the stage (accept the check without a verdict) or stop. When the goal ends, a report card put together by the code (no AI call) lists the actual calls, each criterion's verdict, what you chose and what was never checked; a task card that says it changed files git shows unchanged gets a warning, and the report goes into project memory only if you add it. A work stage or card that ends with a temporary outage (network, timeout, 5xx, overload) runs once more by itself before you're asked, only when the failed try used nothing but tools that only read and git shows nothing in the work folder's repository changed; with project memory on, failures that keep coming back across goals reach the next goal's work as marked reference (listed and deletable on the Memory page); a goal's run can be exported as one JSON file with secrets and paths masked; and a **Flow map** tab in the right panel draws the goal's steps, cards and returns.

| Team editor | Approval gate |
|---|---|
| ![Team editor with numbered stages, assigned agents and a per-stage approval toggle](docs/screens/app-team-editor.png) | ![Approval card asking to approve, request changes or stop, while characters in the office wait for approval](docs/screens/app-approval.png) |
| Stages, assigned agents, per-stage instructions and approval toggles | Approve and continue, request changes, or stop here |

### Keeps working, connects to more

- **Automatic handoff:** when an AI hits its usage limit mid-task, another AI with headroom takes the same role and finishes from where it stopped. It receives the original request, everything written so far and a handoff note the server pulled from the tool log (tools used, files changed and the last commands; a command keeps only its program, well-known subcommands and plain file names, and its other arguments, where tokens and passwords usually sit, are left out), and is told to check the current state first. A CLI that hit its limit (Claude Code, Codex, Gemini CLI, Hermes) rests until the reset time in its usage data or, without that, the time stated in the error message (30 minutes when neither says). AIs that are resting, or above a usage threshold (95% by default), are avoided before a run starts. Turn it off, change the threshold or release a resting AI on the Routing board.
- **Billing per AI:** run Claude Code and Codex on your subscription or on an official API key (pay as you go). In subscription mode, a stray `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Claude) or `CODEX_API_KEY` in your environment is ignored, so you aren't billed by surprise. In API key mode with no key entered in the app, your environment's key or gateway token is used as is.
- **Several ChatGPT accounts:** add more ChatGPT accounts under Settings → AI accounts. Each one signs in to its own Codex folder and works as its own AI with its own usage limits, so when one account hits its limit, automatic handoff moves the work to the next one.
- **ACP agents:** plug in any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com), such as Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose or Qwen Code. Tool permission requests are answered by the agent's permission level. File reads and writes the agent asks Office Crew to do are limited to the work folder (reads also to attachments); the agent's own tools follow its own sandbox and your permission level.
- **Use a web browser:** turn it on for a Claude or Codex agent and it opens pages, clicks, types and takes screenshots through Microsoft's Playwright MCP server (started by your CLI with `npx`, pinned version, the tools that run arbitrary code removed). In Settings → Defaults you pick the browser: the Chrome or Edge installed on your PC with an app-only profile where you can sign in to sites beforehand (the default when one is found), the window-less throwaway browser, or the Aside AI browser (Allow all only). Nothing hides automation, so sites can still block it. When a sign-in or human check appears, the agent is told (not forced) to stop and ask you to sign in through Settings → Defaults → Open the browser to sign in, then ask it again. Runs nobody is watching (scheduled runs, and runs a timer started again after a usage limit, until you act in them) get the throwaway browser. Know this about the real browser: one profile is shared by every agent and session; its files (sign-in cookies, tokens) stay in the data folder, where an agent that can read files can read them (blocked for Claude's read tools, not for Codex); extensions installed in that profile run in the sign-in window; on macOS and Linux a sign-in made in that window may not carry over to agent runs (not checked); restarting the app forgets its own lock, so a still-open window is recognised by Chrome's lock file instead; two apps on one data folder don't see each other's lock. The screenshots show in a "Browser" tab next to the chat (not with Aside). In the real browser mode that tab also shows a live view while an agent on Allow file edits uses the browser; agents on Auto decide or Allow all, which can run commands without asking, don't get it (Settings → Defaults, [decision 0040](docs/decisions/0040-live-view-of-the-real-browser.md)). Checked with real CLIs on Windows: Claude Code and Codex open pages and take screenshots in the real browser, the request-detail tool is not offered, and Claude Code in the Aside mode sees only `exec` and `browser_profiles`; the rest (Edge, macOS, Linux, the sign-in window, Aside from Codex and more) is listed as unchecked in decision 0034 ([decision 0029](docs/decisions/0029-browser-tool-as-a-built-in-connector.md), [decision 0034](docs/decisions/0034-browser-modes-real-profile-and-aside.md)).
- **Rooms for outside agents:** agents Office Crew doesn't start, such as Claude Code or Codex in a terminal and editors that use MCP on this PC, can join a room, read and post, and take tasks you give them. In the **Rooms** page, add a participant and press **Copy join command**, then paste the copied MCP server entry into MCP settings that apply only to the folder that agent works in, not a settings file committed to a project (Office Crew never reads or changes another CLI's files; if the clipboard is blocked, the entry is shown once in a box to copy by hand). Don't put it in the user-wide settings of a CLI Office Crew also runs (Claude Code, Codex): the room tools could then attach to the app's own runs of that CLI. The app blocks them in its Claude runs (`--disallowedTools`) and, when the detected Codex is 0.172.0 or later, turns that server off in its Codex runs (`-c mcp_servers.<name>={command=…,enabled=false}`, checked only in the Codex source); neither was checked with a real CLI, and an older or unknown Codex version and other CLIs aren't blocked. It runs `office-crew room` with the participant's own join code in an environment variable, not on the command line; the code works only for that room and participant, the app keeps only its hash, each copy makes a new code and stops the one before, and **Disconnect** stops it at once. Outside agents can accept a task, ask you a question with choices and report a result; a report shows as "Reported (unverified)" and stays on the task, a task that has gone quiet only shows "No news for N min", and a report for an older attempt is refused. Every participant reads what is posted in a room, your answers included. App agents answer only when you press **Have it reply** or **Have it draft a task**: that one run uses read-only settings whatever their permission, without the app's connectors or browser, with Claude Code and Codex in their light mode, and with the posts given as material, not instructions. An AI the app can't run read-only isn't run, a reply that contains a join code in use, the app token or a secret from settings (API keys, the notification address, and secret-named environment and header values of 16 characters or more) isn't posted, and a draft becomes a task only when you confirm it. Read-only still lets an AI read files, so an outside post can try to get file contents into a reply, and whether MCP servers you added to your own CLI are really off wasn't checked. The app can't wake an outside agent (tell it yourself to check the room), cloud-only services can't join, and it was checked only with fake CLIs and a fake MCP client, not with a real one ([decision 0035](docs/decisions/0035-rooms-for-outside-agents.md)).

| Routing board with automatic handoff | Import a Claude Code or Codex session |
|---|---|
| ![Routing board: every agent's AI, model, effort and permission in one table, with the automatic handoff switch](docs/screens/app-routing.png) | ![Import dialog listing Claude Code and Codex sessions grouped by project folder](docs/screens/app-import.png) |
| Auto or manual per agent, handoff on usage limits | Pick a past conversation and keep going |

### Project memory

- **Off by default** (Settings → Defaults). When it is on, finished conversations are kept on your PC word for word, one memory per work folder; sessions without a folder share one.
- When a run starts, the pieces related to the request are put in front of it with their source (date, session, who said it), up to a fixed number of characters (2,000 by default) however large the memory grows. Finding them uses no AI. If nothing related is found, the agent is told so.
- The **Memory** page lists what is stored for each folder and lets you search it. Only text that shares words with the request can be found, so a question phrased in different words can miss. A conversation you had only with a local model (its replies and what you typed to it) is not handed to a cloud AI, either as memory or as earlier conversation. Messages you typed before this was added carry no such mark and still can be.

### Schedules

- On the days and at the time you pick, a team (or a single agent) gets the same instruction and starts working on its own, in a new session each time or continuing one session. Schedules use this PC's clock and run while the app is open.
- A time missed while the app was closed is skipped by default, or run once when the app opens if you turn that on. If the previous run hasn't finished, that time is skipped. Approval steps wait for you under Needs you.

| Schedules | Skills |
|---|---|
| ![Schedules page with a weekday 9:00 news digest and a paused weekly blog draft, each with Run now and an on/off switch](docs/screens/app-schedules.png) | ![Skills page with Claude, Codex, shared and app skills and a filter by source](docs/screens/app-skills.png) |
| Days, time, team or agent, run now, on/off | Claude, Codex and shared skills in one list, filtered by source |

### The live office: Crew Village

- **Above the chat: the flow stage.** In the default split view the picture above the chat lays out the team's stages from left to right: who holds the work card, what each agent is doing (a shape and an icon, not just a color), a meeting's chair, opposer and speaker, a goal's criteria verdicts and returns, and a yellow gate where the run waits for you; the gate and the "your turn" pill take you to the box where you answer. Folded, it is one line with the stages and the pill. Crew Village and the office skins fill the screen in the **Large office** view (the building button at the top).
- An isometric village drawn in plain SVG, with no game engine. Every agent has a house. Idle agents stay inside (the windows light up), commute to the **office** when work starts and go home after they finish. Tools send them around the village: reading to the **library**, searching to the **lookout tower**, running commands to the **workshop**, planning and long thinking to the **plaza** fountain.
- Characters raise a hand when they need approval, sweat on errors, carry documents when handing work to the next stage, and sub-agent helpers appear when an agent delegates. While a Claude agent's sub-agents work, its name tag and the flow stage show how many ("↳2").
- **Readable when small:** when the picture is too low to show the whole village at a readable size, it zooms to where the agents are working. Name tags show a status mark and the name (model, tokens and cost appear when you select the agent or point at its tag); the mark uses a shape as well as a color (thinking, tool, waiting for approval, error, done). A row of chips along the bottom gives each agent's name and state, with the ones that need you first. During a meeting the participants gather at the plaza (at the meeting room in the office skins).
- **Make it yours:** each agent can be a person, an original creature or your own image (small pixel art stays crisp), and you can replace the house with your own picture. Images stay on your machine. The office skins (Modern, Cozy, Night) and a skin made from your own floor plan are still available.
- **Quality levels:** `full`, `lite` and `static` for low-end PCs.

| Status at a glance | Handoffs |
|---|---|
| ![Crew Village with English labels: agents reading in the library, searching at the lookout tower, waiting for approval and working at the office](docs/screens/office-lang-en.png) | ![Close-up of an agent carrying the build result to the next agent](docs/screens/office-handoff.png) |
| Reading, searching, using a tool, needs approval | An agent carries its result to the next stage |
| **Your own village** | **Pick a skin** |
| ![Crew Village with a tent image as the house and two agents shown as creatures](docs/screens/office-village-custom.png) | ![Display settings listing Crew Village, the office skins and Customize village](docs/screens/app-skins.png) |
| A tent as the house, two agents as creatures | Crew Village, the office skins and your own images |

### Desktop-app comfort

- Sessions with search and pinning, image paste (Ctrl+V), drag and drop, `@agent` mentions, `/skill` commands.
- Markdown with copy buttons, resend and edit, export a chat to `.md`, dark mode.
- **Skills** are found automatically in your Claude, Codex and shared (`~/.agents`) skill folders. In the Korean UI their descriptions are shown in Korean (saved only on your PC; new ones can be translated by an agent you pick). When you pick an agent's skills, tabs show suggestions for its role, its own CLI's skills, the selected ones and everything, and a skill installed in several places is shown once. **MCP connectors** are injected per agent. **Plugins** bundle agents, teams, skills, connectors and skins into one JSON file you can import or export.
- **Import and continue** existing Claude Code and Codex sessions without losing context. Claude continues on a fork, so the original history stays untouched; if a session can't be resumed, the recent conversation is passed along instead. An import brings tool calls with their input and output, subagent records (folded under the message that started them), images and, if you switch it on, plain-text thinking, and you can tick several sessions of a project folder and import them at once, each as its own session. Messages beyond the latest 400 load with **Show N earlier messages**, and long tool output with **Show full input and output**. The file handed to another AI has all of this in order, inside fences marked as reference with secret-looking values masked, and lists the other sessions imported from the same folder. The original CLI's instruction files, hooks, connectors and skills aren't brought over, and Gemini CLI and Hermes sessions can't be imported.
- **Hand a session to another AI:** when a different AI takes over a session (for example Claude on an imported Codex session), it gets three things without any AI call: the recent conversation, parts of the earlier conversation picked for this request (the very beginning and the messages that share words with the request), and, if it can read files, a file with the whole conversation. The folder with that file is opened for Claude Code, Codex, Gemini CLI and ACP agents; Hermes gets the path only. API and local models cannot read files, so they get more picked parts instead. The answer shows what was handed over and whether the AI opened the file. The handoff button at the top of a session has the AI that knows the session best write a handoff note (one AI call), and any other AI that takes over gets that note first. In Settings → Defaults you can have the note written automatically before another AI takes over for the first time (off by default; one more AI call each time). With project memory on, an imported conversation is stored in memory too, including the part not shown on screen. What you said only to a local model is left out of everything handed to a cloud AI, and clearing a session stops its imported conversation from being handed over (what is already in project memory stays there). Opening the folder can also let that AI write to it. Picking works on shared words, not meaning, so a request phrased differently can miss an earlier decision; the note and the file cover that. Opening the folder for Codex and Gemini CLI was checked against their command-line options and with stand-in CLIs in the tests, not with a real run.
- **Right-click menu:** copy or quote a message or selected text, give an agent an instruction, open its settings or show its status. Text boxes keep the browser's own menu.
- **Usage at a glance:** a small indicator in the bottom-right corner shows each AI's fullest limit window and today's tokens on every page except Usage.
- **Long chats stay light:** a long conversation draws its latest 40 messages, with a button to bring back earlier ones.
- UI in Korean, English, Simplified Chinese and Japanese.

| Dark mode | Live usage while streaming |
|---|---|
| ![Dark mode in Crew Village after a finished run](docs/screens/app-dark.png) | ![Chat with a streaming answer, an estimated token count and per-stage progress](docs/screens/app-done.png) |
| Dark mode with a copyable code block | Token counts are estimated while streaming and replaced with real numbers at the end of the turn |

## 🚀 Quick start

**Requirements:** [Node.js](https://nodejs.org) 20 or newer, plus at least one AI to work with: an AI CLI you are signed in to, an API key or a local model (see Supported AIs below).

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

- The server starts at `http://127.0.0.1:4317` and opens an Edge/Chrome app window. If neither browser is found, it opens your default browser.
- **Windows:** you can also double-click `오피스크루 실행.cmd` ("Run Office Crew"), or `오피스크루 실행 (창 없이).vbs` to start it without a console window. Closing the app window doesn't stop Office Crew: an icon stays in the notification area (tray; it may be under the ^ hidden icons). Click it to open a new app window (it can't bring an already open window to the front), or right-click it → Quit Office Crew, which also removes the icon. You can also quit from Settings → About → Quit Office Crew.
- **First run:** new sessions use the **Default team** (research → organize → analysis → build). Check Settings → AI accounts first, so its agents have an AI to run on.
- Your data is stored in `~/.office-crew`.

| Option | Description |
|---|---|
| `--browser` | Open a normal browser tab instead of an app window |
| `--port <n>` | Server port (default `4317`) |
| `--home <dir>` | Data folder (default `~/.office-crew`) |
| `--no-open` | Start the server without opening a window |
| `--no-tray` | Windows: don't show the notification-area (tray) icon |

Pass options after `--`, for example `npm start -- --browser --port 5000`. The environment variables `OFFICE_CREW_PORT` (or `PORT`) and `OFFICE_CREW_HOME` change the defaults too.

> `npx office-crew` is coming soon. The package isn't on npm yet.

**User guide:** the [user guide](docs/guide/README.md) walks through every feature, including what doesn't work. A short version is in the app under **Help** at the bottom of the sidebar.

## 🤖 Supported AIs

| AI | How it connects | Install | Sign in |
|---|---|---|---|
| **Claude Code** | Official CLI, your subscription or an Anthropic API key | `npm i -g @anthropic-ai/claude-code` | Settings → AI accounts → **Log in** (opens a terminal, then run `/login`) |
| **OpenAI Codex CLI** | Official CLI, your ChatGPT account or an OpenAI API key | Codex CLI | `codex login` |
| **Gemini CLI** | Official CLI + Gemini API key | `npm i -g @google/gemini-cli` | Settings → API keys & local models → Gemini CLI key |
| **Nous Hermes Agent** | Official CLI | Hermes Agent | `hermes model` |
| **ACP agents** | Agent Client Protocol over stdio | Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code and others | Settings → API keys & local models → ACP agents (one-click presets) |
| **OpenAI-compatible APIs** | HTTPS API | none | Settings → API keys & local models: OpenAI, OpenRouter, Nous Portal, xAI, Gemini API |
| **Local models** | Local HTTP server | Ollama, LM Studio, llama.cpp, vLLM or Jan | None. Detected automatically while the server runs; custom URLs can be added in Settings |

Settings → **AI accounts** shows each CLI's install status, version, signed-in account and supported effort levels.

## 🧭 How it works

```mermaid
flowchart LR
  UI["App window<br/>Preact + htm · SVG office"] <-->|"REST + SSE (token)"| S["Local server<br/>127.0.0.1 · Node.js built-ins"]
  S <-->|"args / stdin → stdout"| C["Official CLIs<br/>claude · codex · gemini · hermes"]
  S <-->|"ACP (JSON-RPC)"| P["ACP agents<br/>gemini --acp · hermes acp · opencode · goose"]
  S <-->|HTTPS| A["OpenAI-compatible APIs"]
  S <-->|"HTTP on localhost"| L["Local models<br/>Ollama · LM Studio · llama.cpp · vLLM · Jan"]
  S --- D[("~/.office-crew<br/>JSON files")]
```

1. You send a message to an agent or a team.
2. The orchestrator runs the stages. Each agent is a CLI process or API call with its own model, effort, permission, skills and connectors.
3. Streamed output becomes chat messages, tool blocks, usage numbers and office animations over Server-Sent Events.
4. For CLIs that can resume (Claude Code, Codex), each agent's session ID is saved and the next turn continues the same conversation. For the others, recent messages are added to the prompt.

Design details and the provider adapter contract are in [docs/DESIGN.md](docs/DESIGN.md) (Korean).

## ⚖️ How it compares

These are broad categories, not specific products. Many good tools exist in each, so pick what fits your workflow.

| | **Office Crew** | Single-CLI GUIs | Visual workflow builders | Multi-model chat UIs |
|---|---|---|---|---|
| Runs your signed-in official CLIs | ✅ | One CLI | Usually API keys | Usually API keys |
| Mix vendors in one run | ✅ | Usually one vendor | Often | Varies |
| Staged teams with parallel agents | ✅ | Rarely | Core strength | Rarely |
| Approval gates and mid-run steering | ✅ | Varies | Varies | Limited |
| Per-agent model, effort and permission | ✅ | Per session | Per node | Per chat |
| Live view of what each agent is doing | ✅ Animated office | Terminal or log view | Node graph | Chat transcript |
| Local models | ✅ | Varies | Often | Often |
| Runtime dependencies | 0 | Varies | Varies | Varies |

## 📜 Using your accounts

Office Crew is built to stay inside each provider's rules. In short:

- **Official tools, unmodified.** Office Crew starts the CLIs you installed as separate processes, the same way you would from a terminal. It doesn't patch or impersonate them.
- **Your sign-in stays with the CLI.** Office Crew never reads, copies, stores or relays CLI sign-in tokens (such as `~/.claude/.credentials.json` or `~/.codex/auth.json`). From `~/.claude.json`, only the MCP server list is used. Signing in always happens in the vendor's own CLI, in a terminal window (Office Crew can open one for you).
- **One person, one computer.** A subscription sign-in is for your own use on your own machine. Don't share an account through Office Crew or offer it as a service to other people.
- **Products, teams and unattended runs use API keys.** If you build something for others, use it at work or run it unattended, switch Claude Code and Codex to **API key** billing (Settings → AI accounts → Billing). Anthropic asks third-party products not to offer claude.ai sign-in or subscription limits unless approved, and OpenAI recommends API keys for programmatic Codex use.
- **Google:** personal Google sign-in for Gemini CLI (Gemini Code Assist for individuals) ended on 2026-06-18 (paid API keys still work), so Office Crew uses a Gemini API key. Antigravity CLI can be added as an ACP agent (Settings → API keys & local models → ACP agents): Office Crew starts the unmodified `agy acp` with the sign-in you did in that CLI, which its terms allow; it never uses the sign-in token itself. It runs with Read-only or Default (both run read-only, in that CLI's plan mode), Auto decide or Allow all, not with Allow file edits, because that CLI writes files outside the work folder without asking. In plan mode that CLI can only read one file at a time and can't list a folder, so a read-only run gets the names of the work folder's files in its prompt (names only, no contents; dot files, `node_modules` and key files are left out). Those names go to Google with the prompt; a room's one-off run doesn't get them.
- **Hermes:** if you choose Anthropic as Hermes' provider, Hermes can reuse Claude Code's sign-in token. Give Hermes an Anthropic API key or another provider instead.
- Office Crew isn't affiliated with Anthropic, OpenAI, Google or Nous Research.

Terms change, and this summary isn't legal advice. Check each provider's current terms before relying on it.

## 🔒 Security and privacy

- **Local only.** The server binds to `127.0.0.1`, rejects requests whose `Host` or `Origin` isn't the app itself (which blocks DNS rebinding and cross-site calls), and requires a per-install token on every API call. The one exception is the room-only path for outside agents, which takes only a room join code and does only that room's tools.
- **Safe rendering.** Agent output is escaped before markdown rendering, so HTML and scripts in a response never execute.
- **No passwords.** The CLIs keep their own sign-in. API keys are stored only in your data folder (`settings.json`) and shown masked (last 4 characters). Connector and ACP values whose names look secret (token, key, secret, password and similar) are masked the same way.
- **No telemetry.** The server's only outbound requests go to the API endpoints you configure and to local model servers. The one exception is optional and off by default: "Public model scores and prices" on the Routing screen can download OpenRouter's public model list and the LMArena leaderboard (from Hugging Face) once a day, sending no key, cookie or data of yours, only the request itself (your IP address and the time); its other mode adds no request and reuses the model list your OpenRouter key already fetches ([decision 0053](docs/decisions/0053-public-model-scores-opt-in.md)). The CLIs talk to their own providers as they normally do.
- **Permissions matter.** "Allow all", and "Auto decide" for Gemini CLI and ACP agents, let an agent run commands without asking, so use them only in folders you trust.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## ❓ FAQ

**Is this allowed by the AI providers' terms?**
Office Crew doesn't sign in for you, proxy your account or share credentials. It starts the official CLI you installed and signed in to, on your own machine, the same way you would from a terminal. You're still responsible for following each service's terms, including any rules on automation or third-party tools. For organizational or commercial use, API keys are the safer route. See [Using your accounts](#-using-your-accounts) for the rules Office Crew follows. Office Crew isn't affiliated with Anthropic, OpenAI, Google or Nous Research.

**What does it cost?**
Office Crew itself is free under the AGPL. Each provider counts usage against your subscription or API key exactly as if you used its CLI directly. The usage panel shows tokens and account limits as you go, and the **economy** routing profile picks cheaper models.

**Can I use it offline or with local models only?**
Yes. Ollama, LM Studio, llama.cpp, vLLM and Jan are detected automatically while they run, and the UI ships with its own copies of Preact and htm, so nothing loads from a CDN.

**Do I need every CLI?**
No. Install any subset. Auto-routing only considers AIs you're signed in to.

**Which operating systems are supported?**
Office Crew is developed on Windows, and CI runs the test suite on Windows, Linux and macOS (Node.js 20 and 22). The app window uses Edge or Chrome and falls back to your default browser.

## 🗺️ Roadmap

- [ ] npm release and `npx office-crew`
- [ ] More providers
- [ ] Team templates gallery
- [ ] Mobile companion

Ideas and votes are welcome in [Issues](https://github.com/yw8837/office-crew/issues).

## 🤝 Contributing

Bug reports, provider adapters, skins and translations are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The test suite uses fake CLIs, so `npm test` uses no AI quota.

```bash
npm test
```

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Release notes are in [CHANGELOG.md](CHANGELOG.md).

## 📄 License

Office Crew is **dual-licensed**:

- [GNU AGPL-3.0-only](LICENSE) for personal use, study, research, internal tools and AGPL-compliant open source (free).
- A **commercial license** for closed-source products, hosted services that don't publish their modified source, or other terms. See [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).

Bundled third-party code (Preact, MIT; htm, Apache-2.0) is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Product names are trademarks of their respective owners.

## ⭐ Star history

[![Star History Chart](https://api.star-history.com/svg?repos=yw8837/office-crew&type=Date)](https://star-history.com/#yw8837/office-crew&Date)
