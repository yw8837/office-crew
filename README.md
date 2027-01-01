<div align="center">

<img src="public/icon.svg" width="96" alt="Office Crew">

# Office Crew

**Give each job to the AI that does it best.** Office Crew runs the AI tools you already have (Claude Code, Codex, Gemini CLI, API keys, local models) as one team on your PC.

English · [한국어](README.ko.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="A team at work in Office Crew: the picture shows research, a meeting, building, an approval and the check, then a Done stamp" width="900"><br>
  <sub>Recorded in the real app with scripted answers instead of AI calls.</sub>
</p>

## Start in three steps

1. **Install.** Download the file for your computer from the [latest release](https://github.com/yw8837/office-crew/releases/latest): `.exe` for Windows, `.dmg` for macOS, `.deb` for Linux. The installers aren't code-signed, so Windows asks once: **More info → Run anyway**. On macOS: **System Settings → Privacy & Security → Open Anyway**.
2. **Connect one AI.** Open **Settings → AI accounts**. If Claude Code or Codex is installed and signed in on your PC, it is already there. Either one is enough: agents set to an AI you haven't connected are covered by the one you have.
3. **Send a request.** New sessions start with the default team (research → organize → analyze → build). Type what you need and press Enter.

You need at least one of: a signed-in AI CLI, an API key, or a local model.

## What it does

- **Splits work by strength.** Each agent has its own AI, model, effort and permission. Stages run in order, and agents in one stage run side by side. A reviewer runs on a different AI from the builder when it can.
- **Picks the expert for you.** Turn on **Pick the expert**, and each message goes to the one agent that fits it. No AI call is spent on choosing.
- **Works toward a goal.** Turn on **To the goal**: the lead writes a goal with checkable criteria, you confirm it, and another agent checks the result against each one.
- **Hands work over.** Import a Claude Code or Codex session and let another AI continue it. If one AI hits its usage limit, another picks up where it stopped.
- **Keeps you in charge.** Approve between stages, redirect an agent while it works, or stop at any time.

| A team waiting for approval | Every agent's AI and model in one table |
|---|---|
| ![Approval card with approve, request changes and stop](docs/screens/app-approval.png) | ![Routing board with AI, model, effort and permission per agent](docs/screens/app-routing.png) |

## Fewer tokens, same answers

Saving is on by default. Agents get the end of earlier results plus a file with the full text, and agents on Claude start outside tools (MCP servers) only when a job needs them.

| Measured | Result |
|---|---|
| Three coding tasks whose key detail sits in the text that saving cuts (Claude Opus 5.6) | 3 of 3 right with saving on, 3 of 3 with it off |
| All tokens used in those three tasks | 7% fewer (1,104,006 → 1,029,429) |
| Text the app itself sends in a goal run, in characters | about a third less |
| Leaving unused outside tools off, on one PC | about 20,000 fewer tokens per Claude call |

These are small checks, not a guarantee for every job. A short chat has nothing to cut, so saving makes no difference there. How they were done, and what they don't cover, is in decisions [0026](docs/decisions/0026-usage-breakdown-limit-cap-and-lean-profile.md) and [0056](docs/decisions/0056-outside-tools-on-request-and-light-runs.md).

## Supported AIs

| AI | How it connects | Install | Sign in |
|---|---|---|---|
| **Claude Code** | Official CLI, your subscription or an Anthropic API key | `npm i -g @anthropic-ai/claude-code` | Settings → AI accounts → **Log in** (opens a terminal, then run `/login`) |
| **OpenAI Codex CLI** | Official CLI, your ChatGPT account or an OpenAI API key | Codex CLI | `codex login` |
| **Gemini CLI** | Official CLI + Gemini API key | `npm i -g @google/gemini-cli` | Settings → API keys & local models → Gemini CLI key |
| **Nous Hermes Agent** | Official CLI | Hermes Agent | `hermes model` |
| **ACP agents** | Agent Client Protocol over stdio | Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code, Muse Code, OpenClaw and others | Settings → API keys & local models → ACP agents (one-click presets) |
| **Phone assistants** | A table in your own Notion | Pickle, Muse, ChatGPT Dots or any assistant that can read and write Notion (not tested with the real services yet) | More → Mailbox |
| **OpenAI-compatible APIs** | HTTPS API | none | Settings → API keys & local models: OpenAI, OpenRouter, Nous Portal, xAI, Gemini API |
| **Local models** | Local HTTP server | Ollama, LM Studio, llama.cpp, vLLM or Jan | None. Detected automatically while the server runs; custom URLs can be added in Settings |

## Run from source

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

Needs [Node.js](https://nodejs.org) 20 or later. There is nothing else to install and no build step. Options such as `--port` and `--home` are in [details](docs/guide/details.md#install-and-options).

<a id="-using-your-accounts"></a>

## Your accounts and data

- **Your own sign-ins.** The app starts the official CLIs you installed. It never reads or copies their sign-in tokens.
- **Local.** The server listens on `127.0.0.1` only, there is no telemetry, and data stays in `~/.office-crew`. Each AI still sends what it needs to its own service.
- **One person, one PC.** Subscriptions are for your own use. For products, company use or unattended runs, switch to an API key.
- **Mind "Allow all".** That permission lets an agent run commands without asking. Use it only in folders you trust.

The full rules, including Google and Hermes, are in [details](docs/guide/details.md#account-rules). Terms change, and this isn't legal advice.

## Questions

**What does it cost?** The app is free. Usage counts against your own subscription or API key, as when you use each CLI directly.

**Does it work offline?** Yes, with local models. Ollama, LM Studio, llama.cpp, vLLM and Jan are found when they are running.

**Which systems are tested?** Tests run on Windows, macOS and Linux. The desktop app was installed and used by hand on Windows only.

## More

[User guide](docs/guide/README.md) · [All features and install notes](docs/guide/details.md) · [Changelog](CHANGELOG.md) · [Why it is built this way](docs/decisions/README.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## License

[AGPL-3.0-only](LICENSE): free to use, change and share, as long as you pass on the source under the same license, also when others use your version over a network. For closed-source use there is a [commercial license](COMMERCIAL-LICENSE.md). Bundled third-party code is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Product names belong to their owners; Office Crew isn't affiliated with them.
