<div align="center">

<img src="public/icon.svg" width="96" alt="Office Crew logo">

# Office Crew

**Bring a session you started in Claude Code or Codex and let another AI carry it on. Run the AI CLIs you already use as one team, and watch them work in a live isometric office.**

English · [한국어](README.ko.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js ≥ 20](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](#-faq)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="Office Crew demo: in Crew Village the AI team leaves their houses, works at the office, waits for approval and goes home when done" width="900">
</p>

## 🚀 Quick start

**Desktop app (no Node.js needed):** download the installer from the [latest release](https://github.com/yw8837/office-crew/releases/latest): the `.exe` setup on Windows (x64), the `.dmg` on macOS (`arm64` for Apple silicon, `x64` for Intel), or the `.AppImage` / `.deb` on Linux (x64). Office Crew opens in its own window with a Start menu or Dock entry and, on Windows and Linux, a tray icon. You still install and sign in to the AI CLIs yourself.

- The installers aren't code-signed. On Windows, SmartScreen may show "Windows protected your PC": choose **More info → Run anyway**. On macOS, the first time, open **System Settings → Privacy & Security** and choose **Open Anyway** (older macOS: right-click the app → **Open**). If macOS says the app is damaged, check the download first (below), then run `xattr -dr com.apple.quarantine "/Applications/Office Crew.app"` in Terminal.
- The Windows installer lets you pick the install folder and installs for your user only (no administrator prompt). Keep the default folder or another one only you can write to: a folder other accounts on the PC can change (for example directly under a drive root) would let them change the app.
- **Linux:** prefer the `.deb`. The `.AppImage` runs from a new temporary path each time, so a room join command you copied stops working after a restart, and on Ubuntu 24.04 and later it may not start at all because of the system's sandbox rules. On desktops that hide tray icons (GNOME without an extension), start the app again to bring the window back, and quit from Settings → About. **macOS:** the app offers to move itself to Applications when started from Downloads or the disk image; say yes for the same reason.
- **Checking a download:** the release has `SHA256SUMS.txt`, and `gh attestation verify <file> --repo yw8837/office-crew` (GitHub CLI) confirms a file was built by this repository's release workflow. There is no auto-update: download the new installer for new versions, which is also how Electron (Chromium) security fixes arrive.
- The app uses the same data folder (`~/.office-crew`) and port (`4317`) as running from source. If Office Crew is already running on that port, the app opens a window onto it instead of starting a second copy.
- Closing the window keeps Office Crew running: open or quit it from the tray icon (Windows, Linux) or the Dock (macOS), or quit from Settings → About.
- Before this release only the Windows installer was installed and run by hand. The macOS and Linux builds come from CI and weren't opened on a real Mac or Linux desktop.

**Run from source:**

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

- **Per-agent routing:** provider, model, effort (the same levels each CLI offers: low, medium, high, extra high and max, plus ultra on Codex models that support it), permission (Read-only → Allow all), system prompt, skills, MCP connectors and avatar (a person, an original creature or your own image). → [guide](docs/guide/README.md#agents)
- **Model lists that match the CLI:** Claude shows versions the way Claude Code does, Codex lists every model in its own catalog, and the lists refresh every 30 minutes and whenever a CLI update is detected. → [guide](docs/guide/README.md#agents)
- **Auto-routing (default for new agents):** when a run starts, Office Crew picks a model and effort from the signed-in AIs by role and profile (economy, balanced, best), and routes reviews to a different AI than the builder whenever possible. → [guide](docs/guide/README.md#agents)
- **Routing board:** edit every agent's AI, model, effort and permission in one table. → [guide](docs/guide/README.md#agents)
- **Role notes:** each agent keeps short notes on what its role does and what you taught it. Anything from an agent or an outside source waits as a draft until you accept it. → [guide](docs/guide/README.md#notes)

| Agent editor | AI accounts and sign-in |
|---|---|
| ![Agent editor with provider, model, effort, permission, system prompt, skills and avatar](docs/screens/app-agent-editor.png) | ![Settings page listing each AI CLI with version, sign-in status and supported effort levels](docs/screens/app-accounts.png) |
| Provider, model, effort, permission, skills and avatar for each agent | Each CLI's version, sign-in status and supported effort levels |

### Teams, approvals and live intervention

- **Pipelines:** stages run in order, agents in the same stage run in parallel, and each stage's output is handed to the next one automatically. → [guide](docs/guide/README.md#teams)
- **Approval gates:** a stage can wait for you. Approve it, or request changes, which reruns the stage with your feedback attached. → [guide](docs/guide/README.md#teams)
- **Error gate:** when an agent fails, choose retry, skip or stop. → [guide](docs/guide/README.md#session)
- **Intervene while agents work:** steer a running agent (Claude receives the message inside the running process), queue a message for the next turn, pause and resume, stop, or skip a single agent. → [guide](docs/guide/README.md#session)
- **Real-time usage:** tokens per message, agent and session (estimated while streaming, exact once the turn ends), cost when the CLI reports it, and account limits (Claude 5-hour and weekly %, Codex weekly %). → [guide](docs/guide/README.md#usage)
- **Usage you can read and guard:** usage totals with their four parts, cache hit rates and where a session's usage went. A goal asks before new work when its AI is over a subscription cap (90% by default), and Lean, the default in a new data folder, hands on less text. → [guide](docs/guide/README.md#usage)
- **Needs you:** the top of the sidebar collects sessions that need you (approvals, decisions after an error, paused runs, failures and results you haven't opened yet). Click one to jump straight to it. Results and failures leave the list once opened; approvals, decisions and paused runs stay until handled. → [guide](docs/guide/README.md#feed)
- **Session feed:** one list of every session's finishes, questions and blocks, opened ones included. Running sessions stay on top; below them, the most recent first, with the title, what happened, the start of the latest message and when. → [guide](docs/guide/README.md#feed)
- **Evidence-based review:** review agents are told to judge only by evidence they checked themselves (files, command and test output) and to list anything they couldn't check. A review done by the same AI that built the result is flagged as weaker than a cross-check. → [guide](docs/guide/README.md#teams)
- **Meetings:** a stage with two or more agents can run as a meeting: everyone writes an opinion at once, then the others answer one at a time with the opposer first, and the chair writes the conclusion, the only part that goes to the next stage. → [guide](docs/guide/README.md#teams)
- **Stalled meetings and your decisions:** a three-round meeting with at least two people taking turns besides the chair and the opposer, whose positions don't change, concludes without another verdict (a switch turns this off), and when only you can decide, the chair asks you one question with choices. → [guide](docs/guide/README.md#teams)
- **Hire from the chat:** a short message such as "hire another research agent" shows a proposal card instead of starting a run; nothing is created until you press Hire. The request is recognized by word rules, not by an AI. → [guide](docs/guide/README.md#hire)
- **Team from a document:** attach a text document that says which AI, model and effort to use for which work and ask for a team (the request is recognized by word rules: the message has to end by asking to make a team); a proposal card appears, and nothing is created until you pick the permissions and press Create (permissions are never taken from the document). → [guide](docs/guide/README.md#teamdoc)
- **Ladder teams:** give agents a tier from 1 to 4. When a goal's task card has failed twice (or the number you set), the question that stops it offers to hand the card to a member of the next grade up; nothing moves up by itself. → [guide](docs/guide/README.md#teams)
- **To the goal:** with this switch on, the lead first turns your request into a goal card with checkable criteria, and the team starts only after you confirm or edit it. At the end another team member checks each criterion. Research and a meeting first, Cross-review, Split into task cards, the check before 40 AI calls, waiting for a usage limit and the report card are described in the guide. → [guide](docs/guide/README.md#goal)

| Team editor | Approval gate |
|---|---|
| ![Team editor with numbered stages, assigned agents and a per-stage approval toggle](docs/screens/app-team-editor.png) | ![Approval card asking to approve, request changes or stop, while characters in the office wait for approval](docs/screens/app-approval.png) |
| Stages, assigned agents, per-stage instructions and approval toggles | Approve and continue, request changes, or stop here |

### Keeps working, connects to more

- **Automatic handoff:** when an AI hits its usage limit mid-task, another AI with headroom takes the same role and finishes from where it stopped, with a handoff note the server pulled from the tool log. → [guide](docs/guide/README.md#usage)
- **Billing per AI:** run Claude Code and Codex on your subscription or on an official API key (pay as you go). In subscription mode a stray `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Claude) or `CODEX_API_KEY` in your environment is ignored, so you aren't billed by surprise. → [guide](docs/guide/README.md#login)
- **Several ChatGPT accounts:** add more ChatGPT accounts under Settings → AI accounts. Each one signs in to its own Codex folder and works as its own AI with its own usage limits, so when one account hits its limit, automatic handoff moves the work to the next one. → [guide](docs/guide/README.md#login)
- **ACP agents:** plug in any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com), such as Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose or Qwen Code. File reads and writes the agent asks Office Crew to do stay inside the work folder. → [guide](docs/guide/README.md#login)
- **Use a web browser:** a Claude or Codex agent can open pages, click, type and take screenshots through Microsoft's Playwright MCP server, in your installed Chrome or Edge with an app-only profile, a throwaway browser or the Aside AI browser. Claude Code and Codex were checked in the real browser on Windows; Edge, macOS, Linux and more are listed as unchecked in [decision 0034](docs/decisions/0034-browser-modes-real-profile-and-aside.md). → [guide](docs/guide/README.md#browser)
- **Rooms for outside agents:** agents Office Crew doesn't start, such as Claude Code or Codex in a terminal and editors that use MCP on this PC, can join a room, read and post, and take tasks you give them. Checked only with fake CLIs and a fake MCP client, not with a real one ([decision 0035](docs/decisions/0035-rooms-for-outside-agents.md)). → [guide](docs/guide/README.md#rooms)

| Routing board with automatic handoff | Import a Claude Code or Codex session |
|---|---|
| ![Routing board: every agent's AI, model, effort and permission in one table, with the automatic handoff switch](docs/screens/app-routing.png) | ![Import dialog listing Claude Code and Codex sessions grouped by project folder](docs/screens/app-import.png) |
| Auto or manual per agent, handoff on usage limits | Pick a past conversation and keep going |

### Project memory

- **Off by default** (Settings → Defaults). When it is on, finished conversations are kept on your PC word for word, one memory per work folder; sessions without a folder share one. → [guide](docs/guide/README.md#memory)
- When a run starts, the pieces related to the request are put in front of it with their source (date, session, who said it), up to a fixed number of characters (2,000 by default) however large the memory grows. Finding them uses no AI. If nothing related is found, the agent is told so. → [guide](docs/guide/README.md#memory)
- The **Memory** page lists what is stored for each folder and lets you search it. Finding works on shared words, not meaning. → [guide](docs/guide/README.md#memory)

### Schedules

- On the days and at the time you pick, a team (or a single agent) gets the same instruction and starts working on its own, in a new session each time or continuing one session. Schedules use this PC's clock and run while the app is open. → [guide](docs/guide/README.md#schedules)
- A time missed while the app was closed is skipped by default, or run once when the app opens if you turn that on. If the previous run hasn't finished, that time is skipped. Approval steps wait for you under Needs you. → [guide](docs/guide/README.md#schedules)

| Schedules | Skills |
|---|---|
| ![Schedules page with a weekday 9:00 news digest and a paused weekly blog draft, each with Run now and an on/off switch](docs/screens/app-schedules.png) | ![Skills page with Claude, Codex, shared and app skills and a filter by source](docs/screens/app-skills.png) |
| Days, time, team or agent, run now, on/off | Claude, Codex and shared skills in one list, filtered by source |

### The live office: Crew Village

- **Above the chat: the flow stage.** The default view lays out the team's stages from left to right: who holds the work card, what each agent is doing and a yellow gate where the run waits for you. Crew Village fills the screen in the **Large office** view. → [guide](docs/guide/README.md#skins)
- An isometric village drawn in plain SVG, with no game engine: idle agents stay home, commute to the **office** when work starts and walk to the **library**, the **lookout tower**, the **workshop** or the **plaza** depending on the tool they use. → [guide](docs/guide/README.md#skins)
- Characters raise a hand when they need approval, sweat on errors, carry documents when handing work to the next stage, and sub-agent helpers appear when an agent delegates. While a Claude agent's sub-agents work, its name tag and the flow stage show how many ("↳2"). → [guide](docs/guide/README.md#skins)
- **Readable when small:** when the picture is too small (too narrow or too low) to show the whole village at a readable size, it zooms to where the agents are working, and status marks use a shape as well as a color. → [guide](docs/guide/README.md#skins)
- **Make it yours:** each agent can be a person, an original creature or your own image (small pixel art stays crisp), and you can replace the house with your own picture. Images stay on your machine. The office skins (Modern, Cozy, Night) and a skin made from your own floor plan are still available. → [guide](docs/guide/README.md#skins)
- **Quality levels:** `full`, `lite` and `static` for low-end PCs. → [guide](docs/guide/README.md#skins)

| Status at a glance | Handoffs |
|---|---|
| ![Crew Village with English labels: agents reading in the library, searching at the lookout tower, waiting for approval and working at the office](docs/screens/office-lang-en.png) | ![Close-up of an agent carrying the build result to the next agent](docs/screens/office-handoff.png) |
| Reading, searching, using a tool, needs approval | An agent carries its result to the next stage |
| **Your own village** | **Pick a skin** |
| ![Crew Village with a tent image as the house and two agents shown as creatures](docs/screens/office-village-custom.png) | ![Display settings listing Crew Village, the office skins and Customize village](docs/screens/app-skins.png) |
| A tent as the house, two agents as creatures | Crew Village, the office skins and your own images |

### Desktop-app comfort

- Sessions with search and pinning, image paste (Ctrl+V), drag and drop, `@agent` mentions, `/skill` commands. → [guide](docs/guide/README.md#session)
- Markdown with copy buttons, resend and edit, export a chat to `.md`, dark mode. → [guide](docs/guide/README.md#session)
- **Skills** are found automatically in your Claude, Codex and shared (`~/.agents`) skill folders, **MCP connectors** are injected per agent, and **Plugins** bundle agents, teams, skills, connectors and skins into one JSON file. → [guide](docs/guide/README.md#agents)
- **Import and continue** existing Claude Code and Codex sessions without losing context. Claude continues on a fork, so the original history stays untouched; Gemini CLI and Hermes sessions can't be imported. → [guide](docs/guide/README.md#import)
- **Hand a session to another AI:** without any AI call, the new AI gets the recent conversation, parts of the earlier conversation picked for the request and, if it can read files, a file with the whole conversation. Opening the folder for Codex and Gemini CLI was checked against their command-line options and with stand-in CLIs in the tests, not with a real run. → [guide](docs/guide/README.md#import)
- **Right-click menu:** copy or quote a message or selected text, give an agent an instruction, open its settings or show its status. Text boxes keep the browser's own menu. → [guide](docs/guide/README.md#session)
- **Usage at a glance:** a small indicator in the bottom-right corner shows each AI's fullest limit window and today's tokens on every page except Usage. → [guide](docs/guide/README.md#usage)
- **Long chats stay light:** a long conversation draws its latest 40 messages, with a button to bring back earlier ones. → [guide](docs/guide/README.md#session)
- UI in Korean, English, Simplified Chinese and Japanese. → [guide](docs/guide/README.md#skins)

| Dark mode | Live usage while streaming |
|---|---|
| ![Dark mode in Crew Village after a finished run](docs/screens/app-dark.png) | ![Chat with a streaming answer, an estimated token count and per-stage progress](docs/screens/app-done.png) |
| Dark mode with a copyable code block | Token counts are estimated while streaming and replaced with real numbers at the end of the turn |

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
Office Crew is developed on Windows, and CI runs the test suite on Windows, Linux and macOS (Node.js 20 and 22). The desktop app is built for Windows x64, macOS (Apple silicon and Intel) and Linux x64. The app window uses Edge or Chrome and falls back to your default browser.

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
