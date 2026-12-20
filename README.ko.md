<div align="center">

<img src="public/icon.svg" width="96" alt="오피스 크루 로고">

# 오피스 크루 (Office Crew)

**Claude Code나 Codex로 하던 세션을 불러와 다른 AI가 이어받게 하세요. 이미 쓰고 있는 AI CLI를 한 팀으로 묶고, 일하는 모습을 아이소메트릭 사무실에서 실시간으로 지켜볼 수 있습니다.**

[English](README.md) · 한국어 · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

[![Tests](https://github.com/yw8837/office-crew/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yw8837/office-crew/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/yw8837/office-crew)](https://github.com/yw8837/office-crew/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js ≥ 20](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](#-자주-묻는-질문)

</div>

<p align="center">
  <img src="docs/screens/demo.gif" alt="오피스 크루 데모: 크루 마을에서 AI 팀이 집에서 나와 회사에서 일하고, 승인을 기다리고, 끝나면 집으로 돌아가는 모습" width="900">
</p>

## 🚀 빠른 시작

**데스크톱 앱(Node.js 필요 없음):** [최신 릴리스](https://github.com/yw8837/office-crew/releases/latest)에서 설치 파일을 받으세요. Windows(x64)는 `.exe` 설치 파일, macOS는 `.dmg`(Apple 실리콘은 `arm64`, 인텔은 `x64`), Linux(x64)는 `.AppImage`나 `.deb`입니다. 오피스 크루가 자기 창으로 열리고 시작 메뉴나 Dock에 들어가며, Windows·Linux에서는 알림 영역(트레이) 아이콘도 생깁니다. AI CLI 설치와 로그인은 여전히 직접 해야 합니다.

- 설치 파일에 코드 서명이 없습니다. Windows에서 SmartScreen이 "Windows의 PC 보호"를 띄우면 **추가 정보 → 실행**을 고르세요. macOS에서는 처음 한 번 **시스템 설정 → 개인정보 보호 및 보안**에서 **그래도 열기**를 고르세요(옛 macOS는 앱을 오른쪽 클릭 → **열기**). 앱이 손상됐다고 나오면 먼저 받은 파일을 확인한 뒤(아래) 터미널에서 `xattr -dr com.apple.quarantine "/Applications/Office Crew.app"`를 실행하세요.
- Windows 설치 파일은 설치 폴더를 고를 수 있고, 지금 사용자에게만 설치합니다(관리자 권한을 묻지 않음). 기본 폴더나 나만 쓸 수 있는 폴더에 설치하세요. PC의 다른 계정이 고칠 수 있는 폴더(예: 드라이브 바로 아래)에 두면 그 계정이 앱을 바꿀 수 있습니다.
- **Linux:** `.deb`를 권합니다. `.AppImage`는 켤 때마다 임시 경로가 바뀌어서 복사해 둔 방 참가 명령이 다시 켠 뒤엔 안 맞고, Ubuntu 24.04 이상에서는 시스템 샌드박스 규칙 때문에 아예 안 켜질 수 있습니다. 트레이 아이콘이 안 보이는 데스크톱(확장 없는 GNOME)에서는 앱을 다시 켜면 창이 돌아오고, 끄기는 설정 → 정보에서 합니다. **macOS:** 다운로드 폴더나 디스크 이미지에서 켜면 앱이 응용 프로그램 폴더로 옮길지 묻습니다. 같은 이유로 옮기는 게 좋습니다.
- **받은 파일 확인:** 릴리스에 `SHA256SUMS.txt`가 있고, GitHub CLI의 `gh attestation verify <파일> --repo yw8837/office-crew`로 이 저장소의 릴리스 작업이 만든 파일인지 확인할 수 있습니다. 자동 업데이트는 없습니다. 새 버전은 새 설치 파일을 받아야 하고, 일렉트론(Chromium) 보안 수정도 그렇게 들어옵니다.
- 앱은 소스로 실행할 때와 같은 데이터 폴더(`~/.office-crew`)와 포트(`4317`)를 씁니다. 그 포트에서 오피스 크루가 이미 돌고 있으면 두 번째로 켜지 않고 그 서버에 창만 엽니다.
- 창을 닫아도 오피스 크루는 계속 돕니다. 트레이 아이콘(Windows·Linux)이나 Dock(macOS)에서 다시 열거나 끄고, 설정 → 정보에서도 끌 수 있습니다.
- 이번 릴리스 전에 손으로 설치·실행해 본 것은 Windows 설치 파일뿐입니다. macOS·Linux 빌드는 CI에서 만들었고 실제 Mac·Linux 데스크톱에서 열어 보지는 않았습니다.

**소스로 실행:**

**필요한 것:** [Node.js](https://nodejs.org) 20 이상, 그리고 일을 맡길 AI 하나 이상: 로그인한 AI CLI, API 키, 내 PC 모델 중 하나(아래 지원 AI 참고).

```bash
git clone https://github.com/yw8837/office-crew.git
cd office-crew
npm start
```

- 서버가 `http://127.0.0.1:4317`에서 시작되고 Edge/Chrome 앱 창이 열립니다. 두 브라우저가 모두 없으면 기본 브라우저로 엽니다.
- **Windows:** `오피스크루 실행.cmd`를 더블클릭해도 되고, `오피스크루 실행 (창 없이).vbs`를 쓰면 검은 터미널 창 없이 켜집니다. 앱 창을 닫아도 오피스 크루는 꺼지지 않고 알림 영역(트레이, ^ 숨겨진 아이콘 안에 있을 수 있음)에 아이콘이 남습니다. 아이콘을 누르면 앱 창이 새로 열리고(이미 열린 창을 앞으로 가져오지는 못합니다), 우클릭 → 오피스 크루 끄기로 끄면 아이콘도 사라집니다. 설정 → 정보 → 오피스 크루 끄기로도 끌 수 있습니다.
- **처음 실행할 때:** 새 세션은 **기본 팀**(조사 → 정리 → 분석 → 빌드)으로 시작합니다. 먼저 설정 → AI 계정에서 에이전트가 쓸 AI가 연결돼 있는지 확인하세요.
- 데이터는 `~/.office-crew`에 저장됩니다.

| 옵션 | 설명 |
|---|---|
| `--browser` | 앱 창 대신 일반 브라우저 탭으로 열기 |
| `--port <n>` | 서버 포트(기본값 `4317`) |
| `--home <dir>` | 데이터 폴더(기본값 `~/.office-crew`) |
| `--no-open` | 창을 열지 않고 서버만 시작 |
| `--no-tray` | 윈도우: 알림 영역(트레이) 아이콘을 띄우지 않음 |

옵션은 `--` 뒤에 붙입니다. 예: `npm start -- --browser --port 5000`. 환경변수 `OFFICE_CREW_PORT`(또는 `PORT`)와 `OFFICE_CREW_HOME`으로도 기본값을 바꿀 수 있습니다

> `npx office-crew`는 곧 지원할 예정입니다. 아직 npm에 배포하지 않았습니다.

**사용 설명서:** [사용 설명서](docs/guide/README.ko.md)에 기능마다 쓰는 법과 안 되는 것을 적었습니다. 앱 안에서는 사이드바 아래쪽의 **도움말**에 짧은 요약판이 있습니다.

오피스 크루는 여러 AI 에이전트를 함께 돌리는 로컬 작업 공간입니다. 내 PC에 **설치하고 로그인해 둔 공식 CLI**(Claude Code, OpenAI Codex CLI, Gemini CLI, Nous Hermes Agent)와 ACP 표준 에이전트를 그대로 실행하고, OpenAI 호환 API와 로컬 모델도 함께 쓸 수 있습니다. Claude Code나 Codex의 대화를 불러와 다른 AI에게 넘길 수 있고, 에이전트를 단계별로 배치해 두면 작업하는 동안 각 에이전트가 사무실을 오가는 모습을 보면서 언제든 끼어들 수 있습니다.

## 💡 왜 오피스 크루인가

- **하던 세션을 다른 AI에게 넘깁니다.** Claude Code나 Codex에서 나눈 대화를 불러와 다른 AI가 이어서 하게 할 수 있습니다. 새로 맡는 AI는 AI 호출 없이 최근 대화와, 앞 대화에서 이번 요청에 맞게 고른 부분(맨 처음과 요청과 낱말이 겹치는 메시지)을 받고, 파일을 읽을 수 있는 AI는 대화 전체가 담긴 파일도 받습니다. 버튼을 누르고 한 번 확인하면(AI를 한 번 부르는 일입니다) 그 세션을 가장 잘 아는 AI가 이어받는 쪽을 위한 인수인계 메모를 씁니다. 자세한 내용과 한계는 아래 기능 목록에 있습니다.
- **이미 가진 구독을 그대로 씁니다.** 오피스 크루는 내 PC의 공식 CLI를 기존 로그인 상태 그대로 실행합니다. 비밀번호를 묻거나 저장하지 않습니다.
- **채팅창 하나가 아니라 팀입니다.** 에이전트마다 모델·노력(effort)·권한·스킬·MCP 커넥터를 따로 정합니다. 단계는 순서대로, 같은 단계 안의 에이전트는 병렬로 실행되고, 자동 라우팅을 쓰면 검수는 가능한 한 빌드를 맡은 AI와 다른 AI가 교차 확인합니다.
- **모든 단계를 보고 조정할 수 있습니다.** 에이전트는 크루 마을에 삽니다. 쉴 때는 집에 있다가 일이 시작되면 회사로 출근하고, 쓰는 도구에 따라 도서관·전망탑·작업장·광장으로 걸어갑니다. 승인이 필요하면 손을 들고, 오류가 나면 식은땀을 흘립니다. 실행 중에도 에이전트에게 지시를 바꾸거나 한 명만 건너뛸 수 있고, 다음 단계 전에 일시정지하거나 실행 전체를 중지할 수 있습니다. 기본 보기에서는 채팅 위의 흐름 무대가 일이 어디까지 왔고 어디서 나를 기다리는지 보여 주고, 마을은 사무실 크게 보기에 있습니다.
- **가볍습니다.** 런타임 의존성 0개, 빌드 과정 없음, 대기 상태 메모리 약 80~90MB(빈 데이터 폴더, 서버만). 서버는 `127.0.0.1`에서만 열립니다.
  - 측정: 2026-12-08, Windows 11, Node.js v25.9.0, 빈 데이터 폴더로 서버만 켜고 프로세스 상주 메모리(RSS)를 봤습니다. 약 89MB에서 약 79MB로 내려갔습니다. 다른 OS·Node.js 버전·데이터 양에서는 달라집니다.

## ✨ 기능

### 에이전트와 자동 라우팅

- **에이전트별 라우팅:** AI(프로바이더)·모델·노력(각 CLI와 같은 단계: 낮음·중간·높음·엑스트라·최대, 지원하는 Codex 모델은 울트라까지)·권한(읽기 전용 → 전부 허용)·역할 지침(시스템 프롬프트)·스킬·MCP 커넥터·아바타(사람·오리지널 크리처·내 그림)를 에이전트마다 따로 설정합니다. → [설명서](docs/guide/README.ko.md#agents)
- **CLI와 같은 모델 목록:** Claude는 Claude Code처럼 버전으로, Codex는 자기 목록의 모델을 전부 보여 주고, 목록은 30분마다와 CLI 업데이트를 알아챘을 때 새로 고칩니다. → [설명서](docs/guide/README.ko.md#agents)
- **자동 라우팅(새 에이전트의 기본값):** 실행이 시작되면 로그인된 AI 중에서 역할과 프로필(경제·균형·최고)에 맞게 모델과 노력을 고르고, 검수 에이전트는 가능하면 빌드와 다른 AI에 배정합니다. → [설명서](docs/guide/README.ko.md#agents)
- **라우팅 보드:** 모든 에이전트의 AI·모델·노력·권한을 표 하나에서 수정합니다. → [설명서](docs/guide/README.ko.md#agents)
- **역할 노트:** 에이전트마다 그 역할이 하는 일과 가르친 것을 짧은 항목으로 남깁니다. 에이전트나 바깥 자료에서 온 것은 받을 때까지 초안으로 기다립니다. → [설명서](docs/guide/README.ko.md#notes)

| 에이전트 편집 | AI 계정·로그인 |
|---|---|
| ![AI·모델·노력·권한·역할 지침·스킬·아바타를 정하는 에이전트 편집 화면](docs/screens/ko/app-agent-editor.png) | ![AI CLI별 버전·로그인 상태·지원 노력 단계를 보여 주는 설정 화면](docs/screens/ko/app-accounts.png) |
| 에이전트마다 AI·모델·노력·권한·스킬·아바타 설정 | CLI별 버전, 로그인 상태, 지원하는 노력 단계 |

### 팀·승인·실시간 개입

- **파이프라인:** 단계는 순서대로 실행되고, 같은 단계의 에이전트는 병렬로 일하며, 각 단계의 결과는 다음 단계로 자동 전달됩니다. → [설명서](docs/guide/README.ko.md#teams)
- **승인 게이트:** 단계가 끝나면 사용자의 승인을 기다리게 할 수 있습니다. 승인하거나, 수정 요청을 보내면 피드백을 붙여 같은 단계를 다시 실행합니다. → [설명서](docs/guide/README.ko.md#teams)
- **오류 게이트:** 에이전트가 실패하면 재시도·건너뛰기·중지 중에서 고릅니다. → [설명서](docs/guide/README.ko.md#session)
- **작업 중 개입:** 실행 중인 에이전트에게 바로 지시를 보내거나(Claude는 실행 중인 프로세스에 즉시 주입), 다음 차례로 메시지를 대기열에 넣고, 일시정지·재개·중지하거나 에이전트 한 명만 건너뛸 수 있습니다. → [설명서](docs/guide/README.ko.md#session)
- **실시간 사용량:** 메시지·에이전트·세션별 토큰(작성 중에는 추정치, 턴이 끝나면 실제 값), CLI가 알려 주는 경우 비용, 계정 한도(Claude 5시간·주간 %, Codex 주간 %)를 보여 줍니다. → [설명서](docs/guide/README.ko.md#usage)
- **사용량을 보고 지키기:** 사용량 합계와 네 값, 캐시 적중률, 세션의 사용량이 어디에 쓰였는지 보여 줍니다. 목표는 일을 돌 AI 가 구독 한도 상한(기본 90%)을 넘었으면 새 일을 시작하기 전에 묻고, 새 데이터 폴더의 기본값인 절약은 넘겨주는 글을 줄입니다. → [설명서](docs/guide/README.ko.md#usage)
- **기다리는 일:** 사이드바 맨 위에 사용자를 기다리는 세션(승인, 오류 뒤 결정, 일시정지, 실패, 아직 안 연 결과)을 모아 보여 줍니다. 누르면 그 세션으로 바로 갑니다. 결과·실패는 열어 보면 목록에서 빠지고, 승인·결정·일시정지는 처리할 때까지 남습니다. → [설명서](docs/guide/README.ko.md#feed)
- **세션 피드:** 모든 세션의 끝남·질문·막힘을 이미 연 것까지 한 목록으로 봅니다. 지금 도는 세션은 위에 고정하고, 그 아래는 최근 일부터 제목·무슨 일·마지막 메시지 앞부분·시간을 보여 줍니다. → [설명서](docs/guide/README.ko.md#feed)
- **증거로 하는 검수:** 검수 에이전트는 직접 확인한 증거(파일, 명령·테스트 출력)로만 판정하고, 확인 못 한 항목은 따로 적으라는 지침을 받습니다. 결과를 만든 AI가 그대로 검수하면 교차 검증보다 약하다는 표시가 붙습니다. → [설명서](docs/guide/README.ko.md#teams)
- **회의:** 에이전트가 둘 이상인 단계는 회의로 진행할 수 있습니다. 모두 동시에 의견을 쓰고, 그다음 반대편부터 한 명씩 차례로 답하며, 진행자가 쓴 결론만 다음 단계로 넘어갑니다. → [설명서](docs/guide/README.ko.md#teams)
- **헛도는 회의와 내가 정할 일:** 3바퀴 회의에서 진행자·반대편 말고 차례로 말하는 사람이 둘 이상이고 그 사람들의 입장이 그대로면 판정 없이 결론을 내고(스위치로 끌 수 있음), 사용자만 정할 수 있는 일이면 진행자가 보기가 있는 질문 하나를 띄웁니다. → [설명서](docs/guide/README.ko.md#teams)
- **대화에서 영입:** "조사 에이전트 한 명 더 영입해" 같은 짧은 말을 보내면 실행을 시작하는 대신 제안 카드가 뜨고, 영입을 눌러야 에이전트가 만들어집니다. 요청은 AI가 아니라 낱말 규칙으로 알아챕니다. → [설명서](docs/guide/README.ko.md#hire)
- **문서로 팀 짜기:** 어떤 일에 어떤 AI·모델·세기를 쓸지 적은 글 문서를 붙이고 팀을 짜 달라고 하면(요청은 낱말 규칙으로 알아챕니다: 말이 팀을 만들어 달라는 요청으로 끝나야 합니다) 팀 제안 카드가 뜹니다. 권한을 고르고 만들기를 눌러야 만들어지고, 권한은 문서에서 가져오지 않습니다. → [설명서](docs/guide/README.ko.md#teamdoc)
- **사다리 팀:** 에이전트에 등급 1~4를 주면, 목표의 일 카드가 두 번(또는 정한 횟수) 실패해 멈출 때 바로 윗등급 팀원에게 넘기는 보기가 나옵니다. 저절로 올리지는 않습니다. → [설명서](docs/guide/README.ko.md#teams)
- **목표까지:** 이 스위치를 켜면 진행자가 먼저 요청을 확인할 수 있는 기준이 붙은 목표 카드로 만들고, 사용자가 확인하거나 고친 뒤에야 팀이 일을 시작합니다. 끝에는 다른 팀원이 기준마다 판정합니다. 먼저 조사·회의, 교차 검수, 일 카드로 나눠 하기, AI 호출 40번 전 확인, 사용량 한도 대기, 보고서 카드는 설명서에 있습니다. → [설명서](docs/guide/README.ko.md#goal)

| 팀 편집 | 승인 게이트 |
|---|---|
| ![번호가 매겨진 단계, 담당 에이전트, 단계별 승인 스위치가 있는 팀 편집 화면](docs/screens/ko/app-team-editor.png) | ![승인·수정 요청·중지 버튼이 있는 승인 카드와, 사무실에서 승인을 기다리는 캐릭터](docs/screens/ko/app-approval.png) |
| 단계, 담당 에이전트, 단계별 지시, 승인 스위치 | 승인하고 계속 / 수정 요청 / 여기서 중지 |

### 멈추지 않고, 더 많이 연결

- **자동 이어받기:** 작업 중 한 AI가 사용량 한도에 걸리면, 여유 있는 다른 AI가 같은 역할로 이어받아 멈춘 곳부터 끝냅니다. 서버가 도구 기록에서 뽑은 인계서도 함께 받습니다. → [설명서](docs/guide/README.ko.md#usage)
- **AI별 결제 방식:** Claude Code와 Codex를 내 구독으로 쓸지, 공식 API 키(사용한 만큼 과금)로 쓸지 고릅니다. 구독 모드에서는 환경변수에 남은 `ANTHROPIC_API_KEY`·`ANTHROPIC_AUTH_TOKEN`(Claude)·`CODEX_API_KEY`를 무시해서 뜻밖의 과금을 막습니다. → [설명서](docs/guide/README.ko.md#login)
- **ChatGPT 계정 여러 개:** 설정 → AI 계정에서 ChatGPT 계정을 더 붙일 수 있습니다. 계정마다 Codex 폴더를 따로 써서 각자 로그인하고, 사용량 한도도 따로인 AI로 동작합니다. 한 계정이 한도에 걸리면 자동 이어받기가 다음 계정으로 넘깁니다. → [설명서](docs/guide/README.ko.md#login)
- **ACP 에이전트:** [Agent Client Protocol](https://agentclientprotocol.com)을 지원하는 에이전트(Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code 등)를 그대로 붙입니다. 에이전트가 오피스 크루에 맡기는 파일 읽기·쓰기는 작업 폴더 안으로 제한합니다. → [설명서](docs/guide/README.ko.md#login)
- **웹 브라우저 쓰기:** Claude·Codex 에이전트가 Microsoft 의 Playwright MCP 서버로 페이지를 열고, 누르고, 입력하고, 화면을 찍습니다. PC 에 설치된 크롬·엣지의 앱 전용 프로필, 일회용 브라우저, Aside AI 브라우저 중에서 고릅니다. 윈도에서 Claude Code·Codex 로 진짜 브라우저를 확인했고, 엣지·맥·리눅스 등은 [결정 0034](docs/decisions/0034-browser-modes-real-profile-and-aside.md)에 확인 못 한 것으로 적어 두었습니다. → [설명서](docs/guide/README.ko.md#browser)
- **바깥 에이전트가 들어오는 방:** 오피스 크루가 띄우지 않는 에이전트(터미널의 Claude Code·Codex, 이 PC 에서 MCP 를 쓰는 편집기 등)가 방에 들어와 글을 읽고 쓰고, 내가 맡긴 과제를 받습니다. 가짜 CLI 와 가짜 MCP 클라이언트로만 확인했고 진짜 클라이언트로는 확인하지 않았습니다([결정 0035](docs/decisions/0035-rooms-for-outside-agents.md)). → [설명서](docs/guide/README.ko.md#rooms)

| 자동 이어받기가 있는 라우팅 보드 | Claude Code·Codex 세션 불러오기 |
|---|---|
| ![라우팅 보드: 모든 에이전트의 AI·모델·노력·권한을 한 표에서, 자동 이어받기 스위치와 함께](docs/screens/ko/app-routing.png) | ![프로젝트 폴더별로 묶인 Claude Code·Codex 세션 목록이 보이는 불러오기 창](docs/screens/ko/app-import.png) |
| 에이전트마다 자동·직접 선택, 한도에 걸리면 이어받기 | 지난 대화를 골라 그대로 이어서 작업 |

### 프로젝트 기억

- **기본은 꺼져 있습니다**(설정 → 기본값). 켜면 끝난 대화를 내 PC에 원문 그대로 보관합니다. 기억은 작업 폴더마다 하나이고, 폴더를 정하지 않은 세션끼리는 하나를 같이 씁니다. → [설명서](docs/guide/README.ko.md#memory)
- 실행을 시작할 때 요청과 관련된 조각을 출처(날짜, 세션, 누가 한 말인지)와 함께 앞에 넣어 줍니다. 기억이 아무리 커져도 넣는 양은 정해진 글자 수(기본 2,000자)를 넘지 않습니다. 찾는 데 AI를 쓰지 않으며, 관련된 것을 찾지 못하면 그 사실을 에이전트에게 알려 줍니다. → [설명서](docs/guide/README.ko.md#memory)
- **기억** 화면에서 폴더별로 무엇이 쌓였는지 보고 검색할 수 있습니다. 찾기는 뜻이 아니라 겹치는 낱말로 합니다. → [설명서](docs/guide/README.ko.md#memory)

### 예약 작업

- 정해 둔 요일·시각이 되면 팀(또는 에이전트 한 명)이 같은 지시를 받아 알아서 일을 시작합니다. 결과는 매번 새 세션으로 남기거나 한 세션에 이어서 쌓을 수 있습니다. 시각은 이 PC 시계를 따르고, 앱이 켜져 있을 때 돕니다. → [설명서](docs/guide/README.ko.md#schedules)
- 앱이 꺼져 있어 놓친 회차는 기본으로 건너뛰고, 켜 두면 앱을 켤 때 한 번 실행합니다. 지난 실행이 아직 안 끝났으면 그 회차는 건너뜁니다. 승인 단계는 "기다리는 일"에서 기다립니다. → [설명서](docs/guide/README.ko.md#schedules)

| 예약 작업 | 스킬 |
|---|---|
| ![평일 9시 뉴스 정리와 꺼 둔 주간 블로그 초안 예약이 지금 실행 버튼·켜기 스위치와 함께 보이는 예약 작업 화면](docs/screens/ko/app-schedules.png) | ![Claude·Codex·공용·앱 스킬을 출처별로 거르고 한글 설명으로 보여 주는 스킬 화면](docs/screens/ko/app-skills.png) |
| 요일·시각·맡길 팀이나 에이전트, 지금 실행, 켜기/끄기 | Claude·Codex·공용 스킬을 한 목록에서, 한글 설명과 출처 필터로 |

### 실시간 사무실: 크루 마을

- **채팅 위: 흐름 무대.** 기본 보기에서 팀의 단계를 왼쪽에서 오른쪽으로 보여 주고, 일감 카드를 누가 쥐고 있는지, 에이전트마다 무엇을 하는지, 실행이 나를 기다리는 노란 문이 보입니다. 크루 마을은 **사무실 크게** 보기에서 화면 가득 보입니다. → [설명서](docs/guide/README.ko.md#skins)
- 게임 엔진 없이 SVG만으로 그린 아이소메트릭 마을입니다. 쉬는 에이전트는 집에 있고, 일이 시작되면 **회사**로 출근하며, 쓰는 도구에 따라 **도서관**·**전망탑**·**작업장**·**광장**으로 갑니다. → [설명서](docs/guide/README.ko.md#skins)
- 승인이 필요하면 손을 들고, 오류가 나면 식은땀을 흘리고, 다음 단계로 넘길 때는 서류를 들고 걸어가며, 에이전트가 일을 나누면 서브에이전트 도우미가 나타납니다. Claude 에이전트의 서브에이전트가 일하는 동안에는 이름표와 흐름 무대에 그 수("↳2")가 보입니다. → [설명서](docs/guide/README.ko.md#skins)
- **작아도 알아보기 쉽게:** 그림이 작아서(폭이나 높이가 모자라서) 마을 전체를 읽을 만한 크기로 보여 줄 수 없으면 에이전트가 일하는 곳을 확대하고, 상태 표시는 색과 함께 모양으로도 구분됩니다. → [설명서](docs/guide/README.ko.md#skins)
- **내 마음대로 꾸미기:** 에이전트마다 사람·오리지널 크리처·내 그림 중에서 모습을 고르고(작은 도트 그림도 선명하게), 집도 내 그림으로 바꿀 수 있습니다. 그림은 내 PC에만 저장됩니다. 사무실 스킨(모던·코지·나이트)과 내 평면도로 만든 스킨도 그대로 쓸 수 있습니다. → [설명서](docs/guide/README.ko.md#skins)
- **화질 단계:** 저사양 PC를 위해 `full`·`lite`·`static`을 지원합니다. → [설명서](docs/guide/README.ko.md#skins)

| 한눈에 보는 상태 | 결과 전달 |
|---|---|
| ![한국어 표시의 크루 마을: 도서관에서 읽는 중, 전망탑에서 검색 중, 승인 필요, 회사에서 일하는 에이전트](docs/screens/office-lang-ko.png) | ![에이전트가 빌드 결과를 들고 다음 에이전트에게 가는 확대 화면](docs/screens/ko/office-handoff.png) |
| 읽는 중, 검색 중, 도구 사용, 승인 필요 | 에이전트가 결과를 들고 다음 단계로 걸어갑니다 |
| **내가 꾸민 마을** | **스킨 고르기** |
| ![텐트 그림을 집으로 쓰고 에이전트 두 명을 크리처로 바꾼 크루 마을](docs/screens/ko/office-village-custom.png) | ![크루 마을·사무실 스킨·마을 꾸미기가 보이는 화면 설정](docs/screens/ko/app-skins.png) |
| 텐트를 집으로, 에이전트 두 명은 크리처로 | 크루 마을, 사무실 스킨, 내 그림 |

### 데스크톱 앱 같은 사용감

- 세션 검색·고정, 이미지 붙여넣기(Ctrl+V), 끌어놓기, `@에이전트` 멘션, `/스킬` 명령. → [설명서](docs/guide/README.ko.md#session)
- 복사 버튼이 붙은 마크다운, 다시 보내기·고쳐 쓰기, 대화를 `.md`로 내보내기, 다크 모드. → [설명서](docs/guide/README.ko.md#session)
- **스킬**은 Claude·Codex·공용(`~/.agents`) 스킬 폴더에서 자동으로 찾아오고, **MCP 커넥터**는 에이전트별로 주입되며, **플러그인**은 에이전트·팀·스킬·커넥터·스킨을 JSON 파일 하나로 묶습니다. → [설명서](docs/guide/README.ko.md#agents)
- 기존 Claude Code·Codex 세션을 **가져와서 맥락 손실 없이 이어서** 작업합니다. Claude는 갈래(포크)로 이어 가서 원래 기록이 그대로 남고, Gemini CLI·Hermes 세션은 불러올 수 없습니다. → [설명서](docs/guide/README.ko.md#import)
- **다른 AI에게 세션 넘기기:** AI 호출 없이 최근 대화, 앞 대화에서 이번 요청에 맞게 고른 부분, 그리고 파일을 읽을 수 있으면 대화 전체가 담긴 파일을 넘깁니다. Codex와 Gemini CLI에 폴더를 여는 것은 두 CLI의 명령줄 옵션과 테스트용 가짜 CLI로 확인했고, 실제 실행으로는 확인하지 않았습니다. → [설명서](docs/guide/README.ko.md#import)
- **우클릭 메뉴:** 메시지나 선택한 글을 복사·인용하고, 에이전트에게 지시하거나 설정을 열거나 상태를 볼 수 있습니다. 글 입력칸은 브라우저 기본 메뉴를 그대로 씁니다. → [설명서](docs/guide/README.ko.md#session)
- **사용량 한눈에:** 화면 오른쪽 아래에 작은 표시가 있어 AI별로 가장 많이 찬 한도와 오늘 쓴 토큰을 보여 줍니다(사용량 화면에서는 숨깁니다). → [설명서](docs/guide/README.ko.md#usage)
- **긴 대화도 가볍게:** 긴 대화는 최근 40개 메시지만 그리고, 이전 메시지는 버튼으로 불러옵니다. → [설명서](docs/guide/README.ko.md#session)
- 화면 언어: 한국어, 영어, 중국어(간체), 일본어. → [설명서](docs/guide/README.ko.md#skins)

| 다크 모드 | 작성 중 실시간 사용량 |
|---|---|
| ![실행이 끝난 뒤 크루 마을의 다크 모드 화면](docs/screens/ko/app-dark.png) | ![답변 작성 중 추정 토큰 수와 단계별 진행이 보이는 채팅 화면](docs/screens/ko/app-done.png) |
| 복사 가능한 코드 블록이 있는 다크 모드 | 작성 중에는 토큰을 추정하고, 턴이 끝나면 실제 값으로 바꿉니다 |

## 🤖 지원하는 AI

| AI | 연결 방식 | 설치 | 로그인 |
|---|---|---|---|
| **Claude Code** | 공식 CLI, 내 구독 또는 Anthropic API 키 | `npm i -g @anthropic-ai/claude-code` | 설정 → AI 계정 → **로그인**(터미널이 열리면 `/login` 입력) |
| **OpenAI Codex CLI** | 공식 CLI, 내 ChatGPT 계정 또는 OpenAI API 키 | Codex CLI | `codex login` |
| **Gemini CLI** | 공식 CLI + Gemini API 키 | `npm i -g @google/gemini-cli` | 설정 → API 키·로컬 모델 → Gemini CLI 키 |
| **Nous Hermes Agent** | 공식 CLI | Hermes Agent | `hermes model` |
| **ACP 에이전트** | Agent Client Protocol (stdio) | Gemini CLI, Antigravity CLI, Hermes, OpenCode, Goose, Qwen Code 등 | 설정 → API 키·로컬 모델 → ACP 에이전트(프리셋 버튼) |
| **OpenAI 호환 API** | HTTPS API | 없음 | 설정 → API 키·로컬 모델: OpenAI, OpenRouter, Nous Portal, xAI, Gemini API |
| **로컬 모델** | 내 PC의 HTTP 서버 | Ollama, LM Studio, llama.cpp, vLLM, Jan 중 하나 | 필요 없음. 서버가 켜져 있으면 자동으로 찾고, 다른 주소는 설정에서 추가 |

설정 → **AI 계정**에서 CLI별 설치 여부·버전·로그인 계정·지원 노력 단계를 확인할 수 있습니다.

## 🧭 동작 방식

```mermaid
flowchart LR
  UI["앱 창<br/>Preact + htm · SVG 사무실"] <-->|"REST + SSE (토큰)"| S["로컬 서버<br/>127.0.0.1 · Node.js 기본 모듈"]
  S <-->|"args / stdin → stdout"| C["공식 CLI<br/>claude · codex · gemini · hermes"]
  S <-->|"ACP (JSON-RPC)"| P["ACP 에이전트<br/>gemini --acp · hermes acp · opencode · goose"]
  S <-->|HTTPS| A["OpenAI 호환 API"]
  S <-->|"localhost HTTP"| L["로컬 모델<br/>Ollama · LM Studio · llama.cpp · vLLM · Jan"]
  S --- D[("~/.office-crew<br/>JSON 파일")]
```

1. 에이전트 또는 팀에게 메시지를 보냅니다.
2. 실행 엔진(오케스트레이터)이 단계를 진행합니다. 각 에이전트는 자기 모델·노력·권한·스킬·커넥터로 실행되는 CLI 프로세스 또는 API 호출입니다.
3. 스트리밍 출력은 Server-Sent Events(SSE)를 통해 채팅 메시지·도구 블록·사용량·사무실 애니메이션으로 바뀝니다.
4. 이어하기를 지원하는 CLI(Claude Code, Codex)는 에이전트마다 세션 ID를 저장해 다음 턴에서 같은 대화를 이어 갑니다. 나머지는 최근 대화를 프롬프트에 넣어 맥락을 잇습니다.

자세한 설계와 프로바이더 어댑터 계약은 [docs/DESIGN.md](docs/DESIGN.md)에 있습니다.

## ⚖️ 비교

특정 제품이 아니라 일반적인 도구 유형과 비교한 표입니다. 유형마다 좋은 도구가 많으니 작업 방식에 맞는 것을 고르세요.

| | **오피스 크루** | 단일 CLI용 GUI | 시각적 워크플로 빌더 | 다중 모델 채팅 UI |
|---|---|---|---|---|
| 로그인된 공식 CLI 실행 | ✅ | CLI 하나 | 주로 API 키 | 주로 API 키 |
| 한 번의 실행에서 여러 회사 AI 혼용 | ✅ | 주로 한 회사 | 자주 지원 | 도구마다 다름 |
| 단계별 팀 + 병렬 에이전트 | ✅ | 드묾 | 핵심 기능 | 드묾 |
| 승인 게이트·실행 중 지시 | ✅ | 도구마다 다름 | 도구마다 다름 | 제한적 |
| 에이전트별 모델·노력·권한 | ✅ | 세션 단위 | 노드 단위 | 채팅 단위 |
| 각 에이전트 작업 상황 시각화 | ✅ 애니메이션 사무실 | 터미널·로그 화면 | 노드 그래프 | 대화 기록 |
| 로컬 모델 | ✅ | 도구마다 다름 | 자주 지원 | 자주 지원 |
| 런타임 의존성 | 0개 | 도구마다 다름 | 도구마다 다름 | 도구마다 다름 |

## 📜 계정 사용 원칙

오피스 크루는 각 서비스의 규칙 안에서 쓰도록 만들었습니다. 요약하면 다음과 같습니다.

- **수정하지 않은 공식 도구만.** 오피스 크루는 사용자가 설치한 CLI를 별도 프로세스로 실행할 뿐이며, 터미널에서 직접 실행하는 것과 같습니다. CLI를 고치거나 흉내 내지 않습니다.
- **로그인은 CLI에 그대로.** 오피스 크루는 CLI 로그인 토큰(예: `~/.claude/.credentials.json`, `~/.codex/auth.json`)을 읽거나, 복사하거나, 저장하거나, 중계하지 않습니다. `~/.claude.json`에서는 MCP 서버 목록만 가져다 씁니다. 로그인은 언제나 터미널 창에서 각 회사의 CLI로 합니다(오피스 크루가 창을 열어 줄 수 있습니다).
- **한 사람, 한 PC.** 구독 로그인은 내 PC에서 나 혼자 쓰는 용도입니다. 오피스 크루로 계정을 나눠 쓰거나 다른 사람에게 서비스로 제공하지 마세요.
- **제품·팀·무인 실행은 API 키로.** 다른 사람을 위한 제품을 만들거나, 회사에서 쓰거나, 사람 없이 돌린다면 Claude Code와 Codex의 결제 방식을 **API 키**로 바꾸세요(설정 → AI 계정 → 결제 방식). Anthropic은 승인 없이 제3자 제품이 claude.ai 로그인이나 구독 한도를 제공하지 않도록 요청하고, OpenAI는 프로그램에서 Codex를 쓸 때 API 키를 권장합니다.
- **Google:** Gemini CLI의 개인 Google 로그인(Gemini Code Assist for individuals)은 2026-06-18에 끝나서(유료 API 키는 계속 쓸 수 있습니다), 오피스 크루는 Gemini API 키를 씁니다. 안티그래비티 CLI는 ACP 에이전트로 추가할 수 있습니다(설정 → API 키·로컬 모델 → ACP 에이전트). 오피스 크루는 그 CLI에서 직접 한 로그인 그대로, 수정하지 않은 `agy acp`를 띄우며(약관이 허용하는 방식), 로그인 토큰 자체는 쓰지 않습니다. 이 CLI는 작업 폴더 밖 파일을 묻지 않고 쓰기 때문에, 읽기 전용·기본(둘 다 그 CLI의 plan 모드에서 읽기 전용으로 돕니다)·자동 판단·전부 허용 권한에서만 실행하고 파일 편집 허용 권한으로는 실행하지 않습니다. 이 CLI는 plan 모드에서 파일을 하나씩 읽을 수만 있고 폴더 목록을 볼 수 없어서, 읽기 전용 실행에는 작업 폴더의 파일 이름 목록을 프롬프트에 붙입니다(이름만, 내용은 넣지 않고 점 파일·`node_modules`·키 파일은 뺍니다). 그 이름은 프롬프트와 함께 Google로 갑니다. 방의 한 번 실행에는 붙이지 않습니다.
- **Hermes:** Hermes의 제공자로 Anthropic을 고르면 Hermes가 Claude Code 로그인 토큰을 가져다 쓸 수 있습니다. 대신 Anthropic API 키나 다른 제공자를 지정하세요.
- 오피스 크루는 Anthropic, OpenAI, Google, Nous Research와 관련이 없습니다.

약관은 바뀔 수 있고, 이 요약은 법률 자문이 아닙니다. 이용 전 각 서비스의 최신 약관을 확인하세요.

## 🔒 보안과 개인정보

- **로컬 전용.** 서버는 `127.0.0.1`에만 바인딩되고, `Host`나 `Origin`이 앱 자신이 아닌 요청은 거부합니다(DNS 리바인딩과 다른 사이트에서 오는 호출 차단). 모든 API 호출에는 설치마다 만들어지는 토큰이 필요합니다. 예외는 바깥 에이전트용 방 전용 길 하나로, 방 참가 코드만 받고 그 방의 도구만 합니다.
- **안전한 렌더링.** 에이전트 출력은 이스케이프한 뒤 마크다운으로 그리므로, 응답 속 HTML이나 스크립트는 실행되지 않습니다.
- **비밀번호를 다루지 않습니다.** 로그인은 각 CLI가 직접 관리합니다. API 키는 데이터 폴더(`settings.json`)에만 저장되고 화면에는 끝 4자리만 보입니다. 커넥터·ACP 설정 중 이름이 비밀값처럼 보이는 항목(token·key·secret·password 등)도 같은 방식으로 가립니다.
- **원격 수집(텔레메트리) 없음.** 서버가 밖으로 보내는 요청은 사용자가 설정한 API 주소와 로컬 모델 서버로 가는 것뿐입니다. 예외는 하나이고 기본으로 꺼져 있습니다: 라우팅 화면의 "공개 모델 점수·가격"을 켜면 OpenRouter 의 공개 모델 목록과 LMArena 순위표(허깅페이스)를 하루 한 번 받습니다. 키·쿠키·사용자 자료는 보내지 않고 요청 자체(IP 주소와 시각)만 남습니다. 다른 모드는 요청을 늘리지 않고 OpenRouter 키로 이미 받는 모델 목록만 다시 씁니다([결정 0053](docs/decisions/0053-public-model-scores-opt-in.md)). 각 CLI는 평소처럼 자기 서비스와 통신합니다.
- **권한에 주의하세요.** "전부 허용"과, Gemini CLI·ACP 에이전트의 "자동 판단"은 에이전트가 묻지 않고 명령을 실행하게 하므로, 믿을 수 있는 폴더에서만 쓰세요.

취약점을 발견했다면 [SECURITY.md](SECURITY.md)를 참고해 주세요.

## ❓ 자주 묻는 질문

**AI 서비스 약관상 써도 되나요?**
오피스 크루는 대신 로그인하거나, 계정을 중계하거나, 인증 정보를 공유하지 않습니다. 사용자가 설치하고 로그인한 공식 CLI를 사용자 PC에서 터미널로 직접 실행할 때와 같은 방식으로 실행할 뿐입니다. 자동화나 제3자 도구에 관한 조항을 포함해, 각 서비스의 약관을 지키는 책임은 사용자에게 있습니다. 조직이나 상업적 용도라면 API 키 방식을 권장합니다. 오피스 크루가 지키는 원칙은 [계정 사용 원칙](#-계정-사용-원칙)에 정리했습니다. 오피스 크루는 Anthropic, OpenAI, Google, Nous Research와 관련이 없습니다.

**비용은 얼마나 드나요?**
오피스 크루 자체는 AGPL로 무료입니다. 사용량은 각 CLI를 직접 쓸 때와 똑같이 내 구독이나 API 키에서 차감됩니다. 사용량 패널에서 토큰과 계정 한도를 실시간으로 확인할 수 있고, 라우팅 프로필을 **경제**로 두면 더 저렴한 모델을 고릅니다.

**오프라인이나 로컬 모델만으로도 쓸 수 있나요?**
네. Ollama, LM Studio, llama.cpp, vLLM, Jan은 켜져 있으면 자동으로 인식합니다. 화면에 쓰는 Preact와 htm도 저장소에 포함돼 있어 CDN에서 아무것도 불러오지 않습니다.

**CLI를 전부 설치해야 하나요?**
아닙니다. 필요한 것만 설치하면 됩니다. 자동 라우팅은 로그인된 AI만 고려합니다.

**어떤 운영체제에서 돌아가나요?**
오피스 크루는 Windows에서 개발하며, CI에서 Windows·Linux·macOS(Node.js 20, 22)로 테스트를 돌립니다. 데스크톱 앱은 Windows x64, macOS(Apple 실리콘·인텔), Linux x64용으로 만듭니다. 앱 창은 Edge나 Chrome을 쓰고, 둘 다 없으면 기본 브라우저로 엽니다.

## 🗺️ 로드맵

- [ ] npm 배포와 `npx office-crew`
- [ ] 지원 프로바이더 확대
- [ ] 팀 템플릿 갤러리
- [ ] 모바일 컴패니언 앱

아이디어와 투표는 [Issues](https://github.com/yw8837/office-crew/issues)에 남겨 주세요.

## 🤝 기여하기

버그 제보, 프로바이더 어댑터, 스킨, 번역 모두 환영합니다. [CONTRIBUTING.md](CONTRIBUTING.md)부터 읽어 주세요. 테스트는 가짜 CLI로 돌기 때문에 `npm test`는 AI 사용량을 쓰지 않습니다.

```bash
npm test
```

[행동 강령](CODE_OF_CONDUCT.md)을 지켜 주세요. 변경 내역은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.

## 📄 라이선스

오피스 크루는 **이중 라이선스**입니다.

- [GNU AGPL-3.0-only](LICENSE): 개인 사용, 학습, 연구, 사내 도구, AGPL을 지키는 오픈소스(무료).
- **상업 라이선스**: 소스를 공개하지 않는 제품, 수정한 소스를 공개하지 않는 호스팅 서비스, 그 밖의 조건이 필요한 경우. [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)를 참고하세요.

포함된 서드파티 코드(Preact: MIT, htm: Apache-2.0)는 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)에 정리돼 있습니다. 각 제품 이름은 해당 소유자의 상표입니다.

## ⭐ 스타 추이

[![Star History Chart](https://api.star-history.com/svg?repos=yw8837/office-crew&type=Date)](https://star-history.com/#yw8837/office-crew&Date)
