// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 일 카드 난이도(결정 0052): 진행자가 카드에 적은 난이도(level)를 코드가 다시 보고 적용할 난이도를 정한다.
// 서버(server/mission.js 가 다시 내보낸다. 자동 라우팅의 시작 단계)와 화면(계획 카드의 난이도 이름표)이 같은 규칙을 쓴다. DOM 도 번역도 없다

export const CARD_LEVELS = ['easy', 'normal', 'hard'];
// 큰 파일 기준(결정 0052): 쉬운 카드가 맡은 파일 중 하나라도 이만큼이면 쉬운 카드로 보지 않는다(c.big). 근거가 약한 초기값이라 기록만 통계를 보고 고친다.
// 서버가 계획을 저장할 때 한 번만 잰다(server/files.js 의 fileSize). 이 모듈은 파일을 읽지 않고 c.big 만 본다
export const BIG_LINES = 500;
export const BIG_BYTES = 40 * 1024;
// 쉬운 카드로 보지 않은 까닭 코드(levelOf 가 보는 순서 그대로)
export const LEVEL_WHYS = ['files', 'done', 'needs', 'kind', 'sensitive', 'big'];

// 쉬운 카드로 보지 않는 민감한 곳(제목·끝 기준·건드리면 안 되는 것·맡을 파일을 합친 글에서 대소문자 무시로 찾는다)
// 낱말 일부로도 찾는다(secretkey·apitoken·sessionid·passwordhash·passwordless·JSESSIONID 도 민감). 그중 흔한 오탐 몇 개만 콕 집어 뺀다:
// auth 는 author 낱말(author·authors·authored·authoring), token 은 tokenize·tokenizer·tokenization, secret 은 secretary, .env 는 process.env.
// auth 는 camelCase 를 나눈 글에서만 본다(author 낱말을 가르려고: AuthorName 은 아니다, oauth·authorization 은 민감).
// 나머지는 원래 글과 나눈 글 둘 다에서 본다: 나눈 글에서만 보면 logIn·passWord·tsConfig 처럼 낱말 가운데가 띄워져 놓친다(pass word 도 넣었다).
// login 은 따로 본다(LOGIN_RAW·LOGIN_WORDS): 대소문자 무시로 글자 일부를 찾으면 logInfo·dialogInput·catalogIndex·LOG_INFO·catalog-in-stock·"the log in JSON" 까지 잡혀서
// 원래 글은 대소문자를 가려 본다: 소문자 login 은 앞이 소문자가 아니거나 흔한 앞말(re·auto·user·admin·sso, 첫 글자 대문자도: Relogin)일 때(뒤는 무엇이든: logins·loginpage·relogin. bloginfo 는 아니다), Login 은 어디서나(useLogin·Logins),
// logIn/LogIn 은 뒤가 소문자로 이어지지 않을 때(LogInForm, logIns), log-in·log_in 은 앞에 글자가 없을 때(dialog_in·catalog-in-stock 은 아니다),
// 대문자 LOGIN 은 앞에 글자가 없으면 뒤는 무엇이든(LOGINPAGE·LOGINFORM, LOGINFO 만 아니다), 띄운 LOG IN·LOG_IN 은 앞뒤에 글자가 없을 때(LOG_INFO·BLOG_INDEX 는 아니다).
// log-in·log_in·LOG_IN 은 앞이 _·- 여도 아니다(store_log_in_db). 나눈 글은 낱말 하나로 선 login·log-in 만(Log-in: write-log-in-file 은 여기서 잡힌다).
// 대가: 띄어 쓴 "Log in button"·"Log In page"(대문자만인 LOG IN 은 잡는다), 그 밖의 앞말에 이어 쓴 mylogin·weblogin·MYLOGIN, 대소문자를 섞은 LoGiN 은 못 잡는다.
// 남은 오탐: loginfo·loginterval·logindex·AnalogIn·dialogIn·write-log-in-file. 옛 규칙이 잡던 것은 위에서 일부러 뺀 오탐과 login 의 대가 말고는 다 잡는다.
// lock 은 잠금 파일만(package-lock.json·pnpm-lock.yaml·yarn.lock·bun.lockb. block·clock 은 아니다). 키 파일(id_rsa·privkey·.pem·.key·.pfx·.p12·.jks)·access key·passwd·jwt 도 본다
const AUTH = /auth(?!or(?:s|ed|ing)?\b)/i;
const LOGIN_RAW = /(?<![a-z])(?:[Rr]e|[Aa]uto|[Uu]ser|[Aa]dmin|[Ss]so)?login|Login|[lL]ogIns?(?![a-z])|(?<![A-Za-z_-])[lL]og[-_][iI]ns?(?![a-z])|(?<![A-Za-z])(?:RE|AUTO|USER|ADMIN|SSO)?LOGIN(?!FO(?!RM))|(?<![A-Za-z_-])(?:RE|AUTO|USER|ADMIN|SSO)?LOG[ _-]INS?(?![A-Za-z])/;
const LOGIN_WORDS = /\blog[-_]?in\b/i;
const SENSITIVE = /\bsign[ -]?in\b|password|pass[ -]?word|passwd|secret(?!ar)|token(?!iz)|credential|permission|security|migration|schema|payment|billing|api[ _-]?key|session|cookie|crypt|jwt|id[ _]?rsa|privkey|access[ _-]?key|\.pem\b|\.key\b|\.(?:pfx|p12|jks)\b|\.github\/workflows|\.npmrc|(?<!process)\.env|package\.json|-lock\.(?:json|ya?ml)|\.lockb?\b|tsconfig|권한|인증|로그인|비밀|보안|마이그레이션|스키마|결제|토큰|세션|쿠키|암호|api ?키|자격 ?증명/i;
// camelCase(accessToken → access Token)와 대문자 줄임말 뒤(JWTSecret → JWT Secret), snake_case 를 띄운다
const words = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/_/g, ' ');

// card → { asked: 진행자가 적은 난이도(없거나 이상하면 normal), level: 적용 난이도, why: 낮춰 적용한 까닭 코드(없으면 '') }.
// easy 는 아래를 모두 채울 때만 인정하고, 하나라도 어기면 normal 로 낮춘다(처음 어긴 까닭 하나):
// files 1~2개('files') · done 이 있음('done') · needs 1개 이하('needs') · 확인 카드가 아님('kind') · 민감한 곳이 아님('sensitive') · 맡은 파일이 크지 않음('big': 서버가 잰 c.big). hard·normal 은 그대로
export function levelOf(card) {
  const c = card && typeof card === 'object' ? card : {};
  const raw = String(c.level ?? '').trim().toLowerCase();
  const asked = CARD_LEVELS.includes(raw) ? raw : 'normal';
  if (asked !== 'easy') return { asked, level: asked, why: '' };
  const files = Array.isArray(c.files) ? c.files.filter((f) => String(f ?? '').trim()) : [];
  const needs = Array.isArray(c.needs) ? c.needs : [];
  const text = [c.title, c.done, c.not, ...files].map((x) => String(x ?? '')).join('\n');
  const why = files.length < 1 || files.length > 2 ? 'files'
    : !String(c.done ?? '').trim() ? 'done'
      : needs.length > 1 ? 'needs'
        : c.kind === 'check' ? 'kind'
          : AUTH.test(words(text)) || LOGIN_RAW.test(text) || LOGIN_WORDS.test(words(text)) || SENSITIVE.test(text) || SENSITIVE.test(words(text)) ? 'sensitive'
            : c.big ? 'big' : '';
  return why ? { asked, level: 'normal', why } : { asked, level: 'easy', why: '' };
}

// 난이도 맞춤 통계(결정 0052): 목표 하나의 카드 중 그 모드(shadow·on)로 #levelRoute 를 거친 카드(c.lvSeen === mode)만 센 숫자. 카드 제목·경로는 넣지 않는다.
// seen 대상 장 수 · askedEasy 진행자가 easy 로 적은 장 · easy 코드가 easy 로 인정한 장 · down 깎은 까닭별 장 ·
// lower 한 단계 아래로 시작한(기록만이면 시작했을) 장 · blamed 판정에서 걸린 장(lift>0) · blamedEasy 그중 쉬운 카드 · raised 사다리 칸이 실제로 오른(기록만이면 올랐을) 장
export function levelTally(cards, mode) {
  const out = { seen: 0, askedEasy: 0, easy: 0, down: Object.fromEntries(LEVEL_WHYS.map((k) => [k, 0])), lower: 0, blamed: 0, blamedEasy: 0, raised: 0 };
  for (const c of Array.isArray(cards) ? cards : []) {
    if (!c || c.lvSeen !== mode) continue;
    const lv = levelOf(c);
    out.seen++;
    if (lv.asked === 'easy') out.askedEasy++;
    if (lv.level === 'easy') out.easy++;
    if (lv.why in out.down) out.down[lv.why]++;
    if (c.easyDown === mode) out.lower++;
    if (Number(c.lift) > 0) { out.blamed++; if (lv.level === 'easy') out.blamedEasy++; }
    if (c.liftUp === mode) out.raised++;
  }
  return out;
}

// 목표가 끝날 때 한 번만 센다: 이미 셌으면(m.lvTallied) null, 아니면 표시를 세우고 { shadow?, on? }(대상 카드가 있는 모드만)
export function tallyOnce(m) {
  if (!m || m.lvTallied) return null;
  m.lvTallied = true;
  const out = {};
  for (const mode of ['shadow', 'on']) { const t = levelTally(m.cards, mode); if (t.seen) out[mode] = t; }
  return out;
}
