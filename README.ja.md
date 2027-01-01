<div align="center">

<img src="public/icon.svg" width="96" alt="Office Crew">

# Office Crew

**仕事ごとに、いちばん得意な AI に任せましょう。** Office Crew は、すでに使っている AI ツール（Claude Code、Codex、Gemini CLI、API キー、ローカルモデル）を、自分の PC で一つのチームとして動かします。

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-CN.md) · 日本語

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="Office Crew でチームが働く様子：調査、会議、制作、承認、確認が順に絵で見え、終わるとスタンプが押される" width="900"><br>
  <sub>実際のアプリの画面です。答えは AI を呼ばず、あらかじめ書いたものです。</sub>
</p>

## 3 ステップで始める

1. **インストール。** [最新リリース](https://github.com/yw8837/office-crew/releases/latest)から自分のコンピューターに合うファイルをダウンロードします。Windows は `.exe`、macOS は `.dmg`、Linux は `.deb` です。コード署名がないため、Windows で一度確認が出たら **詳細情報 → 実行** を選んでください。macOS は **システム設定 → プライバシーとセキュリティ → このまま開く** です。
2. **AI を一つつなぐ。** **設定 → AI アカウント** を開きます。PC に Claude Code か Codex がインストール済みでログインしていれば、すでにつながっています。どちらか一つで十分です。つないでいない AI に設定されたエージェントの仕事は、つないだ AI が代わりに引き受けます。
3. **頼む。** 新しいセッションは既定のチーム（調査 → 整理 → 分析 → ビルド）で始まります。必要なことを書いて Enter を押してください。

ログイン済みの AI CLI、API キー、ローカルモデルのどれか一つが必要です。

## できること

- **得意な仕事だけを任せる。** エージェントごとに AI・モデル・推論の深さ・権限を決めます。ステップは順番に、同じステップのエージェントは同時に動きます。レビューは、できるだけビルドとは別の AI が担当します。
- **合う担当を選ぶ。** **専門家を選ぶ** をオンにすると、メッセージごとに最も合うエージェント一人に送ります。選ぶときに AI は呼びません。
- **目標まで進める。** **目標まで** をオンにすると、進行役が確認できる基準を書き、あなたが確認するとチームが働き、別のエージェントが基準ごとに結果を判定します。
- **作業を引き継ぐ。** Claude Code や Codex のセッションを取り込み、別の AI に続けさせます。ある AI が使用量の上限に達したら、別の AI が止まったところから引き継ぎます。
- **決めるのはあなた。** ステップの間で承認し、作業中に指示を変え、いつでも止められます。

| 承認を待つチーム | エージェントごとの AI とモデルを一つの表で |
|---|---|
| ![承認・修正依頼・停止ボタンのある承認カード](docs/screens/app-approval.png) | ![エージェントごとに AI・モデル・推論の深さ・権限を決めるルーティング画面](docs/screens/app-routing.png) |

## トークンは少なく、答えはそのまま

節約は既定でオンです。エージェントは前の結果の終わりの部分と全文のファイルを受け取り、Claude で動くエージェントは、外部ツール（MCP サーバー）を仕事に必要なときだけ有効にします。

| 測ったこと | 結果 |
|---|---|
| 節約で縮める文章に鍵となる情報があるコーディング課題 3 件（Claude Opus 5.6） | 節約オンで 3 件中 3 件、オフでも 3 件中 3 件正解 |
| その課題 3 件で使ったトークン全体 | 7% 少ない（1,104,006 → 1,029,429） |
| 目標を動かすときにアプリ自身が送る文章（文字数） | 約 3 分の 1 少ない |
| 使わない外部ツールを切っておく（PC 1 台） | Claude を呼ぶたびに約 2 万トークン少ない |

小さな確認なので、どんな仕事でも同じという保証ではありません。短い会話には縮める文章がないので、差は出ません。測り方と確認できていないことは、決定 [0026](docs/decisions/0026-usage-breakdown-limit-cap-and-lean-profile.md) と [0056](docs/decisions/0056-outside-tools-on-request-and-light-runs.md)（英語）にあります。

## 対応している AI

| AI | 接続方法 | インストール | サインイン |
|---|---|---|---|
| **Claude Code** | 公式 CLI、ご自身のサブスクリプションまたは Anthropic API キー | `npm i -g @anthropic-ai/claude-code` | 設定 → AI アカウント → **ログイン**（ターミナルが開いたら `/login` を入力） |
| **OpenAI Codex CLI** | 公式 CLI、ご自身の ChatGPT アカウントまたは OpenAI API キー | Codex CLI | `codex login` |
| **Gemini CLI** | 公式 CLI + Gemini API キー | `npm i -g @google/gemini-cli` | 設定 → API キー・ローカルモデル → Gemini CLI のキー |
| **Nous Hermes Agent** | 公式 CLI | Hermes Agent | `hermes model` |
| **ACP エージェント** | Agent Client Protocol（stdio） | Gemini CLI、Antigravity CLI、Hermes、OpenCode、Goose、Qwen Code、Muse Code、OpenClaw など | 設定 → API キー・ローカルモデル → ACP エージェント（プリセットボタン） |
| **スマホのアシスタント** | 自分の Notion の表 | Pickle、Muse、ChatGPT Dots など Notion を読み書きできるアシスタント（実際のサービスでは未検証） | もっと見る → メールボックス |
| **OpenAI 互換 API** | HTTPS API | 不要 | 設定 → API キー・ローカルモデル：OpenAI、OpenRouter、Nous Portal、xAI、Gemini API |
| **ローカルモデル** | 手元の HTTP サーバー | Ollama、LM Studio、llama.cpp、vLLM、Jan のいずれか | 不要。サーバーが動いていれば自動検出し、別のアドレスは設定で追加できます |

## ソースから実行する

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

[Node.js](https://nodejs.org) 20 以降が必要です。ほかにインストールするものも、ビルドの手順もありません。`--port` や `--home` などのオプションは[詳細](docs/guide/details.ja.md#インストールとオプション)にあります。

<a id="-アカウント利用の原則"></a>

## アカウントとデータ

- **ログインは自分のもののまま。** アプリは、あなたがインストールした公式 CLI を起動します。ログイントークンを読んだりコピーしたりしません。
- **自分の PC の中だけ。** サーバーは `127.0.0.1` だけで待ち受け、利用情報は集めず、データは `~/.office-crew` に残ります。各 AI はいつもどおり自分のサービスと通信します。
- **一人、一台。** サブスクリプションは自分だけで使うものです。製品、会社での利用、無人実行では API キーに切り替えてください。
- **「すべて許可」に注意。** エージェントが確認なしにコマンドを実行します。信頼できるフォルダーだけで使ってください。

Google と Hermes を含む原則の全文は[詳細](docs/guide/details.ja.md#アカウント利用の原則)にあります。規約は変わることがあり、この文章は法的助言ではありません。

## よくある質問

**お金はかかりますか？** アプリは無料です。使用量は、各 CLI を直接使うときと同じく、自分のサブスクリプションや API キーから引かれます。

**オフラインで使えますか？** ローカルモデルなら使えます。Ollama、LM Studio、llama.cpp、vLLM、Jan は、動いていれば自動で見つかります。

**どの環境で確認しましたか？** 自動テストは Windows、macOS、Linux で動かしています。デスクトップアプリを実際にインストールして使ったのは Windows だけです。

## もっと見る

[ユーザーガイド](docs/guide/README.ja.md) · [全機能とインストールの注意](docs/guide/details.ja.md) · [変更履歴](CHANGELOG.md) · [設計の決定](docs/decisions/README.md) · [セキュリティ](SECURITY.md) · [貢献する](CONTRIBUTING.md)

## ライセンス

[AGPL-3.0-only](LICENSE) です。自由に使い、変更し、共有できますが、配布するとき、または変更した版をネットワーク越しに使わせるときは、同じライセンスでソースを公開する必要があります。ソースを公開しない場合は[商用ライセンス](COMMERCIAL-LICENSE.md)があります。同梱の第三者コードは [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) にあります。製品名は各所有者のもので、Office Crew はそれらの会社と関係がありません。
