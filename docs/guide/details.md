# Office Crew: details

[English](details.md) · [한국어](details.ko.md) · [简体中文](details.zh-CN.md) · [日本語](details.ja.md)

What the [README](../../README.md) leaves out: installer notes, options, the full feature list, account rules and security. How to use each feature is in the [user guide](README.md).

## Install and options

**Desktop app (no Node.js needed):** download the installer from the [latest release](https://github.com/yw8837/office-crew/releases/latest): the `.exe` setup on Windows (x64), the `.dmg` on macOS (`arm64` for Apple silicon, `x64` for Intel), or the `.AppImage` / `.deb` on Linux (x64). Office Crew opens in its own window with a Start menu or Dock entry and, on Windows and Linux, a tray icon. You still install and sign in to the AI CLIs yourself.

- The installers aren't code-signed. On Windows, SmartScreen may show "Windows protected your PC": choose **More info → Run anyway**. On macOS, the first time, open **System Settings → Privacy & Security** and choose **Open Anyway** (older macOS: right-click the app → **Open**). If macOS says the app is damaged, check the download first (below), then run `xattr -dr com.apple.quarantine "/Applications/Office Crew.app"` in Terminal.
- The Windows installer lets you pick the install folder and installs for your user only (no administrator prompt). Keep the default folder or another one only you can write to: a folder other accounts on the PC can change (for example directly under a drive root) would let them change the app.
- **Linux:** prefer the `.deb`. The `.AppImage` runs from a new temporary path each time, so a room join command you copied stops working after a restart, and on Ubuntu 24.04 and later it may not start at all because of the system's sandbox rules. On desktops that hide tray icons (GNOME without an extension), start the app again to bring the window back, and quit from Settings → About. **macOS:** the app offers to move itself to Applications when started from Downloads or the disk image; say yes for the same reason.
- **Checking a download:** the release has `SHA256SUMS.txt`, and `gh attestation verify <file> --repo yw8837/office-crew` (GitHub CLI) confirms a file was built by this repository's release workflow. There is no auto-update: download the new installer for new versions, which is also how Electron (Chromium) security fixes arrive.
- The app uses the same data folder (`~/.office-crew`) and port (`4317`) as running from source. If Office Crew is already running on that port, the app opens a window onto it instead of starting a second copy. If Windows has reserved that port, it starts on another one.
- Closing the window keeps Office Crew running: open or quit it from the tray icon (Windows, Linux) or the Dock (macOS), or quit from Settings → About.
- Before this release only the Windows installer was installed and run by hand. The macOS and Linux builds come from CI and weren't opened on a real Mac or Linux desktop.

**Run from source:**

**Requirements:** [Node.js](https://nodejs.org) 20 or newer, plus at least one AI to work with: an AI CLI you are signed in to, an API key or a local model (see [Supported AIs](../../README.md#supported-ais)).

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

## All features

### Agents and auto-routing

- **Per-agent routing:** provider, model, effort (the same levels each CLI offers: low, medium, high, extra high and max, plus ultra on Codex models that support it), permission (Read-only → Allow all), system prompt, skills, MCP connectors and avatar (a person, an original creature or your own image). → [guide](README.md#agents)
- **Model lists that match the CLI:** Claude shows versions the way Claude Code does, Codex lists every model in its own catalog, and the lists refresh every 30 minutes and whenever a CLI update is detected. → [guide](README.md#agents)
- **Auto-routing (default for new agents):** when a run starts, Office Crew picks a model and effort from the signed-in AIs by role and profile (economy, balanced, best), and routes reviews to a different AI than the builder whenever possible. → [guide](README.md#agents)
- **Routing board:** edit every agent's AI, model, effort and permission in one table. → [guide](README.md#agents)
- **Role notes:** each agent keeps short notes on what its role does and what you taught it. Anything from an agent or an outside source waits as a draft until you accept it. → [guide](README.md#notes)

| Agent editor | AI accounts and sign-in |
|---|---|
| ![Agent editor with provider, model, effort, permission, system prompt, skills and avatar](../screens/app-agent-editor.png) | ![Settings page listing each AI CLI with version, sign-in status and supported effort levels](../screens/app-accounts.png) |
| Provider, model, effort, permission, skills and avatar for each agent | Each CLI's version, sign-in status and supported effort levels |

### Teams, approvals and live intervention

- **Pipelines:** stages run in order, agents in the same stage run in parallel, and each stage's output is handed to the next one automatically. → [guide](README.md#teams)
- **Approval gates:** a stage can wait for you. Approve it, or request changes, which reruns the stage with your feedback attached. → [guide](README.md#teams)
- **Error gate:** when an agent fails, choose retry, skip or stop. → [guide](README.md#session)
- **Intervene while agents work:** steer a running agent (Claude receives the message inside the running process), queue a message for the next turn, pause and resume, stop, or skip a single agent. → [guide](README.md#session)
- **Real-time usage:** tokens per message, agent and session (estimated while streaming, exact once the turn ends), cost when the CLI reports it, and account limits (Claude 5-hour and weekly %, Codex weekly %). → [guide](README.md#usage)
- **Pick the expert:** a switch in the message box, or `@auto` before one message, sends it to the one agent that fits best. Plain rules choose, with no AI call. Off by default: on 70 requests the rules had never seen, the right role was picked 74% of the time.
- **Outside tools when needed:** agents on Claude start with only their own connectors. If a job needs another tool from your Claude Code, the agent asks and gets it for that answer. If the tool needs permission, the app shows what the agent wants to send and asks you first. You can change this in Settings → Defaults.
- **Usage you can read and guard:** usage totals with their four parts, cache hit rates and where a session's usage went. A goal asks before new work when its AI is over a subscription cap (90% by default), and Lean, the default since 1.3.1, hands on less text. → [guide](README.md#usage)
- **Needs you:** the top of the sidebar collects sessions that need you (approvals, decisions after an error, paused runs, failures and results you haven't opened yet). Click one to jump straight to it. Results and failures leave the list once opened; approvals, decisions and paused runs stay until handled. → [guide](README.md#feed)
- **Session feed:** one list of every session's finishes, questions and blocks, opened ones included. Running sessions stay on top; below them, the most recent first, with the title, what happened, the start of the latest message and when. → [guide](README.md#feed)
- **Evidence-based review:** review agents are told to judge only by evidence they checked themselves (files, command and test output) and to list anything they couldn't check. A review done by the same AI that built the result is flagged as weaker than a cross-check. → [guide](README.md#teams)
- **Meetings:** a stage with two or more agents can run as a meeting: everyone writes an opinion at once, then the others answer one at a time with the opposer first, and the chair writes the conclusion, the only part that goes to the next stage. → [guide](README.md#teams)
- **Stalled meetings and your decisions:** a three-round meeting with at least two people taking turns besides the chair and the opposer, whose positions don't change, concludes without another verdict (a switch turns this off), and when only you can decide, the chair asks you one question with choices. → [guide](README.md#teams)
- **Hire from the chat:** a short message such as "hire another research agent" shows a proposal card instead of starting a run; nothing is created until you press Hire. The request is recognized by word rules, not by an AI. → [guide](README.md#hire)
- **Team from a document:** attach a text document that says which AI, model and effort to use for which work and ask for a team (the request is recognized by word rules: the message has to end by asking to make a team); a proposal card appears, and nothing is created until you pick the permissions and press Create (permissions are never taken from the document). → [guide](README.md#teamdoc)
- **Ladder teams:** give agents a tier from 1 to 4. When a goal's task card has failed twice (or the number you set), the question that stops it offers to hand the card to a member of the next grade up; nothing moves up by itself. → [guide](README.md#teams)
- **To the goal:** with this switch on, the lead first turns your request into a goal card with checkable criteria, and the team starts only after you confirm or edit it. At the end another team member checks each criterion. Research and a meeting first, Cross-review, Split into task cards, the check before 40 AI calls, waiting for a usage limit and the report card are described in the guide. → [guide](README.md#goal)
- **Keep working (∞):** confirm the first goal, and the team finds the next thing to do each time one ends. When something only needs time, it rests without calling any AI and checks again. Off by default; it stops at the caps on the goal card. → [guide](README.md#goal)

| Team editor | Approval gate |
|---|---|
| ![Team editor with numbered stages, assigned agents and a per-stage approval toggle](../screens/app-team-editor.png) | ![Approval card asking to approve, request changes or stop, while characters in the office wait for approval](../screens/app-approval.png) |
| Stages, assigned agents, per-stage instructions and approval toggles | Approve and continue, request changes, or stop here |

### Keeps working, connects to more

- **Automatic handoff:** when an AI hits its usage limit mid-task, another AI with headroom takes the same role and finishes from where it stopped, with a handoff note the server pulled from the tool log. → [guide](README.md#usage)
- **Billing per AI:** run Claude Code and Codex on your subscription or on an official API key (pay as you go). In subscription mode a stray `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Claude) or `CODEX_API_KEY` in your environment is ignored, so you aren't billed by surprise. → [guide](README.md#login)
- **Several ChatGPT accounts:** add more ChatGPT accounts under Settings → AI accounts. Each one signs in to its own Codex folder and works as its own AI with its own usage limits, so when one account hits its limit, automatic handoff moves the work to the next one. → [guide](README.md#login)
- **ACP agents:** plug in any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com), such as Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code, Muse Code or OpenClaw. File reads and writes the agent asks Office Crew to do stay inside the work folder. → [guide](README.md#login)
- **Use a web browser:** a Claude or Codex agent can open pages, click, type and take screenshots through Microsoft's Playwright MCP server, in your installed Chrome or Edge with an app-only profile, a throwaway browser or the Aside AI browser. Claude Code and Codex were checked in the real browser on Windows; Edge, macOS, Linux and more are listed as unchecked in [decision 0034](../decisions/0034-browser-modes-real-profile-and-aside.md). → [guide](README.md#browser)
- **Rooms for outside agents:** agents Office Crew doesn't start, such as Claude Code or Codex in a terminal and editors that use MCP on this PC, can join a room, read and post, and take tasks you give them. Checked only with fake CLIs and a fake MCP client, not with a real one ([decision 0035](../decisions/0035-rooms-for-outside-agents.md)). → [guide](README.md#rooms)

| Routing board with automatic handoff | Import a Claude Code or Codex session |
|---|---|
| ![Routing board: every agent's AI, model, effort and permission in one table, with the automatic handoff switch](../screens/app-routing.png) | ![Import dialog listing Claude Code and Codex sessions grouped by project folder](../screens/app-import.png) |
| Auto or manual per agent, handoff on usage limits | Pick a past conversation and keep going |

### Project memory

- **Off by default** (Settings → Defaults). When it is on, finished conversations are kept on your PC word for word, one memory per work folder; sessions without a folder share one. → [guide](README.md#memory)
- When a run starts, the pieces related to the request are put in front of it with their source (date, session, who said it), up to a fixed number of characters (2,000 by default) however large the memory grows. Finding them uses no AI. If nothing related is found, the agent is told so. → [guide](README.md#memory)
- The **Memory** page lists what is stored for each folder and lets you search it. Finding works on shared words, not meaning. → [guide](README.md#memory)

### Notion mailbox

- An AI assistant on your phone that can write to Notion (Pickle, for example), or you, adds a row to a Notion table; the team on this PC does the task and writes the answer in that row. You read each task and press start, unless you choose automatic start (read-only, no web search, up to 10 a day). Checking costs no AI usage. Connect it with **Sign in with Notion**, or with a token you make yourself to limit it to one page. → [guide](README.md#mailbox)

### Schedules

- On the days and at the time you pick, a team (or a single agent) gets the same instruction and starts working on its own, in a new session each time or continuing one session. Schedules use this PC's clock and run while the app is open. → [guide](README.md#schedules)
- A time missed while the app was closed is skipped by default, or run once when the app opens if you turn that on. If the previous run hasn't finished, that time is skipped. Approval steps wait for you under Needs you. → [guide](README.md#schedules)

| Schedules | Skills |
|---|---|
| ![Schedules page with a weekday 9:00 news digest and a paused weekly blog draft, each with Run now and an on/off switch](../screens/app-schedules.png) | ![Skills page with Claude, Codex, shared and app skills and a filter by source](../screens/app-skills.png) |
| Days, time, team or agent, run now, on/off | Claude, Codex and shared skills in one list, filtered by source |

### The live office: Crew Workshop and Crew Village

- **Above the chat: the flow stage.** The default view lays out the team's stages from left to right: who holds the work card, what each agent is doing and a yellow gate where the run waits for you. The skin you chose fills the screen in the **Large office** view. → [guide](README.md#skins)
- **Crew Workshop (default):** one scene for the step that is being worked on: research (what is being looked up, what was read), a meeting (who is writing, what was just said), building (each person's last actions) and checking (the criteria as a checklist, with the verdicts when the check ends). Only real records are shown. → [guide](README.md#skins)
- **Crew Village:** an isometric village drawn in plain SVG, with no game engine: idle agents stay home, commute to the **office** when work starts and walk to the **library**, the **lookout tower**, the **workshop** or the **plaza** depending on the tool they use. → [guide](README.md#skins)
- Characters raise a hand when they need approval, sweat on errors, carry documents when handing work to the next stage, and sub-agent helpers appear when an agent delegates. While a Claude agent's sub-agents work, its name tag and the flow stage show how many ("↳2"). → [guide](README.md#skins)
- **Readable when small:** when the picture is too small (too narrow or too low) to show the whole village at a readable size, it zooms to where the agents are working, and status marks use a shape as well as a color. → [guide](README.md#skins)
- **Make it yours:** each agent can be a person, an original creature or your own image (small pixel art stays crisp), and you can replace the house with your own picture. Images stay on your machine. The office skins (Modern, Cozy, Night) and a skin made from your own floor plan are still available. → [guide](README.md#skins)
- **Quality levels:** `full`, `lite` and `static` for low-end PCs. → [guide](README.md#skins)

| Status at a glance | Handoffs |
|---|---|
| ![Crew Village with English labels: agents reading in the library, searching at the lookout tower, waiting for approval and working at the office](../screens/office-lang-en.png) | ![Close-up of an agent carrying the build result to the next agent](../screens/office-handoff.png) |
| Reading, searching, using a tool, needs approval | An agent carries its result to the next stage |
| **Your own village** | **Pick a skin** |
| ![Crew Village with a tent image as the house and two agents shown as creatures](../screens/office-village-custom.png) | ![Display settings listing Crew Village, the office skins and Customize village](../screens/app-skins.png) |
| A tent as the house, two agents as creatures | Crew Workshop, Crew Village, the office skins and your own images |

### Desktop-app comfort

- Sessions with search and pinning, image paste (Ctrl+V), drag and drop, `@agent` mentions, `/skill` commands. → [guide](README.md#session)
- Markdown with copy buttons, resend and edit, export a chat to `.md`, dark mode. → [guide](README.md#session)
- **Skills** are found automatically in your Claude, Codex and shared (`~/.agents`) skill folders, **MCP connectors** are injected per agent, and **Plugins** bundle agents, teams, skills, connectors and skins into one JSON file. → [guide](README.md#agents)
- **Import and continue** existing Claude Code and Codex sessions without losing context. Claude continues on a fork, so the original history stays untouched; Gemini CLI and Hermes sessions can't be imported. → [guide](README.md#import)
- **Hand a session to another AI:** without any AI call, the new AI gets the recent conversation, parts of the earlier conversation picked for the request and, if it can read files, a file with the whole conversation. Opening the folder for Codex and Gemini CLI was checked against their command-line options and with stand-in CLIs in the tests, not with a real run. → [guide](README.md#import)
- **Right-click menu:** copy or quote a message or selected text, give an agent an instruction, open its settings or show its status. Text boxes keep the browser's own menu. → [guide](README.md#session)
- **Usage at a glance:** a small indicator in the bottom-right corner shows each AI's fullest limit window and today's tokens on every page except Usage. → [guide](README.md#usage)
- **Long chats stay light:** a long conversation draws its latest 40 messages, with a button to bring back earlier ones. → [guide](README.md#session)
- UI in Korean, English, Simplified Chinese and Japanese. → [guide](README.md#skins)

| Dark mode | Live usage while streaming |
|---|---|
| ![Dark mode in Crew Village after a finished run](../screens/app-dark.png) | ![Chat with a streaming answer, an estimated token count and per-stage progress](../screens/app-done.png) |
| Dark mode with a copyable code block | Token counts are estimated while streaming and replaced with real numbers at the end of the turn |

## Account rules

Office Crew is built to stay inside each provider's rules. In short:

- **Official tools, unmodified.** Office Crew starts the CLIs you installed as separate processes, the same way you would from a terminal. It doesn't patch or impersonate them.
- **Your sign-in stays with the CLI.** Office Crew never reads, copies, stores or relays CLI sign-in tokens (such as `~/.claude/.credentials.json` or `~/.codex/auth.json`). From `~/.claude.json`, only the MCP server list is used. Signing in always happens in the vendor's own CLI, in a terminal window (Office Crew can open one for you).
- **One person, one computer.** A subscription sign-in is for your own use on your own machine. Don't share an account through Office Crew or offer it as a service to other people.
- **Products, teams and unattended runs use API keys.** If you build something for others, use it at work or run it unattended, switch Claude Code and Codex to **API key** billing (Settings → AI accounts → Billing). Anthropic asks third-party products not to offer claude.ai sign-in or subscription limits unless approved, and OpenAI recommends API keys for programmatic Codex use.
- **Google:** personal Google sign-in for Gemini CLI (Gemini Code Assist for individuals) ended on 2026-06-18 (paid API keys still work), so Office Crew uses a Gemini API key. Antigravity CLI can be added as an ACP agent (Settings → API keys & local models → ACP agents): Office Crew starts the unmodified `agy acp` with the sign-in you did in that CLI, which its terms allow; it never uses the sign-in token itself. It runs with Read-only or Default (both run read-only, in that CLI's plan mode), Auto decide or Allow all, not with Allow file edits, because that CLI writes files outside the work folder without asking. In plan mode that CLI can only read one file at a time and can't list a folder, so a read-only run gets the names of the work folder's files in its prompt (names only, no contents; dot files, `node_modules` and key files are left out). Those names go to Google with the prompt; a room's one-off run doesn't get them.
- **Hermes:** if you choose Anthropic as Hermes' provider, Hermes can reuse Claude Code's sign-in token. Give Hermes an Anthropic API key or another provider instead.
- Office Crew isn't affiliated with Anthropic, OpenAI, Google or Nous Research.

Terms change, and this summary isn't legal advice. Check each provider's current terms before relying on it.

## Security and privacy

- **Local only.** The server binds to `127.0.0.1`, rejects requests whose `Host` or `Origin` isn't the app itself (which blocks DNS rebinding and cross-site calls), and requires a per-install token on every API call. The one exception is the room-only path for outside agents, which takes only a room join code and does only that room's tools.
- **Safe rendering.** Agent output is escaped before markdown rendering, so HTML and scripts in a response never execute.
- **No passwords.** The CLIs keep their own sign-in. API keys are stored only in your data folder (`settings.json`) and shown masked (last 4 characters). Connector and ACP values whose names look secret (token, key, secret, password and similar) are masked the same way.
- **No telemetry.** The server's only outbound requests go to the API endpoints you configure and to local model servers. The one exception is optional and off by default: "Public model scores and prices" on the Routing screen can download OpenRouter's public model list and the LMArena leaderboard (from Hugging Face) once a day, sending no key, cookie or data of yours, only the request itself (your IP address and the time); its other mode adds no request and reuses the model list your OpenRouter key already fetches ([decision 0053](../decisions/0053-public-model-scores-opt-in.md)). The CLIs talk to their own providers as they normally do.
- **Permissions matter.** "Allow all", and "Auto decide" for Gemini CLI and ACP agents, let an agent run commands without asking, so use them only in folders you trust.

Found a vulnerability? See [SECURITY.md](../../SECURITY.md).
