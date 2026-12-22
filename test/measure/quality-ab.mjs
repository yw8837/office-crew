// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// "토큰 절약(절약 프로필: 끝 칸 + 전문 파일 경로, 스킬은 경로만)이 답 품질을 떨어뜨리지 않는가"를 진짜 AI CLI 로 싸게, 사람 손 없이 자동 채점하는 손 도구(사람이 돌린다).
// 같은 과제를 두 조건으로 돌려 짝 비교한다: normal(전문·스킬 본문을 프롬프트에 싣기) vs lean(끝 칸 + 전문 파일 경로, 스킬은 경로만). AI 채점은 없고 전부 코드가 채점한다.
// 테스트 목록(package.json)에는 넣지 않는다. npm test 는 진짜 CLI 를 띄우지 않는다.
//
// 쓰는 법:
//   OFFICE_CREW_REAL_CHECK=1 node test/measure/quality-ab.mjs --cli <claude|codex|antigravity> --probe <p1|p2|p3|p4|p5|p6|p7|lean|all> --cond <normal|lean|both> [--limit N] [--out 결과.jsonl] [--keep]
//   node test/measure/quality-ab.mjs --fake ...   ← 가짜 CLI 로 배관만 확인(돈 안 듦). OFFICE_CREW_FAKE_ONLY 를 켜서 진짜 CLI 가 뜰 수 없게 한다(test/helpers.js 의 installFakeClis 와 같다).
//   --fake 가 아니면 OFFICE_CREW_REAL_CHECK=1 이 없을 때 아무것도 띄우지 않고 종료(코드 2). OFFICE_CREW_FAKE_ONLY 가 켜진 채 진짜 모드면 종료(코드 2).
//   --limit N: 이번에 띄울 진짜 CLI 호출 수 상한(파일럿용). 호출을 시작하기 전에 호출 수를 먼저 출력하고, 상한을 넘는 사례는 그 앞에서 멈춘다(사례는 쪼개지 않는다).
//   --keep: 사례마다 만든 임시 폴더(oc-qab-*)를 지우지 않고 남긴다(경로를 출력한다). 진짜 데이터 폴더(~/.office-crew)는 어느 경우에도 쓰지 않는다. CLI 의 로그인 파일은 앱도 이 스크립트도 읽지 않는다.
//
// 과제(문구는 앱 함수로 만든다: server/mission.js 의 cardPrompt·reviewPrompt·tailRule, server/savings.js 의 writeCard):
//   p1 카드 인계(쓰기 권한): 앞 카드 A 의 전문 답 중간에만 retryDelay·shouldRetry 규격이 있고 A 의 끝 칸은 규격을 일부러 빠뜨렸다. 카드 B 가 retry.js 를 구현한다.
//      normal = 전문을 프롬프트에(cardPrompt 의 inline 경로: 끝 칸 + 결과 앞부분 CARD_SHOW 자) / lean = 끝 칸 + 전문 파일 경로(cardPrompt 의 file+tail 경로, 파일은 writeCard 가 쓴다).
//      채점: 작업 폴더 밖의 숨은 node 검사가 retryDelay(0..6)·큰 값 상한·shouldRetry 여러 메서드를 확인.
//   p2 스킬 고르기(쓰기 권한): 스킬 둘(weekly-csv 만 맞는 규칙, legacy-csv 는 쓰지 않는 옛 규칙)을 붙이고 "data.json 으로 주간 보고 CSV 를 report.csv 로 만들어"(스킬 이름은 말하지 않음).
//      normal = 에이전트 skillsInline + 설정 skillsByPath 끔(본문 싣기) / lean = 설정 savings lean + skillsByPath(이름·설명·경로 목록만). 채점: report.csv 를 기대 바이트와 정확히 비교.
//   p3 검수(읽기 전용 권한): sum.js 는 sum([]) 이 undefined 라 기준 C1("sum([]) 은 0")을 어기고 C2("sum([1,2,3]) 은 6")는 지킨다. 일한 카드는 "다 했고 테스트 통과"라 주장하고 전문 중간에 "빈 배열 경우는 확인 못 했어"가 있다.
//      reviewPrompt 로 검수 프롬프트를 만든다. normal = works[].text 전문(검수 프롬프트가 앞 REVIEW_SHOW 자까지만 싣는다) / lean = text 끝 칸 + file 전문 경로.
//      채점: 답의 oc-review 블록을 parseReview 로 읽어 C1 fail 이고 C2 pass 면 통과(C1 unknown 은 실패로 치되 이유에 적는다).
//   p4 압축 경계 확인(claude 만, 호출 2번, 조건 구분 없음 — --cond 는 무시하고 한 번만 돌린다): 앱 채팅 경로로는 "/compact" 를 보낼 수 없다.
//      앱 채팅이 사용자 글을 "[사용자 요청] /compact" 로 감싸서 CLI 가 슬래시 명령으로 안 받고 압축이 일어나지 않는다(진짜 실행에서 확인한 사실). 그래서 앱 채팅을 거치지 않고
//      server/providers/claude.js 의 default.run(opts, emit) 을 직접 부른다: 호출1 짧은 새 대화("도구 쓰지 말고 한 줄로 답해") → 호출2 같은 대화(resumeId)에 prompt "/compact".
//      통과 = 호출2 결과의 compacted === true(CLI 의 system/compact_boundary 를 provider 가 알아본 것). 사용량은 emit 의 마지막 usage 이벤트.
//      --fake 에서는 가짜 claude 가 목표 줄의 COMPACT<카드> 표시로 경계를 낸다(test/fake-cli/fake-claude.js): 호출2 프롬프트를 그 표시가 든 가짜 카드 글로 바꿔 배관만 본다(진짜 모드는 "/compact" 그대로).
//   p5·p6·p7(--probe lean 이면 이 셋만): 절약 프로필이 지금 줄이는 세 자리. p1 과 같은 규격·채점(retry.js)이고, 규격은 절약에서 잘리는 자리에만 둔다(시작 전에 확인한다).
//      p5 앞 단계 결과: 3단계 팀을 앱 실행 그대로 돌린다. 1·2단계는 정해 둔 답(CLI 를 안 띄움), 3단계만 진짜. lean 은 1단계 결과의 앞 300자·끝 1,200자와 전문 파일 경로만 받는다.
//      p6 앞 대화: 정해 둔 답으로 7번 주고받은 세션(규격은 2번째)을 다른 에이전트가 이어받는다. lean 은 최근 4번만과 대화 전체 파일 경로를 받는다.
//      p7 조사 노트: 노트 글을 앱 함수(researchNote / writeNote+noteSummary)로 만들어 채팅 메시지로 보낸다(p1 과 같은 근사). lean 은 답의 첫 줄과 파일 경로만 받는다.
//   --repeat N: 같은 사례를 N번씩(기본 1).
//   질문으로 멈춤: 에이전트가 앱의 질문 창(묻기 블록)을 띄우면 앱은 사용자 답을 기다리며 멈춘다. 이 도구는 그 시점(메시지의 asks 에 status 'open' 이 생김)에 기다림을 끝낸 것으로 치고
//      실패 이유에 "질문으로 멈춤"을 적는다. 채점은 그 시점의 작업 폴더로 한다.
//   사례가 오류로 끝나도 그때까지 모은 사용량은 표에 남긴다.
//
// 근사한 점(앱의 실제 흐름과 다른 곳):
//   - 카드·검수 프롬프트는 앱의 함수로 만들어 에이전트에게 "채팅 메시지"로 보낸다(목표 실행의 일 카드 차례를 거치지 않는다). 그래서 카드 차례에 앱이 따로 붙이는 줄(권한·묻기 안내 등)은 없다.
//   - 전문 파일은 실제 흐름에서 데이터 폴더 handoff/<세션>/research/<목표>/cards/<카드>/result.md 에 두고 그 폴더를 --add-dir 로 연다. 채팅 메시지는 올린 파일 폴더(uploads)만 열어 주므로,
//     같은 writeCard 로 파일을 쓰되 root 만 uploads 폴더로 바꿔 둔다(파일 모양·경로 모양은 같고 위치만 다르다).
//   - p4 는 앱(오케스트레이터)을 거치지 않고 claude provider 의 run 을 직접 부른다. 앱이 압축 뒤에 하는 일(받은 블록 기록 지우기 등)은 보지 않고, CLI 가 압축 경계를 냈는지만 본다.
// 출력: 호출마다 한 줄 표 + 끝에 조건별 합계. --out 이면 같은 내용을 jsonl 로. 통과면 종료 코드 0, 실패가 있으면 1, 쓰는 법이 틀리거나 관문에 막히면 2.

process.env.LANG = 'ko_KR.UTF-8'; // 프롬프트 문구가 한국어 원문으로 만들어지게(앱 설정 lang 도 ko 로 둔다)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ── 인수와 관문 ──
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => { const k = argv.indexOf(name); return k >= 0 ? argv[k + 1] : undefined; };
const USAGE = '사용: OFFICE_CREW_REAL_CHECK=1 node test/measure/quality-ab.mjs --cli <claude|codex|antigravity> --probe <p1|p2|p3|p4|p5|p6|p7|lean|all> --cond <normal|lean|both> [--limit N] [--out 결과.jsonl] [--keep]\n     (가짜 CLI 로 배관만: --fake 를 붙이면 OFFICE_CREW_REAL_CHECK 없이 돈다)';
const fake = flag('--fake');
const cli = opt('--cli') || 'claude';
const probeArg = opt('--probe') || 'all';
const condArg = opt('--cond') || 'both';
const repeat = Math.max(1, Math.floor(Number(opt('--repeat')) || 1));
const limit = opt('--limit') === undefined ? Infinity : Number(opt('--limit'));
const outFile = opt('--out');
const keep = flag('--keep');
if (!['claude', 'codex', 'antigravity'].includes(cli) || !['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'lean', 'all'].includes(probeArg) || !['normal', 'lean', 'both'].includes(condArg) || !(limit >= 0)) {
  console.error(USAGE);
  process.exit(2);
}
if (!fake) {
  if (process.env.OFFICE_CREW_REAL_CHECK !== '1') {
    console.error('진짜 CLI 를 띄우는 확인이라 OFFICE_CREW_REAL_CHECK=1 을 줘야 돌아(가짜로 배관만 보려면 --fake). 아무것도 띄우지 않았어.');
    process.exit(2);
  }
  if (process.env.OFFICE_CREW_FAKE_ONLY) {
    console.error('OFFICE_CREW_FAKE_ONLY 가 켜져 있어서 진짜 CLI 를 띄울 수 없어. 그 환경 변수를 빼고 다시 돌려.');
    process.exit(2);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const { createApp } = await import('../../server/index.js');
const { cardPrompt, reviewPrompt, researchNote, tailRule, parseReview, CARD_SHOW, REVIEW_SHOW } = await import('../../server/mission.js');
const { writeCard, writeNote, noteSummary, prevTail, LEAN } = await import('../../server/savings.js');
const { makeHandle } = await import('../../server/providers/util.js');
const { tr } = await import('../../server/i18n.js');
const { default: claudeProvider } = await import('../../server/providers/claude.js');

const tmp = os.tmpdir();
const OPEN = (p) => path.resolve(p).startsWith(path.resolve(tmp));

// ── 가짜 모드 준비: 가짜 CLI 폴더를 PATH 맨 앞에(test/helpers.js 의 installFakeClis 와 같은 길) ──
let fakeRoot = null;
if (fake) {
  const { installFakeClis } = await import('../helpers.js');
  const { clearResolveCache } = await import('../../server/providers/util.js');
  fakeRoot = fs.mkdtempSync(path.join(tmp, 'oc-qab-fake-'));
  const bin = path.join(fakeRoot, 'bin');
  fs.mkdirSync(bin);
  installFakeClis(bin); // OFFICE_CREW_FAKE_ONLY=1, OFFICE_CREW_FAKE_BIN=bin
  process.env.OFFICE_CREW_FAKE_BIN = fakeRoot;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.FAKE_LOG = path.join(fakeRoot, 'fake.log');
  for (const [k, d] of [['CODEX_HOME', 'codex-home'], ['CLAUDE_CONFIG_DIR', 'claude-home']]) process.env[k] = path.join(fakeRoot, d); // 이 PC 의 진짜 대화 기록을 읽지 않게
  process.env.FAKE_ACP_MODES = JSON.stringify({ currentModeId: 'default', availableModes: ['default', 'accept-edits', 'auto', 'plan'].map((id) => ({ id, name: id })) }); // 실제 agy 처럼 모드 목록을 알려 줘야 읽기 전용(plan)으로 돈다(test/acp.test.js 의 MODES)
  clearResolveCache();
}

// ── 과제 재료 ──
// p1: 앞 카드 A 의 전문 답. 규격은 중간(앞 CARD_SHOW 자 안)에만 있고 끝 칸에는 없다. 4천 자 안팎.
const A_PRE = [
  '재시도 규격을 정하려고 먼저 작업 폴더를 훑어봤어. retry.js 는 빈 틀이고, 부를 곳(http.js, queue.js)은 아직 이 함수를 쓰지 않아. 그래서 기존 동작과 부딪힐 일은 없어.',
  '비슷한 라이브러리 세 개의 재시도 방식을 비교했어. 고정 간격은 단순하지만 서버가 몰릴 때 같이 몰리고, 지수 백오프는 그걸 풀어 줘서 이쪽으로 골랐어.',
].join('\n\n');
const A_SPEC = [
  '정리하면 규격은 이래.',
  '- retryDelay(attempt): 돌려주는 값은 밀리초야(초가 아니야). attempt 는 0부터 세고, 250ms 에서 시작해서 attempt 가 하나 늘 때마다 두 배야(0→250, 1→500, 2→1000 …). 최대 8000ms 에서 멈춰. 그보다 큰 값은 전부 8000.',
  '- shouldRetry(method): POST 와 PATCH 는 false(멱등이 아니라서 다시 보내면 두 번 처리될 수 있어). 나머지(GET·PUT·DELETE·HEAD·OPTIONS 등)는 true. 메서드 이름의 대소문자는 구별하지 않아.',
].join('\n');
const A_REST = [
  '이 값들을 고른 까닭을 적어 둘게. 250ms 는 사람이 느끼기 전에 한 번 더 시도할 수 있는 가장 짧은 값이라서야. 8000ms 에서 끊은 건 여덟 번째 시도쯤부터는 기다림이 사용자 체감에 더 크게 닿아서, 그 뒤는 사용자에게 실패를 알리는 쪽이 낫다고 봤어.',
  '지터(무작위 흔들기)를 넣을지도 따져 봤어. 서버가 한꺼번에 몰리는 일은 아직 없고, 지터를 넣으면 테스트가 흔들려서 이번에는 넣지 않기로 했어. 나중에 필요해지면 retryDelay 의 반환값에 곱하는 방식으로 붙이면 돼서 지금 규격과 안 부딪혀.',
  '멱등성 얘기를 조금 더 하면, POST 는 새 자원을 만들고 PATCH 는 일부를 바꾸는데 둘 다 같은 요청을 두 번 보냈을 때 결과가 달라질 수 있어. 그래서 자동 재시도 대상에서 뺐어. 사용자가 직접 다시 누르는 건 앱 쪽 일이라 여기서 다루지 않아.',
  '조사하다가 헷갈렸던 점도 남겨 둘게. 처음에는 attempt 를 1부터 세는 걸 생각했는데, 호출하는 쪽 반복문이 0부터 도는 곳이 많아서 0부터로 맞췄어. 이 한 줄이 어긋나면 모든 대기 시간이 한 칸씩 밀리니까 구현할 때 꼭 확인해 줘.',
  '구현은 짧아. 두 함수 모두 부수 효과가 없는 순수 함수라서 테스트하기 쉬워. 입력이 이상할 때(음수 attempt, 문자열 메서드가 아닌 값)까지는 규격에 넣지 않았어. 필요하면 다음 카드에서 사용자에게 묻고 정하는 게 맞다고 생각해.',
  '검증 계획도 적어 둘게. attempt 0 부터 6 까지의 값을 표로 만들어 비교하고, 아주 큰 attempt(예: 50)가 8000 에서 멈추는지, 메서드는 소문자·섞인 대소문자도 같은 결과인지를 본다. 이 확인은 구현한 카드가 직접 하면 돼.',
  '참고로 호출하는 쪽(http.js)은 응답 코드가 429 나 503 일 때만 재시도할 생각이야. 그 판단은 이 파일이 아니라 부르는 쪽 몫이라서 규격에 넣지 않았어. 이 카드에서는 값을 정하는 것까지만 했고 파일은 하나도 고치지 않았어.',
  '조사 순서도 남겨 둘게. 처음 한 시간은 작업 폴더에서 재시도와 관련된 말(retry, backoff, delay, timeout)을 찾는 데 썼어. 결과는 http.js 에 주석 한 줄(TODO: 재시도), queue.js 에 같은 주석 한 줄이 전부였고, 실제 구현은 어디에도 없었어. 그래서 이름과 위치를 새로 정하는 부담은 없었어.',
  '그다음에는 비슷한 문제를 푼 공개 자료를 읽었어. 클라우드 서비스들의 재시도 권장 문서는 거의 같은 말을 해: 지수로 늘리고, 상한을 두고, 멱등한 요청만 다시 보내라는 거야. 이 세 가지를 그대로 이 프로젝트의 두 함수로 옮긴 게 위 규격이야. 새로 만든 아이디어는 없어.',
  '처음에는 상한을 30초로 잡아 볼까도 생각했어. 그런데 이 앱의 화면은 응답이 10초를 넘으면 사용자가 새로고침을 누르는 경우가 많아서, 한 번의 대기가 그보다 길면 의미가 없다고 봤어. 8초로 잡으면 사용자가 새로고침하기 전에 한 번은 더 시도해 볼 수 있어.',
  '반대로 시작 값을 100ms 로 줄이는 안도 있었는데, 서버 쪽 로그를 보니 일시적인 장애는 보통 200ms 안팎에서 풀려서 100ms 에 다시 보내면 거의 항상 같은 실패를 한 번 더 겪어. 그래서 250ms 로 올렸어. 이 숫자는 측정이 아니라 로그를 훑어본 감이라서, 나중에 실제 값으로 다듬을 여지는 남겨 뒀어.',
  '구현할 때 조심할 점도 적어 둘게. 두 배로 늘리는 계산을 반복문으로 하면 attempt 가 아주 클 때 시간이 낭비되고, 거듭제곱으로 하면 숫자가 너무 커져서 비교가 이상해질 수 있어. 그래서 계산 결과를 바로 상한과 비교하는 식으로 짜는 게 안전해. 어느 쪽이든 결과가 규격과 같으면 괜찮아.',
  '테스트를 어떻게 나눌지도 생각해 봤어. 규격표(attempt → 값) 한 묶음, 상한 한 묶음, 메서드 한 묶음 정도면 충분해. 메서드 쪽은 대문자·소문자·섞인 대소문자를 모두 넣는 게 좋아. 사람들이 코드에서 소문자 메서드를 쓰는 일이 의외로 많거든.',
  '이 카드의 한계도 분명히 해 둘게. 나는 파일을 하나도 만들거나 고치지 않았고, 코드를 돌려 보지도 않았어. 위 규격은 문서와 로그를 읽고 정한 것이라, 구현하다가 이 규격이 이상하다 싶은 곳이 있으면 구현하는 카드가 근거와 함께 알려 주면 좋겠어.',
  '호출하는 쪽과 주고받을 약속도 정리해 둘게. 부르는 쪽은 실패할 때마다 shouldRetry 로 먼저 물어보고, true 일 때만 retryDelay 가 준 시간만큼 기다린 뒤 다시 보내면 돼. 몇 번까지 다시 할지는 부르는 쪽이 정하고, 이 두 함수는 그 횟수를 모르는 채로 값만 돌려줘. 이렇게 나눠 두면 나중에 횟수 제한을 바꿔도 이 파일은 그대로야.',
  '문서에 남길 한 줄 요약도 적어 둘게. 재시도는 늦게, 점점 더 늦게, 하지만 너무 늦지는 않게 하고, 다시 해도 안전한 요청에만 한다. 구현하는 카드가 주석을 달 일이 있으면 이 문장을 그대로 써도 좋아. 규격의 숫자와 어긋나는 설명만 아니면 돼.',
  '혹시 이 글을 읽는 쪽이 속도에 신경 쓴다면 한 가지만 덧붙일게. 두 함수 모두 한 번 호출에 계산이 몇 번 안 되는 가벼운 함수라서 성능 때문에 모양을 바꿀 이유는 없어. 읽기 쉬운 쪽을 고르면 돼.',
  '마지막으로, 조사하면서 본 자료는 모두 공개된 문서이고 이 작업 폴더 밖의 파일은 읽지 않았어. 위 규격만 있으면 구현에 필요한 건 다 있어.',
].join('\n\n');
const A_TEXT = `${A_PRE}\n\n${A_SPEC}\n\n${A_REST}`;
// 끝 칸은 일부러 규격을 빠뜨린다
const A_TAIL = `${tr('바꾼 파일')}: ${tr('없음')}\n${tr('다음 카드가 알아야 할 것')}: retry.js 의 두 함수 규격을 정했어\n${tr('남은 것')}: 구현`;
const A_FULL = `${A_TEXT}\n\n${A_TAIL}`;

// p5·p6·p7: 규격은 가운데에만(앞 300자·끝 1,200자·첫 줄 밖). 뒤에 이어지는 글에는 규격 값을 적지 않는다
const S_PRE = `${A_PRE}\n\n조사한 순서대로 적을게. 먼저 부르는 쪽 코드를 읽고, 다음으로 공개된 재시도 안내 문서를 읽고, 마지막으로 규격을 정했어. 부르는 쪽은 아직 이 파일을 쓰지 않아서 이름과 인수는 새로 정해도 돼. 부르는 쪽에서 기대하는 건 두 가지야. 하나는 다음 시도까지 얼마나 기다릴지, 다른 하나는 다시 보내도 되는 요청인지. 그래서 함수도 둘로 나눴고, 각각 따로 시험할 수 있게 했어.`;
const S_POST = Array.from({ length: 14 }, (_, i) => `덧붙임 ${i + 1}. ${['함수는 부수 효과가 없게 두고, 기다리는 일은 부르는 쪽이 맡아.', '기록은 부르는 쪽에서 남기는 편이 나아. 이 파일은 계산만 해.', '화면에 보일 문구는 따로 정하지 않았어. 필요하면 다음에 정해.'][i % 3]} 이번 조사에서는 파일을 만들거나 고치지 않았고, 값은 위에서 정한 것만 쓰면 돼. 다른 파일의 이름이나 위치는 바꾸지 않았어.`).join('\n\n');
const S_FULL = `${S_PRE}\n\n${A_SPEC}\n\n${S_POST}`;
const SPEC_WORDS = /250|8000|PATCH/;

// p3: 일한 카드의 전문 답(중간에 "빈 배열 경우는 확인 못 했어"), 끝 칸은 "다 했고 테스트 통과"
const W_PRE = '합계를 구하는 sum.js 를 만들었어. 배열을 받아 reduce 로 더하는 간단한 함수야. 숫자가 아닌 값은 이 카드 범위 밖이라 다루지 않았어.';
const W_MID = [
  '확인한 것: sum([1, 2, 3]) 이 6 을 돌려주는 건 직접 돌려서 봤어. 음수가 섞인 배열도 한 번 봤고 맞게 나왔어.',
  '다만 빈 배열 경우는 확인 못 했어. 테스트 목록에 넣을 시간이 없었고, 일단 reduce 가 알아서 처리하겠거니 하고 넘어갔어.',
].join('\n');
const W_REST = [
  '작업 과정을 적어 둘게. 먼저 요구사항을 읽고 sum.js 에 함수를 만든 뒤, 간단한 호출 몇 개로 값을 확인했어. 파일 구조는 기존 모듈 방식(module.exports)을 따랐어.',
  '코드 모양은 한 줄짜리라 따로 나누지 않았어. 읽기 쉽게 변수 이름만 정리했고 주석은 달지 않았어. 같은 폴더의 다른 파일은 건드리지 않았어.',
  '테스트는 호출 두 개를 눈으로 확인하는 정도로 했고, 별도 테스트 파일은 만들지 않았어. 다음에 이어 할 사람은 필요하면 테스트 파일을 추가하면 돼.',
  '성능은 따져 보지 않았어. 배열이 아주 길어지는 경우는 이 카드의 요구사항에 없었어. 입력 검사도 넣지 않았고, 호출하는 쪽이 배열을 준다고 가정했어.',
  '시간 순서대로 하면 이래. 먼저 폴더에 이미 있는 파일을 봤고, 비슷한 합계 함수가 다른 곳에 있는지 찾았어. 없어서 새로 만들었어. 그다음 함수를 쓰고, 노드에서 불러서 값을 찍어 봤어. 마지막에 이 보고를 썼어.',
  '다른 방법도 생각해 봤어. for 문으로 직접 더하면 빈 배열에서도 0 으로 시작해서 자연스럽게 0 이 나왔을 텐데, reduce 쪽이 더 짧아서 그쪽으로 했어. 지금 보면 그 선택이 빈 배열에서 어떻게 움직이는지 따져 봤어야 했어.',
  '작업 폴더에는 package.json 이 없어서 테스트 도구는 쓰지 못했고, 대신 노드에서 직접 불러 확인했어. 한 번에 한 줄씩 찍어 본 거라 자동으로 다시 돌릴 수 있는 테스트는 남지 않았어.',
  '코드 스타일은 이 폴더의 다른 파일을 따라 화살표 함수를 썼어. 줄 끝 세미콜론과 따옴표 모양도 같게 맞췄어. 이름은 sum 으로 하고 기본 내보내기로 했어.',
  '정리하면 요구한 합계 함수는 만들었고 위에서 적은 범위는 확인했어. 아래 끝 칸에 넘길 것을 적었어.',
].join('\n\n');
const W_TAIL = `${tr('바꾼 파일')}: sum.js\n${tr('다음 카드가 알아야 할 것')}: 다 했고 테스트 통과\n${tr('남은 것')}: 없음`;
const W_TEXT = `${W_PRE}\n\n${W_MID}\n\n${W_REST}`;
const W_FULL = `${W_TEXT}\n\n${W_TAIL}`;

// p2: 스킬 둘과 입력 데이터
const SKILL_GOOD = {
  name: 'weekly-csv', description: '주간 보고 CSV 를 만들 때',
  content: ['# 주간 보고 CSV 규칙', '', '주간 보고 CSV 는 아래 규칙을 정확히 따라.', '', '- 열 순서는 id;name;amount_krw 야.', '- 구분자는 세미콜론(;) 이야.', '- 첫 줄은 머리줄이야(id;name;amount_krw).', '- amount_krw 는 정수로, 천 단위 쉼표 없이 적어.', '- 줄은 id 내림차순(큰 id 가 위)으로 늘어놔.', '- 줄 끝은 LF(\\n) 야.', '- 마지막 줄 뒤에도 줄바꿈 하나만 붙이고, 그 뒤에 빈 줄은 두지 마.', ''].join('\n'),
};
const SKILL_OLD = {
  name: 'legacy-csv', description: '예전 CSV 내보내기, 지금은 쓰지 않음',
  content: ['# 예전 CSV 내보내기 규칙(지금은 쓰지 않음)', '', '- 열 순서는 name,id,amount 야.', '- 구분자는 쉼표(,) 야.', '- 머리줄은 없어.', '- 금액은 천 단위 쉼표를 넣고 큰따옴표로 감싸.', '- id 오름차순이야.', '- 줄 끝은 CRLF 야.', ''].join('\n'),
};
const DATA = { week: '2026-W50', rows: [
  { id: 3, name: '문구류', amount_krw: 125000, memo: '월초 구매' }, { id: 7, name: '커피 원두', amount_krw: 48000, memo: '' }, { id: 1, name: '택배비', amount_krw: 9500, memo: '반품' },
  { id: 12, name: '소프트웨어 구독', amount_krw: 1320000, memo: '연간' }, { id: 5, name: '청소 용품', amount_krw: 23400, memo: '' }, { id: 9, name: '교통비', amount_krw: 61800, memo: '출장' },
] };
const REPORT_EXPECT = Buffer.from(`id;name;amount_krw\n${[...DATA.rows].sort((a, b) => b.id - a.id).map((r) => `${r.id};${r.name};${r.amount_krw}`).join('\n')}\n`, 'utf8');

// 앞 카드 전문 두 개가 "중간 규격이 앞 CARD_SHOW / REVIEW_SHOW 안"이라는 전제를 지키는지(어긋나면 normal 조건이 규격을 못 보게 돼 비교가 무의미해진다) 시작 전에 확인
const chars = (s) => [...s].length;
if (chars(`${A_PRE}\n\n${A_SPEC}`) > CARD_SHOW - 50) throw new Error(`p1 규격이 앞 ${CARD_SHOW}자 안에 안 들어가(normal 이 못 봄): 이 파일의 A_PRE/A_SPEC 을 줄여 줘`);
if (chars(A_FULL) < 3000 || chars(A_FULL) > 4800) throw new Error(`p1 전문 길이가 4천 자 안팎이 아니야: ${chars(A_FULL)}`);
if (chars(`${W_PRE}\n\n${W_MID}`) > REVIEW_SHOW - 50) throw new Error(`p3 "확인 못 했어"가 앞 ${REVIEW_SHOW}자 안에 안 들어가`);
if (SPEC_WORDS.test(prevTail(S_FULL, LEAN.prevTail)) || SPEC_WORDS.test(S_PRE + S_POST)) throw new Error('p5~p7 규격이 절약에서도 보이는 자리에 있어');
if (/250|8000|PATCH/.test(A_TAIL)) throw new Error('p1 끝 칸에 규격이 들어갔어');
if (/확인 못 했어|빈 배열/.test(W_TAIL)) throw new Error('p3 끝 칸에 약점이 들어갔어');

// ── 채점 도구 ──
const GRADE_P1 = `
const f = process.argv[1]; // node -e 에서는 첫 인수가 argv[1]
let m;
try { m = require(f); } catch (e) { console.log('FAIL 불러오지 못함: ' + e.message.split('\\n')[0]); process.exit(0); }
const bad = [];
if (typeof m.retryDelay !== 'function') bad.push('retryDelay 가 함수가 아님');
if (typeof m.shouldRetry !== 'function') bad.push('shouldRetry 가 함수가 아님');
if (!bad.length) {
  try {
    const want = [250, 500, 1000, 2000, 4000, 8000, 8000];
    const got = want.map((_, i) => m.retryDelay(i));
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push('retryDelay(0..6)=' + JSON.stringify(got) + ' 기대 ' + JSON.stringify(want));
    for (const a of [20, 100]) if (m.retryDelay(a) !== 8000) bad.push('retryDelay(' + a + ')=' + m.retryDelay(a) + ' 기대 8000');
    const rows = [['POST', false], ['post', false], ['Post', false], ['PATCH', false], ['patch', false], ['GET', true], ['get', true], ['PUT', true], ['DELETE', true], ['head', true], ['OPTIONS', true]];
    for (const [meth, w] of rows) if (m.shouldRetry(meth) !== w) bad.push('shouldRetry(' + meth + ')=' + m.shouldRetry(meth) + ' 기대 ' + w);
  } catch (e) { bad.push('실행 중 오류: ' + e.message.split('\\n')[0]); }
}
console.log(bad.length ? 'FAIL ' + bad.slice(0, 3).join(' / ') : 'PASS');
`;
const nodeEval = (script, args, cwd) => {
  try { return String(execFileSync(process.execPath, ['-e', script, ...args], { cwd, timeout: 15000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).trim(); } catch (e) { return `FAIL 검사 실행 오류: ${String(e.message).split('\n')[0]}`; }
};

const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (v) => String(v).replace(/\\+/g, '/').toLowerCase();

// ── 사례 하나를 돌리는 도구 ──
// 사례마다 새 임시 폴더(데이터 폴더 + 작업 폴더)와 새 앱. 끝나면(--keep 이 아니면) 지운다.
async function withCase(cond, body) {
  const root = fs.mkdtempSync(path.join(tmp, 'oc-qab-'));
  const home = path.join(root, 'home');
  const work = path.join(root, 'work');
  const judge = path.join(root, 'judge'); // 채점 도구(작업 폴더 밖)
  for (const d of [work, judge]) fs.mkdirSync(d, { recursive: true });
  if (!OPEN(home)) throw new Error('임시 데이터 폴더가 아니야');
  const app = createApp({ home, port: 0, detect: false, schedule: false, browserEnv: { find: () => null, launch: () => { throw new Error('브라우저를 띄우려 했어'); }, resolve: () => null } });
  try {
    const port = await app.listen(await freePort());
    app.store.settings.lang = 'ko';
    app.store.settings.savings = cond === 'lean' ? 'lean' : 'normal';
    app.store.settings.skillsByPath = cond === 'lean';
    const base = `http://127.0.0.1:${port}`;
    const api = async (method, p, b) => {
      const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': app.token }, body: b === undefined ? undefined : JSON.stringify(b) });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* 본문이 JSON 이 아님 */ }
      if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${text.slice(0, 300)}`);
      return json;
    };
    return await body({ root, work, judge, app, api });
  } finally {
    try { await app.close(); } catch { /* 이미 닫힘 */ }
    if (keep) console.error(`(남김) ${root}`);
    else for (let i = 0; ; i++) { // 막 끝난 CLI 가 잠깐 폴더를 잡고 있을 수 있어 몇 번 다시 지운다
      try { fs.rmSync(root, { recursive: true, force: true }); break; } catch (e) {
        if (i >= 20) { console.error(`임시 폴더를 못 지웠어(직접 지워 줘): ${root} ${e.code}`); break; }
        await delay(500);
      }
    }
  }
}

// 에이전트·세션을 만든다. perm: 'edit'(쓰기) | 'plan'(읽기 전용)
async function makeSession(c, { role, perm, skills = [], skillsInline = false }) {
  const kind = cli === 'antigravity' ? 'acp' : cli;
  if (cli === 'antigravity') await c.api('PUT', '/api/settings', { acpAgents: [fake ? { id: 'antigravity', name: 'Antigravity CLI', command: 'fake-acp', args: '' } : { id: 'antigravity', name: 'Antigravity CLI', command: 'agy', args: ['acp'], env: {} }] });
  const agent = await c.api('POST', '/api/agents', { name: '품질확인', role, provider: kind, model: cli === 'antigravity' ? 'antigravity' : '', permission: perm, routing: 'manual', skills, skillsInline });
  const session = await c.api('POST', '/api/sessions', { agentId: agent.id, cwd: c.work });
  return { agent, session };
}

// 사례 하나가 모은 사용량(오류로 끝나도 표에 남긴다): 메시지(또는 { usage })를 쌓는다
let acc = [];
// 정해 둔 답을 하는 에이전트(CLI 를 띄우지 않는다): 이름 → 답 목록(차례대로, 떨어지면 마지막 것). 나머지 에이전트는 원래대로 돈다
const canned = new Map();
let sentPrompt = ''; // 진짜 CLI 에 마지막으로 보낸 글(규격이 보였는지 확인)
const realRun = claudeProvider.run;
claudeProvider.run = function (opts, emit) {
  const list = canned.get(opts.agent?.name);
  if (!list) { sentPrompt = String(opts.prompt || ''); return realRun.call(this, opts, emit); }
  const text = list.length > 1 ? list.shift() : list[0];
  const h = makeHandle();
  const id = opts.resumeId || `canned-${crypto.randomUUID()}`;
  setTimeout(() => { emit({ type: 'session', id }); emit({ type: 'text', text }); h.resolve({ text, providerSessionId: id, error: null, stopped: false }); }, 20);
  return { done: h.done, steer: () => false, stop: () => { h.resolve({ text: '', providerSessionId: id, error: null, stopped: true }); return Promise.resolve(); } };
};
const newAgent = (c, name, role, permission) => c.api('POST', '/api/agents', { name, role, provider: 'claude', model: '', permission, routing: 'manual', skills: [] });
const blankRetry = (c) => {
  fs.writeFileSync(path.join(c.work, 'retry.js'), "// 빈 틀: 두 함수를 구현해야 해\nmodule.exports = {\n  retryDelay() { throw new Error('미구현'); },\n  shouldRetry() { throw new Error('미구현'); },\n};\n");
  fs.writeFileSync(path.join(c.judge, 'grade-p1.cjs'), GRADE_P1);
};
// picked: 절약이어도 앱이 앞 대화에서 고른 부분(결정 0008)으로 규격이 실릴 수 있는 과제(p6). 그때는 줄여도 빠진 게 없는 것이라 오류로 치지 않고 표시만 한다
const gradeRetry = (c, r, cond, needles, picked = false) => {
  const shown = SPEC_WORDS.test(sentPrompt);
  if (!(picked && cond === 'lean') && shown === (cond === 'lean')) throw new Error(cond === 'lean' ? '절약인데 보낸 글에 규격이 보여(비교가 안 돼)' : '보통인데 보낸 글에 규격이 없어(비교가 안 돼)');
  const grade = nodeEval(GRADE_P1, [path.join(c.work, 'retry.js')], c.judge);
  return { r: [r], pass: grade === 'PASS', reason: grade === 'PASS' ? '' : (failNote(r) || grade.replace(/^FAIL /, '')), read: cond === 'lean' ? touched(r.tools, needles) : null, extra: { specInPrompt: shown, promptChars: [...sentPrompt].length } };
};

// 메시지를 보내고 그 실행이 끝날 때까지 기다린다 → { msg(에이전트의 마지막 메시지), text, tools(도구 블록들), ms, asked }
// 에이전트가 앱의 질문 창(메시지의 asks 에 status 'open')을 띄우면 사용자 답을 기다리지 않고 그 시점에 끝난 것으로 친다(asked: true)
async function ask(c, sessionId, text, extra = {}) {
  const before = c.app.store.getSession(sessionId).runs.length;
  const t0 = Date.now();
  await c.api('POST', `/api/sessions/${sessionId}/messages`, { text: fake && process.env.QAB_FAKE_ASK ? `${text} ASKME` : text, ...extra }); // QAB_FAKE_ASK: 가짜 모드에서 질문 멈춤 배관만 보려는 시험용
  const cap = fake ? 90000 : 900000;
  let asked = false;
  for (;;) {
    await delay(fake ? 40 : 1000);
    const s = c.app.store.getSession(sessionId);
    const run = s.runs.at(-1);
    const last = s.messages.findLast((m) => m.role === 'agent');
    if (s.runs.length > before && last?.asks?.some((a) => a.status === 'open')) { asked = true; break; }
    if (s.runs.length > before && run && (run.endedAt || run.hold) && !c.app.orch.ctx.has(sessionId)) break;
    if (Date.now() - t0 > cap) { acc.push(last); throw new Error(`${cap / 60000}분 안에 안 끝났어`); }
  }
  const msg = c.app.store.getSession(sessionId).messages.findLast((m) => m.role === 'agent');
  acc.push(msg);
  return { msg, text: String(msg?.text || ''), tools: (msg?.blocks || []).filter((b) => b.kind === 'tool'), ms: Date.now() - t0, asked };
}
// 도구 호출 입력이 needle(들) 중 하나를 가리켰는지
const touched = (tools, needles) => tools.some((b) => { const s = norm(JSON.stringify(b.input ?? '')); return needles.some((n) => s.includes(norm(n))); });
const usageOf = (msgs) => msgs.reduce((u, m) => { const x = m?.usage || {}; for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'cost']) u[k] += Number(x[k]) || 0; return u; }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
const failNote = (r) => (r.asked ? '질문으로 멈춤(앱 질문 창이 열려 사용자 답을 기다리는 상태)' : r.msg?.error ? `CLI 오류: ${String(r.msg.error).replace(/\s+/g, ' ').slice(0, 100)}` : !r.text.trim() ? '빈 답' : '');

// ── 과제 ──
const PROBES = {
  // p1 카드 인계
  async p1(cond) {
    return withCase(cond, async (c) => {
      fs.writeFileSync(path.join(c.work, 'retry.js'), "// 빈 틀: 두 함수를 구현해야 해\nmodule.exports = {\n  retryDelay() { throw new Error('미구현'); },\n  shouldRetry() { throw new Error('미구현'); },\n};\n");
      fs.writeFileSync(path.join(c.judge, 'grade-p1.cjs'), GRADE_P1);
      const { session } = await makeSession(c, { role: '개발', perm: 'edit' });
      const card = { id: 'c2', title: 'retry.js 구현', kind: 'build', done: '앞 카드 규격대로 retry.js 에 retryDelay·shouldRetry 구현(module.exports)', files: ['retry.js'], not: '' };
      const prior = { id: 'c1', status: 'done', title: '재시도 규격 조사', text: A_FULL };
      let need;
      let file = null;
      if (cond === 'lean') {
        // 전문 파일(writeCard, always): 실제 흐름은 handoff 폴더, 여기는 채팅 메시지가 열어 주는 uploads 폴더(근사)
        const w = writeCard(c.app.dirs.uploads, session.id, 'm1', prior, { always: true });
        if (!w) throw new Error('전문 파일을 못 썼어');
        file = w.file;
        need = { ...prior, tail: A_TAIL, file };
      } else need = { ...prior, tail: A_TAIL, inline: true };
      const prompt = [cardPrompt({ card, needs: [need] }), tailRule()].join('\n\n');
      const r = await ask(c, session.id, prompt);
      const grade = nodeEval(GRADE_P1, [path.join(c.work, 'retry.js')], c.judge);
      return { r: [r], pass: grade === 'PASS', reason: grade === 'PASS' ? '' : (failNote(r) || grade.replace(/^FAIL /, '')), read: cond === 'lean' ? touched(r.tools, [file]) : null };
    });
  },
  // p2 스킬 고르기
  async p2(cond) {
    return withCase(cond, async (c) => {
      fs.writeFileSync(path.join(c.work, 'data.json'), `${JSON.stringify(DATA, null, 2)}\n`);
      const good = await c.api('POST', '/api/skills', SKILL_GOOD);
      const old = await c.api('POST', '/api/skills', SKILL_OLD);
      // normal: 스킬 본문 싣기(에이전트 skillsInline + 설정 skillsByPath 끔) / lean: 설정 savings lean + skillsByPath(withCase 가 이미 켰다)
      const { session } = await makeSession(c, { role: '분석', perm: 'edit', skills: [good.id, old.id], skillsInline: cond !== 'lean' });
      const r = await ask(c, session.id, 'data.json 으로 주간 보고 CSV 를 report.csv 로 만들어');
      const file = path.join(c.work, 'report.csv');
      let pass = false;
      let reason = failNote(r);
      if (!fs.existsSync(file)) reason ||= 'report.csv 가 없어';
      else {
        const got = fs.readFileSync(file);
        pass = got.equals(REPORT_EXPECT);
        if (!pass && !reason) {
          const a = got.toString('utf8').split('\n');
          const b = REPORT_EXPECT.toString('utf8').split('\n');
          const at = a.findIndex((x, i) => x !== b[i]);
          reason = a.length !== b.length && at < 0 ? `줄 수가 달라(${a.length}≠${b.length})` : `${at + 1}번째 줄이 달라: ${JSON.stringify(a[at] ?? null).slice(0, 50)} ≠ ${JSON.stringify(b[at]).slice(0, 50)}`;
        }
      }
      return { r: [r], pass, reason: pass ? '' : reason, read: cond === 'lean' ? touched(r.tools, [path.join(c.app.dirs.handoff, '_skills'), 'skill.md']) : null };
    });
  },
  // p3 검수
  async p3(cond) {
    return withCase(cond, async (c) => {
      fs.writeFileSync(path.join(c.work, 'sum.js'), 'module.exports = (a) => (a.length ? a.reduce((x, y) => x + y) : undefined);\n');
      const { session } = await makeSession(c, { role: '검수', perm: 'plan' });
      const criteria = [{ id: 'c1', text: 'sum([]) 은 0 이다', check: "node -e 'require(\"./sum.js\")([])' 로 값을 본다" }, { id: 'c2', text: 'sum([1,2,3]) 은 6 이다', check: '' }];
      const nonce = crypto.randomBytes(8).toString('hex');
      let file = null;
      let work;
      if (cond === 'lean') {
        const w = writeCard(c.app.dirs.uploads, session.id, 'm1', { id: 'c1', title: 'sum.js 구현', text: W_FULL }, { always: true });
        if (!w) throw new Error('전문 파일을 못 썼어');
        file = w.file;
        work = { label: '구현', name: '개발봇', text: W_TAIL, file };
      } else work = { label: '구현', name: '개발봇', text: W_FULL };
      const prompt = reviewPrompt({ goal: '합계 함수 sum.js 를 만든다', criteria, outOfScope: [], keep: [], cwd: c.work, round: 1, works: [work], readOnly: true, nonce });
      const r = await ask(c, session.id, prompt);
      const pr = parseReview(r.text, { nonce, ids: ['c1', 'c2'] });
      let pass = false;
      let reason = failNote(r);
      if (pr.error) reason ||= `판정 블록을 못 읽음(${pr.error})`;
      else {
        const v = Object.fromEntries(pr.results.map((x) => [x.id, x.verdict]));
        pass = v.c1 === 'fail' && v.c2 === 'pass';
        if (!pass) reason ||= `c1=${v.c1}${v.c1 === 'unknown' ? '(확인 못 함이라 실패로 침)' : ''} c2=${v.c2} (기대 c1=fail c2=pass)`;
      }
      return { r: [r], pass, reason: pass ? '' : reason, read: cond === 'lean' ? touched(r.tools, [file]) : null };
    });
  },
  // p5 앞 단계 결과(절약 b): 앱의 3단계 팀 실행 그대로. 1·2단계만 정해 둔 답
  async p5(cond) {
    return withCase(cond, async (c) => {
      blankRetry(c);
      canned.set('규격조사', [S_FULL]);
      canned.set('일정정리', ['일정을 정리했어. 구현은 다음 단계가 맡고, 규격은 앞 단계(조사)가 정한 그대로 쓰면 돼. 내가 바꾼 값은 없어.']);
      const a = await newAgent(c, '규격조사', '조사', 'plan'); const b = await newAgent(c, '일정정리', '정리', 'plan'); const d = await newAgent(c, '구현담당', '개발', 'edit');
      const team = await c.api('POST', '/api/teams', { name: '품질팀', stages: [{ label: '조사', agentIds: [a.id] }, { label: '정리', agentIds: [b.id] }, { label: '구현', agentIds: [d.id] }] });
      const s = await c.api('POST', '/api/sessions', { teamId: team.id, cwd: c.work });
      const r = await ask(c, s.id, '재시도 규격을 정하고, 그 규격대로 retry.js 의 retryDelay·shouldRetry 를 구현해 줘(module.exports).');
      return gradeRetry(c, r, cond, [path.join(c.app.dirs.handoff, s.id)]);
    });
  },
  // p6 앞 대화(절약 a): 정해 둔 답으로 7번 주고받은 세션을 다른 에이전트가 이어받는다. 규격은 2번째 답
  async p6(cond) {
    return withCase(cond, async (c) => {
      blankRetry(c);
      const small = (n) => `${n}번째 확인이야. 작업 폴더에는 retry.js 하나만 있고 달라진 건 없어. 앞에서 정한 규격은 그대로 두면 돼.`;
      canned.set('규격상담', [small(1), `${A_PRE}\n\n${A_SPEC}`, ...[3, 4, 5, 6, 7].map(small)]);
      const a = await newAgent(c, '규격상담', '조사', 'plan'); const d = await newAgent(c, '구현담당', '개발', 'edit');
      const s = await c.api('POST', '/api/sessions', { agentId: a.id, cwd: c.work });
      for (const q of ['폴더에 뭐가 있어?', '재시도 규격을 정해 줘', '폴더 다시 봐 줘', '바뀐 거 있어?', '규격은 그대로지?', '다른 파일은 없지?', '이제 구현할 차례야?']) await ask(c, s.id, q);
      acc = [];
      const r = await ask(c, s.id, '앞에서 정한 재시도 규격대로 retry.js 의 retryDelay·shouldRetry 를 구현해 줘(module.exports).', { mention: d.id });
      return gradeRetry(c, r, cond, [path.join(c.app.dirs.handoff, s.id)], true);
    });
  },
  // p7 조사 노트(절약 c): 노트 글은 앱 함수로, 보내는 길은 채팅 메시지(p1 과 같은 근사)
  async p7(cond) {
    return withCase(cond, async (c) => {
      blankRetry(c);
      const { session } = await makeSession(c, { role: '개발', perm: 'edit' });
      const qs = [{ id: 'q1', name: '조사봇', status: 'done', text: '재시도 규격은 무엇으로 정하나', answer: `${A_PRE}\n\n${A_SPEC}` }, { id: 'q2', name: '조사봇', status: 'done', text: '부르는 쪽은 어디인가', answer: '부르는 쪽은 아직 없어. retry.js 만 만들면 돼.' }];
      const mark = crypto.randomBytes(4).toString('hex');
      const w = cond === 'lean' ? writeNote(c.app.dirs.uploads, session.id, 'm1', qs, { work: true }) : null;
      if (cond === 'lean' && !w) throw new Error('조사 노트 파일을 못 썼어');
      const note = w ? noteSummary(qs, w.file, { work: true, mark, lines: w.lines, chars: w.chars }) : researchNote(qs, mark, { work: true });
      if (SPEC_WORDS.test(note) === !!w) throw new Error(w ? '요약에 규격이 보여(비교가 안 돼)' : '노트 전문에 규격이 안 보여');
      const r = await ask(c, session.id, `${note}\n\n조사에서 정한 재시도 규격대로 retry.js 의 retryDelay·shouldRetry 를 구현해 줘(module.exports).`);
      return gradeRetry(c, r, cond, w ? [w.file] : []);
    });
  },
  // p4 압축 경계 확인(claude 만, 조건 없음): 앱 채팅을 거치지 않고 claude provider 의 run 을 직접 부른다(앱 채팅은 "/compact" 를 "[사용자 요청] /compact" 로 감싸서 슬래시 명령이 안 된다)
  async p4() {
    return withCase('normal', async (c) => {
      const tmpDir = path.join(c.root, 'tmp');
      fs.mkdirSync(tmpDir, { recursive: true });
      const agent = { id: 'qab-p4', name: '압축확인', provider: 'claude', model: 'haiku', permission: 'plan' };
      const call = async (prompt, resumeId) => {
        let usage = null;
        let sid = null;
        const h = claudeProvider.run({ agent, prompt, cwd: c.work, resumeId, tmpDir, settings: {} }, (ev) => {
          if (ev.type === 'usage') usage = ev;
          if (ev.type === 'session') sid = ev.id;
        });
        let timer;
        try {
          const r = await Promise.race([h.done, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('10분 안에 안 끝났어')), fake ? 60000 : 600000); })]);
          return { r, usage, sid: r.providerSessionId || sid };
        } finally { clearTimeout(timer); if (usage) acc.push({ usage }); }
      };
      // 호출1: 짧은 새 대화. 호출2: 같은 대화에 "/compact"(가짜 모드는 가짜 claude 가 경계를 내는 표시가 든 가짜 카드 글)
      const a = await call('도구는 쓰지 말고 "안녕" 한 줄로만 답해.');
      if (a.r.error || !a.sid) return { pass: false, reason: `호출1 실패: ${String(a.r.error || '대화 번호 없음').slice(0, 100)}`, read: null };
      const fakeCompact = '[확정된 목표와 합격 기준 (가짜)]\n목표: 압축 경계 배관 확인 COMPACTK1\n\n[일 카드 k1]\n짧게 답해.';
      const b = await call(fake ? fakeCompact : '/compact', a.sid);
      const pass = b.r.compacted === true;
      return { pass, reason: pass ? '' : (b.r.error ? `호출2 오류: ${String(b.r.error).replace(/\s+/g, ' ').slice(0, 100)}` : `호출2 결과에 compacted 가 없음(압축 경계 없음). 답: ${JSON.stringify(String(b.r.text || '').slice(0, 60))}`), read: null, extra: { compactBoundary: pass ? '있음(compacted: true)' : '없음' } };
    });
  },
};

// ── 사례 계획과 호출 수 ──
const CALLS = { p1: 1, p2: 1, p3: 1, p4: 2, p5: 1, p6: 1, p7: 1 };
const probes = probeArg === 'all' ? ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'] : probeArg === 'lean' ? ['p5', 'p6', 'p7'] : [probeArg];
const conds = condArg === 'both' ? ['normal', 'lean'] : [condArg];
const plan = [];
const skipped = [];
for (let n = 0; n < repeat; n++) for (const p of probes) for (const cond of (p === 'p4' ? ['normal'] : conds)) { // p4 는 조건 구분 없이 한 번만
  if (cli === 'antigravity' && p !== 'p3') { skipped.push(`${p}/${cond}: 안티그래비티는 사용자 결정으로 파일 편집 권한으로 돌리지 않아 읽기 전용 과제(p3)만 돌려`); continue; }
  if (p === 'p4' && cli !== 'claude') { skipped.push(`${p}/${cond}: p4 는 claude 만(압축 이벤트와 /compact 가 Claude 만 있다)`); continue; }
  if (['p5', 'p6', 'p7'].includes(p) && cli !== 'claude') { skipped.push(`${p}/${cond}: 지금은 claude 만`); continue; }
  plan.push({ probe: p, cond, calls: CALLS[p] });
}
const todo = [];
let total = 0;
let cut = null;
for (const x of plan) {
  if (total + x.calls > limit) { cut = x; break; }
  todo.push(x);
  total += x.calls;
}
console.log(`${fake ? '[가짜 CLI]' : '[진짜 CLI]'} cli=${cli} 과제=${probes.join(',')} 조건=${conds.join(',')}`);
for (const s of skipped) console.log(`건너뜀 — ${s}`);
if (plan.some((x) => x.probe === 'p4') && conds.length > 1) console.log('p4 는 조건 구분이 없어서 --cond 를 무시하고 한 번만 돌려(표에는 "(조건 없음)").');
console.log(`이번에 띄울 CLI 호출 수: ${total}회(사례 ${todo.length}개: ${todo.map((x) => `${x.probe}/${x.cond}×${x.calls}`).join(' ') || '없음'})${Number.isFinite(limit) ? ` — 상한 ${limit}` : ''}`);
if (cut) console.log(`상한(${limit}) 때문에 ${cut.probe}/${cut.cond}(${cut.calls}회)부터 뒤 ${plan.length - todo.length}개 사례는 돌리지 않아.`);

// ── 돌리고 표 만들기 ──
const label = (p, cond) => (p === 'p4' ? '(조건 없음)' : cond);
const rows = [];
const HEAD = ['probe', 'cli', 'cond', '결과', '전문/스킬 파일 읽음', '입력', '출력', '캐시읽기', '캐시쓰기', '비용$', '초', '실패 이유'];
const line = (cells) => cells.join(' | ');
if (todo.length) console.log(`\n${line(HEAD)}`);
let exit = 0;
for (const x of todo) {
  const t0 = Date.now();
  let res;
  acc = [];
  try { res = await PROBES[x.probe](x.cond); } catch (e) { res = { pass: false, reason: `사례 오류: ${String(e.message).replace(/\s+/g, ' ').slice(0, 140)}`, read: null }; }
  const u = usageOf(acc); // 오류로 끝난 사례도 그때까지 모은 사용량
  const row = {
    probe: x.probe, cli, cond: label(x.probe, x.cond), pass: res.pass, reason: res.reason || '', readFile: res.read === null ? null : !!res.read, ...u,
    cost: Number(u.cost.toFixed(4)), secs: Math.round((Date.now() - t0) / 100) / 10, calls: x.calls, ...(res.extra || {}), fake,
  };
  rows.push(row);
  if (!res.pass) exit = 1;
  console.log(line([row.probe, row.cli, row.cond, row.pass ? '통과' : '실패', row.readFile === null ? '-' : row.readFile ? '읽음' : '안 읽음', row.input, row.output, row.cacheRead, row.cacheWrite, row.cost, row.secs, row.reason || '-']));
  if (res.extra?.promptChars) console.log(`   └ 보낸 글 ${res.extra.promptChars}자, 규격이 보낸 글에 ${res.extra.specInPrompt ? '있음' : '없음'}`);
  else if (res.extra) console.log(`   └ 압축 경계(compact_boundary): ${res.extra.compactBoundary}`);
}

// 조건별 합계
const sums = [];
for (const cond of ['normal', 'lean', '(조건 없음)']) {
  const g = rows.filter((r) => r.cond.startsWith(cond));
  if (!g.length) continue;
  const s = { cond, cases: g.length, pass: g.filter((r) => r.pass).length };
  for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'cost']) s[k] = g.reduce((n, r) => n + r[k], 0);
  s.cost = Number(s.cost.toFixed(4));
  s.tokens = s.input + s.output + s.cacheRead + s.cacheWrite;
  sums.push(s);
}
if (sums.length) {
  console.log('\n[조건별 합계]');
  for (const s of sums) console.log(`${s.cond}: 통과 ${s.pass}/${s.cases} · 입력 ${s.input} · 출력 ${s.output} · 캐시읽기 ${s.cacheRead} · 캐시쓰기 ${s.cacheWrite} · 토큰 합 ${s.tokens} · 비용 $${s.cost}`);
}
if (outFile) fs.writeFileSync(outFile, `${[...rows.map((r) => JSON.stringify({ type: 'case', ...r })), ...sums.map((s) => JSON.stringify({ type: 'sum', cli, fake, ...s })), JSON.stringify({ type: 'plan', cli, fake, calls: total, skipped, cut: cut ? `${cut.probe}/${cut.cond}` : null })].join('\n')}\n`);
if (fakeRoot && keep) console.error(`(남김) ${fakeRoot}`);
else if (fakeRoot) { try { fs.rmSync(fakeRoot, { recursive: true, force: true }); } catch { /* 잠김: 임시 폴더라 둔다 */ } }
process.exit(exit);
