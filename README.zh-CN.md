<div align="center">

<img src="public/icon.svg" width="96" alt="Office Crew">

# Office Crew

**把每件事交给最擅长的 AI。** Office Crew 在你的电脑上，把你已经在用的 AI 工具（Claude Code、Codex、Gemini CLI、API 密钥、本地模型）组成一个团队。

[English](README.md) · [한국어](README.ko.md) · 简体中文 · [日本語](README.ja.md)

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="Office Crew 中团队工作的样子：智能体在各阶段之间移动，其中一个在等待批准，结果随后返回" width="900"><br>
  <sub>画面来自真实应用，回答是预先写好的，没有调用 AI。</sub>
</p>

## 三步开始

1. **安装。** 在[最新版本](https://github.com/yw8837/office-crew/releases/latest)下载适合你电脑的文件：Windows 用 `.exe`，macOS 用 `.dmg`，Linux 用 `.deb`。安装包没有代码签名，Windows 会提示一次，请选择**更多信息 → 仍要运行**。macOS 请选择**系统设置 → 隐私与安全性 → 仍要打开**。
2. **连接一个 AI。** 打开**设置 → AI 账号**。如果电脑上已安装并登录 Claude Code 或 Codex，它已经在列表里。两者有一个就够：设为未连接 AI 的智能体，会由已连接的 AI 代为完成。
3. **发送请求。** 新会话从默认团队（调研 → 整理 → 分析 → 构建）开始。写下你要做的事，按 Enter。

至少需要以下之一：已登录的 AI CLI、API 密钥或本地模型。

## 它能做什么

- **按长处分工。** 每个智能体有自己的 AI、模型、推理强度和权限。各阶段依次进行，同一阶段的智能体同时工作。审查会尽量交给与构建不同的 AI。
- **替你挑选专家。** 打开**自动选专家**，每条消息都会发给最合适的一个智能体。挑选时不调用 AI。
- **一直做到目标达成。** 打开**直到目标**：负责人写下可检查的标准，你确认后团队开始工作，最后由另一个智能体逐条判定结果。
- **交接工作。** 导入 Claude Code 或 Codex 的会话，让另一个 AI 接着做。某个 AI 达到用量上限时，另一个会从中断处继续。
- **由你做决定。** 在阶段之间批准，在工作中改变指示，随时停止。

| 等待批准的团队 | 在一张表里管理每个智能体的 AI 和模型 |
|---|---|
| ![带有批准、要求修改和停止按钮的批准卡](docs/screens/app-approval.png) | ![为每个智能体设置 AI、模型、推理强度和权限的路由页面](docs/screens/app-routing.png) |

## 更少的 token，同样的回答

节省默认开启。智能体会收到之前结果的结尾和一个含全文的文件，使用 Claude 的智能体只在工作需要时才开启外部工具（MCP 服务器）。

| 测量内容 | 结果 |
|---|---|
| 关键信息位于被缩减文字中的 3 个编程任务（Claude Opus 5.6） | 开启节省 3 个全对，关闭也是 3 个全对 |
| 这 3 个任务用掉的全部 token | 少 7%（1,104,006 → 1,029,429） |
| 运行目标时应用自己发送的文字（按字符数） | 约少三分之一 |
| 不开启用不到的外部工具（一台电脑） | 每次调用 Claude 约少 2 万个 token |

这只是小规模的检查，不保证所有工作都一样。简短的对话没有可缩减的内容，因此没有差别。测量方法和未覆盖的内容见决定 [0026](docs/decisions/0026-usage-breakdown-limit-cap-and-lean-profile.md) 和 [0056](docs/decisions/0056-outside-tools-on-request-and-light-runs.md)（英文）。

## 支持的 AI

| AI | 连接方式 | 安装 | 登录 |
|---|---|---|---|
| **Claude Code** | 官方 CLI，使用你的订阅或 Anthropic API 密钥 | `npm i -g @anthropic-ai/claude-code` | 设置 → AI 账号 → **登录**（打开终端后输入 `/login`） |
| **OpenAI Codex CLI** | 官方 CLI，使用你的 ChatGPT 账号或 OpenAI API 密钥 | Codex CLI | `codex login` |
| **Gemini CLI** | 官方 CLI + Gemini API 密钥 | `npm i -g @google/gemini-cli` | 设置 → API 密钥·本地模型 → Gemini CLI 密钥 |
| **Nous Hermes Agent** | 官方 CLI | Hermes Agent | `hermes model` |
| **ACP 智能体** | Agent Client Protocol（stdio） | Gemini CLI、Antigravity CLI、Hermes、OpenCode、Goose、Qwen Code、Muse Code、OpenClaw 等 | 设置 → API 密钥·本地模型 → ACP 智能体（预设按钮） |
| **手机助手** | 自己的 Notion 表格 | Pickle、Muse、ChatGPT Dots 等能读写 Notion 的助手（尚未用真实服务测试） | 更多 → 信箱 |
| **OpenAI 兼容 API** | HTTPS API | 无 | 设置 → API 密钥·本地模型：OpenAI、OpenRouter、Nous Portal、xAI、Gemini API |
| **本地模型** | 本机 HTTP 服务 | Ollama、LM Studio、llama.cpp、vLLM 或 Jan | 无需登录。服务运行时自动检测，其他地址可在设置中添加 |

## 从源码运行

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

需要 [Node.js](https://nodejs.org) 20 或更高版本。无需安装其他东西，也没有构建步骤。`--port`、`--home` 等选项见[详细说明](docs/guide/details.zh-CN.md#安装与选项)。

<a id="-账号使用原则"></a>

## 你的账号和数据

- **使用你自己的登录。** 应用启动的是你安装的官方 CLI，不会读取或复制登录令牌。
- **只在本机。** 服务器只监听 `127.0.0.1`，没有遥测，数据保存在 `~/.office-crew`。各个 AI 仍会照常与自己的服务通信。
- **一个人，一台电脑。** 订阅仅供你本人使用。用于产品、公司或无人值守运行时，请改用 API 密钥。
- **谨慎使用“全部允许”。** 该权限会让智能体不经询问就运行命令，请只在信任的文件夹中使用。

包括 Google 和 Hermes 在内的完整原则见[详细说明](docs/guide/details.zh-CN.md#账号使用原则)。条款可能变化，本文不是法律意见。

## 常见问题

**要花钱吗？** 应用免费。用量和直接使用各个 CLI 时一样，从你自己的订阅或 API 密钥中扣除。

**能离线使用吗？** 使用本地模型时可以。Ollama、LM Studio、llama.cpp、vLLM 和 Jan 在运行时会被自动找到。

**在哪些系统上测试过？** 自动测试在 Windows、macOS 和 Linux 上运行。桌面应用只在 Windows 上亲手安装使用过。

## 更多

[使用指南](docs/guide/README.zh-CN.md) · [全部功能与安装说明](docs/guide/details.zh-CN.md) · [更新日志](CHANGELOG.md) · [设计决定](docs/decisions/README.md) · [安全](SECURITY.md) · [参与贡献](CONTRIBUTING.md)

## 许可证

[AGPL-3.0-only](LICENSE)：可以自由使用、修改和分享，但在分发时，或让他人通过网络使用你的修改版时，必须以相同许可证公开源码。不想公开源码可以使用[商业许可证](COMMERCIAL-LICENSE.md)。附带的第三方代码见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。产品名称归各自所有者所有，Office Crew 与它们没有关联。
