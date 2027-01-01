<div align="center">

<img src="public/icon.svg" width="96" alt="오피스 크루 로고">

# 오피스 크루

**일마다 가장 잘하는 AI에게 맡기세요.** 오피스 크루는 이미 쓰고 있는 AI 도구(Claude Code, Codex, Gemini CLI, API 키, 내 PC 모델)를 내 PC에서 한 팀으로 돌립니다.

[English](README.md) · 한국어 · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="오피스 크루에서 팀이 일하는 모습: 조사, 회의, 만들기, 승인, 확인이 차례로 그림에 보이고 끝나면 도장이 찍힌다" width="900"><br>
  <sub>실제 앱 화면이고, 답은 AI를 부르지 않고 미리 적어 둔 글입니다.</sub>
</p>

## 세 단계로 시작하기

1. **설치하기.** [최신 릴리스](https://github.com/yw8837/office-crew/releases/latest)에서 내 컴퓨터에 맞는 파일을 받으세요. Windows는 `.exe`, macOS는 `.dmg`, Linux는 `.deb`입니다. 코드 서명이 없어서 Windows가 한 번 물으면 **추가 정보 → 실행**을 누르세요. macOS는 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**입니다.
2. **AI 하나 연결하기.** **설정 → AI 계정**을 여세요. PC에 Claude Code나 Codex가 설치되고 로그인돼 있으면 이미 연결돼 있습니다. 둘 중 하나면 충분합니다. 연결하지 않은 AI로 정해진 에이전트는 연결된 AI가 대신 맡습니다.
3. **시키기.** 새 세션은 기본 팀(조사 → 정리 → 분석 → 빌드)으로 시작합니다. 필요한 걸 적고 Enter를 누르세요.

로그인한 AI CLI, API 키, 내 PC 모델 중 하나는 있어야 합니다.

## 무엇을 해 주나요

- **잘하는 일만 맡깁니다.** 에이전트마다 AI·모델·노력·권한을 따로 정합니다. 단계는 차례대로, 같은 단계의 에이전트는 동시에 일합니다. 검수는 가능하면 만든 쪽과 다른 AI가 합니다.
- **알맞은 담당을 골라 줍니다.** **전문가 고르기**를 켜면 말마다 가장 맞는 에이전트 한 명에게 보냅니다. 고르는 데 AI를 부르지 않습니다.
- **목표까지 갑니다.** **목표까지**를 켜면 진행자가 확인할 수 있는 기준을 적고, 내가 확인하면 팀이 일하고, 다른 에이전트가 기준마다 결과를 판정합니다.
- **하던 일을 넘깁니다.** Claude Code나 Codex에서 하던 세션을 불러와 다른 AI가 이어서 하게 합니다. 한 AI가 사용량 한도에 걸리면 다른 AI가 멈춘 곳부터 이어받습니다.
- **결정은 내가 합니다.** 단계 사이에서 승인하고, 일하는 중에 지시를 바꾸고, 언제든 멈춥니다.

| 승인을 기다리는 팀 | 에이전트마다의 AI와 모델을 한 표에서 |
|---|---|
| ![승인·수정 요청·중지 버튼이 있는 승인 카드](docs/screens/ko/app-approval.png) | ![에이전트마다 AI·모델·노력·권한을 정하는 라우팅 화면](docs/screens/ko/app-routing.png) |

## 토큰은 적게, 답은 그대로

절약이 기본으로 켜져 있습니다. 에이전트는 앞 결과의 끝부분과 전문이 든 파일을 받고, Claude로 일하는 에이전트는 외부 도구(MCP 서버)를 일에 필요할 때만 켭니다.

| 재 본 것 | 결과 |
|---|---|
| 절약이 줄이는 글에 핵심 정보가 든 코딩 과제 3개 (Claude Opus 5.6) | 절약을 켜도 3개 중 3개, 꺼도 3개 중 3개 맞음 |
| 그 과제 3개에 쓴 토큰 전체 | 7% 적음 (1,104,006 → 1,029,429) |
| 목표를 돌릴 때 앱이 직접 보내는 글(글자 수) | 약 3분의 1 적음 |
| 안 쓰는 외부 도구를 꺼 두기 (PC 한 대) | Claude를 부를 때마다 약 2만 토큰 적음 |

작은 확인이라 모든 일에서 같다는 보장은 아닙니다. 짧은 대화는 줄일 글이 없어서 차이가 없습니다. 어떻게 쟀고 무엇을 못 봤는지는 결정 [0026](docs/decisions/0026-usage-breakdown-limit-cap-and-lean-profile.md)과 [0056](docs/decisions/0056-outside-tools-on-request-and-light-runs.md)에 적었습니다(영어).

## 지원하는 AI

| AI | 연결 방식 | 설치 | 로그인 |
|---|---|---|---|
| **Claude Code** | 공식 CLI, 내 구독 또는 Anthropic API 키 | `npm i -g @anthropic-ai/claude-code` | 설정 → AI 계정 → **로그인**(터미널이 열리면 `/login` 입력) |
| **OpenAI Codex CLI** | 공식 CLI, 내 ChatGPT 계정 또는 OpenAI API 키 | Codex CLI | `codex login` |
| **Gemini CLI** | 공식 CLI + Gemini API 키 | `npm i -g @google/gemini-cli` | 설정 → API 키·로컬 모델 → Gemini CLI 키 |
| **Nous Hermes Agent** | 공식 CLI | Hermes Agent | `hermes model` |
| **ACP 에이전트** | Agent Client Protocol (stdio) | Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code, Muse Code, OpenClaw 등 | 설정 → API 키·로컬 모델 → ACP 에이전트(프리셋 버튼) |
| **폰 비서** | 내 노션의 표 | 피클, 뮤즈, 챗GPT 닷츠처럼 노션을 읽고 쓸 수 있는 비서(진짜 서비스로는 아직 시험 전) | 더 보기 → 우체통 |
| **OpenAI 호환 API** | HTTPS API | 없음 | 설정 → API 키·로컬 모델: OpenAI, OpenRouter, Nous Portal, xAI, Gemini API |
| **로컬 모델** | 내 PC의 HTTP 서버 | Ollama, LM Studio, llama.cpp, vLLM, Jan 중 하나 | 필요 없음. 서버가 켜져 있으면 자동으로 찾고, 다른 주소는 설정에서 추가 |

## 소스로 실행하기

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

[Node.js](https://nodejs.org) 20 이상이 필요합니다. 더 설치할 것도, 빌드할 것도 없습니다. `--port`, `--home` 같은 옵션은 [자세히](docs/guide/details.ko.md#설치와-옵션)에 있습니다.

<a id="-계정-사용-원칙"></a>

## 내 계정과 자료

- **로그인은 내 것 그대로.** 앱은 내가 설치한 공식 CLI를 실행합니다. 로그인 토큰을 읽거나 복사하지 않습니다.
- **내 PC 안에서만.** 서버는 `127.0.0.1`에서만 열리고, 사용 정보를 모으지 않으며, 자료는 `~/.office-crew`에 남습니다. 각 AI는 평소처럼 자기 서비스와 통신합니다.
- **한 사람, 한 PC.** 구독은 나 혼자 쓰는 용도입니다. 제품을 만들거나 회사에서 쓰거나 사람 없이 돌릴 때는 API 키로 바꾸세요.
- **"전부 허용"은 조심하세요.** 에이전트가 묻지 않고 명령을 실행합니다. 믿는 폴더에서만 쓰세요.

Google과 Hermes까지 포함한 전체 원칙은 [자세히](docs/guide/details.ko.md#계정-사용-원칙)에 있습니다. 약관은 바뀔 수 있고, 이 글은 법률 자문이 아닙니다.

## 자주 묻는 질문

**돈이 드나요?** 앱은 무료입니다. 사용량은 각 CLI를 직접 쓸 때처럼 내 구독이나 API 키에서 나갑니다.

**인터넷 없이도 되나요?** 내 PC 모델로는 됩니다. Ollama, LM Studio, llama.cpp, vLLM, Jan은 켜져 있으면 저절로 찾습니다.

**어디서 확인했나요?** 자동 시험은 Windows, macOS, Linux에서 돕니다. 데스크톱 앱을 직접 설치해 써 본 것은 Windows뿐입니다.

## 더 보기

[사용 설명서](docs/guide/README.ko.md) · [전체 기능과 설치 안내](docs/guide/details.ko.md) · [변경 기록](CHANGELOG.md) · [왜 이렇게 만들었나](docs/decisions/README.md) · [보안](SECURITY.md) · [기여하기](CONTRIBUTING.md)

## 라이선스

[AGPL-3.0-only](LICENSE)입니다. 자유롭게 쓰고 고치고 나눌 수 있고, 대신 배포하거나 고친 버전을 네트워크로 서비스할 때 같은 라이선스로 소스를 공개해야 합니다. 소스를 공개하지 않으려면 [상업 라이선스](COMMERCIAL-LICENSE.md)가 있습니다. 함께 든 다른 코드는 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)에 있습니다. 제품 이름은 각 소유자의 것이고, 오피스 크루는 그 회사들과 관련이 없습니다.
