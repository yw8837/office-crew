// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 장면(결정 0060)이 그릴 것: 흐름 무대의 모델(stage-model.js)과 그 실행의 메시지에서 "지금 무슨 일을 하는지"를 뽑는다. DOM 없음.
// 장면은 여기서 준 것만 보인다: 파일 이름·검색어·회의에서 한 말·기준 판정은 모두 실제 기록에서 오고, 기록이 없으면 비워 둔다(꾸며서 채우지 않는다).
// 도구 이름·입력·회의 글은 바깥 글이라 글 그대로 담고, 화면은 글자로만 넣는다
import { t } from './i18n/index.js';
import { personInfo, stationInfo } from './stage-model.js';
import { roleKind } from './role-presets.js';

export const SCENES = ['research', 'meet', 'build', 'review', 'work', 'rest'];
const ROLE_SCENE = { research: 'research', review: 'review', build: 'build' };
const SEATS = { meet: 8, rest: 8, review: 3 }; // 그 밖은 4
// 단계 이름에 흔한 "만들기·고치기"는 라우팅의 역할 낱말(roleKind)에 없어서 장면을 고를 때만 더 본다
const MAKE = /만들|제작|고치|수정|개발|구현|make|fix|create|build|implement|develop|制作|修复|修改|开发|实现|作成|修正|開発|実装/i;
const textKind = (text) => ROLE_SCENE[roleKind(text)] || (roleKind(text) === 'general' && MAKE.test(String(text || '')) ? 'build' : '');
// 단계 이름은 낱말이 놓인 자리로 정한다. 한국어·일본어는 뒤에 온 말이 하는 일이다("구현 검토"는 확인, "검색 화면 만들기"는 만들기).
// 중국어는 끝에 온 말, 끝이 다른 말이면 앞에 온 말. 영어는 맨 앞이나 맨 뒤가 확인이면 확인, 그 밖은 앞에 온 말("Build search page"는 만들기)
const WORDS = [
  ['review', /검수|리뷰|테스트|검토|검증|감수|점검|확인|审查|审核|测试|验证|校对|确认|審査|レビュー|テスト|検証|校正|確認|\breview\w*|\btest(?:s|ing)?\b|\bqa\b|\bverif\w*|\baudit\w*|\bcheck(?:s|ing)?\b/gi],
  ['research', /조사|검색|리서치|调研|调查|搜索|検索|調査|リサーチ|\bresearch\w*|\bsearch\w*/gi],
  ['build', /만들|제작|고치|수정|개발|구현|빌드|코딩|制作|修复|修改|开发|实现|构建|作成|修正|開発|実装|ビルド|\bmak(?:e|ing)\b|\bfix(?:es|ing)?\b|\bcreat\w*|\bbuild\w*|\bimplement\w*|\bdevelop\w*|\bcoding\b/gi],
];
function labelKind(text) {
  const s = String(text || '').slice(0, 400);
  const hits = WORDS.flatMap(([kind, re]) => [...s.matchAll(re)].map((m) => ({ kind, word: m[0], at: m.index, end: m.index + m[0].length }))).sort((a, b) => a.at - b.at);
  if (!hits.length) return textKind(s);
  const [first, last] = [hits[0], hits.at(-1)];
  if (/[가-힣\u3040-\u30ff]/.test(s)) return last.kind;
  const ends = /^[\s\d.,()（）#·-]*$/.test(s.slice(last.end)); // 마지막 낱말로 이름이 끝난다
  if (/[\u4e00-\u9fff]/.test(s)) return ends ? last.kind : first.kind;
  return ends && last.kind === 'review' ? 'review' : first.kind;
}

// 글자 수로 자른다. 아주 긴 글(긴 명령·붙여 넣은 글)을 통째로 펼치지 않게 앞만 본다
const clip = (s, max) => { const a = [...String(s || '').slice(0, max * 2 + 2)]; return a.length > max ? `${a.slice(0, max - 1).join('').trimEnd()}…` : a.join(''); };

// 단계 하나가 어떤 장면인가: 회의·검수·일 카드는 단계의 종류로, 그 밖은 단계 이름과 맡은 사람의 역할 낱말로(routing 의 roleKind 와 같은 판정)
export function sceneKind(st, roleOf = () => '') {
  if (!st) return 'rest';
  // 되돌려서 한 사람이 고치는 회의 단계(회의 진행 정보가 없다)는 회의가 아니라 만들기다
  if (st.meeting || st.isMeeting || st.mission === 'meeting') return st.ret && !st.meeting ? 'build' : 'meet';
  if (st.review || st.mission === 'review') return 'review';
  if (st.mission === 'cards') {
    // 일 카드는 카드 종류로: 모두 조사면 조사, 모두 확인이면 확인, 그 밖(만들기·글·섞임)은 만들기
    const kinds = new Set((st.cards || []).map((c) => c.kind).filter(Boolean));
    return kinds.size === 1 && kinds.has('research') ? 'research' : kinds.size === 1 && kinds.has('check') ? 'review' : 'build';
  }
  const own = labelKind(st.label);
  if (own) return own;
  const votes = {};
  for (const p of [...(st.people || []), ...(st.rest || [])]) { const k = textKind(roleOf(p.id)); if (k) votes[k] = (votes[k] || 0) + 1; }
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] || 'work';
}

// 도구 이름 → 종류. 서버의 toolCategory(server/providers/util.js)와 같은 순서라 사람의 실시간 상태와 카드가 어긋나지 않는다
const SEARCH = /search|web|fetch|browse|browser|url|http|mcp|검색|웹|搜索|网页|検索|ウェブ/;
const READ = /read|view|grep|glob|\bls\b|list|find|open_file|\bcat\b|notebookread|읽기|열기|자료|读取|查看|资料|読み|閲覧|資料/;
const RUN = /bash|shell|command|exec|\brun\b|run_|powershell|terminal|\bgit\b|npm|명령|실행|터미널|命令|运行|执行|终端|コマンド|実行|ターミナル/;
const EDIT = /edit|write|replace|patch|create|insert|apply/;
export function toolKind(name = '') {
  const n = String(name).toLowerCase();
  if (SEARCH.test(n)) return 'search';
  if (READ.test(n)) return 'read';
  if (RUN.test(n)) return 'run';
  return EDIT.test(n) && !/todo/.test(n) ? 'edit' : 'other';
}

// 도구 입력에서 "무엇을"에 해당하는 한 마디: 파일은 이름만(폴더 경로는 뺀다), 검색어·주소·명령은 첫 줄.
// 찾는 말(pattern·query)이 찾을 폴더(path)보다 먼저다: Grep 에 폴더를 같이 줘도 찾는 말이 보인다
const KEYS = ['file_path', 'notebook_path', 'pattern', 'query', 'q', 'url', 'command', 'cmd', 'path', 'filename', 'file', 'description', 'prompt'];
const PATHS = new Set(['file_path', 'path', 'filename', 'file', 'notebook_path']);
// 카드는 크게 보이는 자리라 한 번 더 가린다: 열쇠·비밀번호·토큰 꼴은 점으로, 주소는 물음표 앞까지만, 절대 경로(홈 폴더·드라이브)는 끝 이름만.
// 모양으로 알아보는 것이라 모두 잡지는 못한다. 원문은 채팅의 도구 줄에 그대로 있다
const HIDE = '••••';
const NAMED = String.raw`(?:api[-_]?key|access[-_]?key|private[-_]?key|token(?!s\b|iz)|secret|passw(?:or)?d|passphrase|(?:(?<![A-Za-z])|db|smtp|user|root|admin|store|key)pass(?![A-Za-z])|pwd|credential)`;
const COUNT = String.raw`(?!(?<![\w&?"'-])pass(?:[-_]?count)?\s*[=:]+\s*\d{1,3}(?=,?(?:[\s;)]|$)))`; // 시험 결과의 개수(pass=3, PASS_COUNT=3)는 비밀번호가 아니다
const VALUE = String.raw`(?:"[^"]*"?|'[^']*'?|\\+["'][^"'\\]*(?:\\+["'])?|[^\s"'&;|]+)+`; // 이어 붙인 조각(abc"def")까지
const PLAIN_VALUE = String.raw`(?!["'\s]*(?:string|number|boolean|true|false|null|undefined|any)(?=["'\s,;)}\]&|]|$))`; // 코드의 자료형·상수는 값이 아니다
// 어디서나(찾는 말에서도) 가리는 꼴
const STRICT = [
  // Authorization: 방식 이름(Bearer·Digest…)이 무엇이든 따옴표나 줄 끝까지. 명령 맨 앞의 따옴표 없는 이름=값만 && 앞까지
  [/^(\s*(?:export\s+|set\s+)?\w*authorization=)[^\s"'&|;](?:[^"'&|;]*[^\s"'&|;])?(?=\s+&&\s)/i, `$1${HIDE}`],
  [/(authorization["'\\]*\s*[:=]\s*["'\\]*)(?!••••)[^\s"'\\][^"'\\]*/gi, `$1${HIDE}`],
  [/\b(Bearer)\s+[^\s"']+/gi, `$1 ${HIDE}`],
  [/\b(Basic)\s+(?=[^\s"']*(?:\d|=|[a-z][A-Z]))[^\s"']{6,}/g, `$1 ${HIDE}`],
  [/(hooks\.slack\.com\/services\/|discord(?:app)?\.com\/api\/webhooks\/|api\.telegram\.org\/bot)[^\s"']+/gi, `$1${HIDE}`],
  [/(?<![A-Za-z0-9])(?:(?:sk|pk|rk)[-_]|gh[opsur]_|github_pat_|glpat-|xox[abeprs]-|ntn_|secret_|hf_|npm_|pypi-|gsk_|SG\.|AIza|ya29\.|eyJ)(?=[-\w.]*\d)[-\w.]{8,}/g, HIDE],
  [/(?<![A-Za-z0-9])A[KS]IA[A-Z0-9]{12,}/g, HIDE],
];
// 명령·주소에서 더 가리는 꼴: 이름=값(앞에 다른 말이 붙은 이름도: DB_PASSWORD=), --password 값, -u 이름:값
const LOOSE = [
  [new RegExp(String.raw`(${COUNT}${NAMED}[\w-]*["'\\]*\s*[=:]+\s*)${PLAIN_VALUE}${VALUE}`, 'gi'), `$1${HIDE}`],
  [/((?<![A-Za-z0-9-])auth\s*=\s*)[^\s"'&]+/gi, `$1${HIDE}`],
  [new RegExp(String.raw`([A-Z0-9]_(?:KEY|PASS|PAT|DSN|CREDENTIALS)\s*=\s*)${VALUE}`, 'g'), `$1${HIDE}`],
  [new RegExp(String.raw`((?<!\S)-{1,2}[\w-]*${NAMED}(?![\w-])\s+)(?!-)${VALUE}`, 'gi'), `$1${HIDE}`],
  [new RegExp(String.raw`(\b(?:setx|config(?:ure)?\s+set)\s+(?!credential\.helper\s+(?:store|cache|manager(?:-core)?|osxkeychain|wincred|libsecret)(?!\S))\S*(?:${NAMED}|_KEY)\S*\s+)(?!-)${VALUE}`, 'gi'), `$1${HIDE}`],
  [new RegExp(String.raw`(\bsecret\s+set\b[^|;&]*?\s(?:--body|-b)[\s=]+)${VALUE}`, 'gi'), `$1${HIDE}`],
  ...[
    String.raw`(?<=\bcurl\b.*\s)(?:-[A-Za-z]{0,8}[uU]\s*|--(?:proxy-)?user[\s=]+)`, // curl 은 묶어 쓰고 붙여 쓴 꼴(-sSu 이름:값, -u이름:값)도
    String.raw`(?<!\S)(?!-(?:out(?:put)?|runtime):)(?:-[A-Za-z]{0,2}u\s*|-[A-Za-z]{3,8}u\s+|--(?:proxy-)?user[\s=]+)(?!\\*["']?[^\s:"'/]*:\d+(?![^\s"']))`, // -u 1000:1000 은 사용자 번호다
  ].flatMap((at) => [
    [new RegExp(String.raw`(${at}\\*(["'])[^\s:"'/]*:)[^"']+`, 'g'), `$1${HIDE}`],
    [new RegExp(String.raw`(${at}[^\s:"'/]*:)[^\s"']+`, 'g'), `$1${HIDE}`],
  ]),
  [/(\b(?:mysql\w*|mariadb)\b[^|;&]*?\s-p)[^\s]+/g, `$1${HIDE}`],
  [/(\b(?:(?:docker|podman)\s+(?:--\S+\s+\S+\s+){0,3}login|sshpass(?!\s+-[ef]\b[^|;&]*?\s-p\s*\d{1,5}(?!\S)))\b[^|;&]*?\s-p\s*|\bredis-cli\b[^|;&]*?\s-a\s*)\S+/g, `$1${HIDE}`],
];
// 찾는 말에서는 정규식 조각("token:\s*string")을 값으로 보지 않게, 숫자가 섞인 뚜렷한 값만 가린다
const IN_PATTERN = new RegExp(String.raw`(${NAMED}[\w-]*["']?\s*[=:]\s*["']?)(?=[\w./+-]*\d)[\w./+-]{6,}`, 'gi');
// 이름 없이 적힌 긴 글자열: 뜻 모를 글자열만 가린다(파일·함수 이름과 git 커밋 번호는 그대로)
const GIT = /(?:^|[;&|(])\s*(?:(?:sudo|env|time|if|[A-Za-z_]\w*=[^\s;&|]*)\s+)*git(?:\.exe)?\s[^;&|"'=]*$/; // 번호 바로 앞이 sudo git … · 이름=값 git … 인 것
const looksRandom = (w, line) => {
  if (/^[0-9a-f]{40}$/.test(w) && !/\bgit(?:\.exe)?\s(?:.*\s)?config\s/.test(line) && (/(?:^|[;&|(])\s*git\s|\/commit\//.test(line) || line.includes(`/commits/${w}`) || GIT.test(line.slice(0, line.indexOf(w))))) return false;
  const turns = (x) => (x.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) || []).length;
  return w.split(/[-_]/).some((x) => x.length >= 20 && turns(x) >= 3) || (/[a-z]/.test(w) && /[A-Z]/.test(w) && turns(w) >= 4);
};
const lastName = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]+/).pop();
const ROOT = String.raw`(?:[A-Za-z]:[\\/]+|~[\\/]+|\\\\+|/+)`;
const QUOTED_PATH = new RegExp(String.raw`(["'])(${ROOT}(?![\\/])[^"'<>|&;]+)\1`, 'g');
const BARE_PATH = new RegExp(String.raw`(^|[\s"'=(])${ROOT}(?:[^\s"'\\/]+[\\/]+)+([^\s"'\\/]+)`, 'g');
const HOME_PATH = /(^|[\s"'=(])(?:[A-Za-z]:[\\/]+|~[\\/]+|\/(?:home|Users|root|mnt|[a-z])\/+)(?:[^\s"'\\/]+[\\/]+)+([^\s"'\\/]+)/g;
function tidy(line, pattern) {
  // 주소의 계정(이름:비밀번호@)과 물음표 뒤
  let s = line.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/"']+)@/gi, (all, head, who) => (/^[a-z][a-z._-]{0,15}$/i.test(who) ? all : `${head}${HIDE}@`))
    .replace(/(\bhttps?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1');
  for (const [re, to] of STRICT) s = s.replace(re, to);
  if (pattern) s = s.replace(IN_PATTERN, `$1${HIDE}`);
  else for (const [re, to] of LOOSE) s = s.replace(re, to);
  s = s.replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}/g, (w) => (looksRandom(w, line) ? HIDE : w))
    .replace(/\bfile:\/\/[^\s"']*?([^\s"'\\/]+)(?=["'\s]|$)/gi, '$1');
  if (pattern) return s.replace(HOME_PATH, '$1$2'); // 찾는 말의 "/api/users" 같은 글은 폴더가 아니다
  return s.replace(QUOTED_PATH, (all, q, p) => (/^(?:[A-Za-z]:|~)?[\\/]+[^\\/]+$/.test(p) ? all : `${q}${lastName(p)}${q}`)).replace(BARE_PATH, '$1$2');
}
// 셸로 감싼 명령(bash -lc '…'·pwsh -Command "…"·cmd /c …)은 안쪽 명령을 보인다
const SHELL_AT = String.raw`^\s*(?:&\s*)?(?:"[^"]*[\\/]|'[^']*[\\/]|\S*[\\/])?`;
const UNWRAP = [
  new RegExp(String.raw`${SHELL_AT}(?:ba|z|da|k)?sh(?:\.exe)?["']?\s+(?:-\w+\s+)*?-\w*c\s+(["']?)([\s\S]+)$`),
  new RegExp(String.raw`${SHELL_AT}(?:powershell|pwsh)(?:\.exe)?["']?\s+(?:-\w+\s+(?:[A-Za-z]\w*\s+)?)*?-(?:c|command)\s+(["']?)([\s\S]+)$`, 'i'),
  new RegExp(String.raw`${SHELL_AT}cmd(?:\.exe)?["']?\s+(?:\/\w\s+)*?\/[ck]\s+(["']?)([\s\S]+)$`, 'i'),
];
function unwrap(cmd) {
  let s = cmd;
  for (let i = 0; i < 2; i++) {
    const m = UNWRAP.map((re) => s.match(re)).find(Boolean);
    if (!m) break;
    const [, q, body] = m;
    s = q && body.trimEnd().endsWith(q) ? body.trimEnd().slice(0, -1) : body;
    if (q === '"') s = s.replace(/\\"/g, '"');
  }
  return s;
}
// 도구 입력에서 쓸 칸 하나: { k: 칸 이름, v: 값 그대로 }
function pickInput(input) {
  if (typeof input === 'string') return { k: '', v: input };
  if (!input || typeof input !== 'object') return { k: '', v: '' };
  const k = KEYS.find((x) => typeof input[x] === 'string' && input[x].trim()) || '';
  return { k, v: k ? input[k] : '' };
}
export function toolTarget(input, max = 44) {
  const { k, v } = pickInput(input);
  const file = PATHS.has(k);
  let s = file ? lastName(v) : String(v).slice(0, 2000);
  if (k === 'command' || k === 'cmd') s = unwrap(s);
  const one = (s.split('\n').find((l) => l.trim()) || '').trim().replace(/\s+/g, ' ');
  return clip(file ? one : tidy(one, k === 'pattern' || k === 'query' || k === 'q'), max);
}

// 글의 첫 줄(코드 묶음·머리 기호는 빼고). 회의에서 한 말을 말풍선에 담을 때 쓴다
export function firstLine(text, max = 64) {
  // 첫 줄은 앞쪽에 있다: 아주 긴 글도 앞 4천 자만 본다(화면을 그릴 때마다 부르는 함수다)
  const src = String(text || '').slice(0, 4000).replace(/```[\s\S]*?(```|$)/g, '\n');
  let head = '';
  for (const raw of src.split('\n')) {
    const l = raw.replace(/^(\s*(?:[>#*\-–•]+|\d+[.)])\s*)+/, '').replace(/[*_`]+/g, '').trim();
    if ([...l].length < 2) continue;
    // 제목 줄("## 의견")은 말이 아니라서 건너뛴다. 제목밖에 없을 때만 그 제목을 쓴다
    if (/^\s*#/.test(raw)) { head ||= l; continue; }
    return clip(l, max);
  }
  return clip(head, max);
}

// 이 실행·이 단계의 메시지를 뒤에서부터(실행을 시작한 내 말까지만) 훑는다
function stageMessages(messages, run, stageIndex) {
  const out = [];
  const list = Array.isArray(messages) ? messages : [];
  if (!run) return out;
  for (let k = list.length - 1, n = 0; k >= 0 && n < 600; k--, n++) {
    const m = list[k];
    if (m?.id === run.userMessageId) break;
    if (m?.role === 'agent' && m.runId === run.id && (stageIndex == null || m.stageIndex === stageIndex)) out.push(m);
  }
  return out.reverse();
}

// 도구 블록의 종류와 "무엇을"은 블록이 그대로인 동안 다시 계산하지 않는다(화면을 그릴 때마다 단계의 모든 블록을 훑기 때문이다)
const facts = new WeakMap();
function toolFacts(b) {
  const had = facts.get(b);
  if (had && had.input === b.input && had.name === b.name) return had;
  const now = { input: b.input, name: b.name, kind: toolKind(b.name), target: toolTarget(b.input), key: String(pickInput(b.input).v).trim() };
  facts.set(b, now);
  return now;
}

// 사람마다 한 일: { 에이전트 id: [{ id, kind, name, target, key, status }] } (오래된 것부터). key: 줄이기 전의 값(같은 자료인지 가를 때만 쓴다). 서브에이전트의 도구는 뺀다(그 사람의 일이 아니다)
export function activity(messages, run, stageIndex) {
  const by = {};
  for (const m of stageMessages(messages, run, stageIndex)) {
    for (const b of Array.isArray(m.blocks) ? m.blocks : []) {
      if (b?.kind !== 'tool' || b.sub) continue;
      const f = toolFacts(b);
      (by[m.agentId] ||= []).push({ id: `${m.id}:${b.id}`, kind: f.kind, name: String(b.name || ''), target: f.target, key: f.key, status: ['running', 'done', 'error', 'stopped'].includes(b.status) ? b.status : 'done' });
    }
  }
  return by;
}

// 회의에서 한 말(차례대로): [{ id, agentId, text, live, conclude }]
export function meetingTalk(messages, run, stageIndex) {
  return stageMessages(messages, run, stageIndex).filter((m) => m.meeting).map((m) => ({
    id: String(m.id), agentId: String(m.agentId), live: m.status === 'streaming', conclude: m.meeting.phase === 'conclude',
    // 끝까지 쓴 말만 글로 보인다(오류·중지로 끊긴 조각은 한 말이 아니다)
    text: m.status === 'done' || m.status == null ? firstLine(m.text) : '',
  }));
}

// 이름에 이런 말이 든 도구는 읽기·검색 쪽으로 분류돼도 "본 자료"로 세지 않는다(예: mcp__github__create_issue)
const CHANGES = /creat|updat|delet|remov|write|edit|send|post|push|merge|comment|upload|insert|patch|set_|add_/i;
// MCP 도구는 맨 뒤 이름의 낱말로 본다: 읽는 말(get·list·search…)이 바꾸는 말보다 먼저 나와야 "본 자료"다(save_issue·execute_sql 은 아니다)
const LOOK = /^(?:get|list|search|read|fetch|query|find|view|browse|lookup|retrieve|describe|show)$/i;
const ALTER = /^(?:create|update|delete|remove|write|edit|send|post|push|merge|upload|insert|patch|set|add|save|reply|execute|run|apply|move|replace)$/i;
function onlyLooks(name) {
  if (!/^mcp[_:]/i.test(name)) return !CHANGES.test(name);
  const words = name.split(/__|[.:/]/).pop().replace(/([a-z])([A-Z])/g, '$1_$2').split(/[-_]/);
  const [look, alter] = [words.findIndex((w) => LOOK.test(w)), words.findIndex((w) => ALTER.test(w))];
  return look >= 0 && (alter < 0 || look < alter) && !words.some((w, i) => /^replace$/i.test(w) || (/^(?:or|and)$/i.test(w) && ALTER.test(words[i + 1] || ''))); // get_or_create 는 바꾸는 도구다
}
const TOOL_ACT = { search: 'search', read: 'read', run: 'run', edit: 'write' };
const PLAIN = { think: 'think', write: 'write', wait: 'wait', lead: 'hold', limit: 'paused', error: 'error', done: 'done', off: 'off' };
export function actOf(p) {
  if (p?.st === 'tool') return TOOL_ACT[p.tool] || 'tool';
  if (p?.st === 'meet') return p.speaker ? 'talk' : 'listen';
  return PLAIN[p?.st] || 'idle';
}

const TITLE = () => ({ research: t('찾아보는 중'), meet: t('회의하는 중'), build: t('만드는 중'), review: t('확인하는 중'), work: t('일하는 중') });

function personView(p, items = []) {
  const act = actOf(p);
  const info = p.st && p.st !== 'idle' ? personInfo(p) : null;
  const now = [...items].reverse().find((x) => x.status === 'running');
  return {
    id: p.id, name: p.name, gone: !!p.gone, act, chair: !!p.chair, opp: !!p.opp, away: !!p.away, subs: p.subs || 0,
    status: info?.text || '', icon: info?.icon || 'moon', cls: info?.cls || 'idle',
    label: [p.name, info?.text, now?.target, p.subs > 0 && t('하위 에이전트 {n}개 일하는 중', { n: p.subs }), p.chair && t('진행자'), p.opp && t('반대편')].filter(Boolean).join(' · '),
  };
}

/**
 * @param m stageModel() 의 결과
 * @param opts { messages: 세션의 메시지, run: 그 세션의 마지막 실행, roleOf: (에이전트 id) → 역할 글 }
 * @returns {{ key, kind, at, steps, title, sub, banner, people, more, moreNames, desks?, found?, foundN?, crits?, critMore?, checking?, stamp?, bubbles?, conclusion?, phase? }}
 */
export function sceneView(m, { messages = [], run = null, roleOf = () => '' } = {}) {
  const all = m?.stations || [];
  const at = m?.active && m.scrollTo != null ? all.find((x) => x.i === m.scrollTo) || null : null;
  const steps = (m?.segs || []).map((s) => ({ i: s.i, n: s.i + 1, label: s.label, state: s.state, on: !!at && s.i === at.i }));
  // 일하는 중이 아닌 까닭(내 차례·한도 대기·끊김·오류)은 띠로 한 번 더 보인다
  const hot = m?.lost ? 'off' : m?.ask ? (m.ask.cls === 'err' ? 'err' : m.ask.cls === 'cut' ? 'off' : 'me') : m?.limit || m?.now?.cls === 'limit' ? 'lim' : '';
  const banner = hot ? { cls: hot, icon: m.now.icon, text: m.ask && hot === 'me' ? t('내 차례 · {title}', { title: m.ask.title }) : m.now.text } : null;

  // 계속 일하기(결정 0061)로 쉬는 동안은 앞 목표의 확인 장면을 남기지 않고 쉬는 모습을 보인다
  const resting = !!m?.active && !!run?.rest;
  if (!at || resting) {
    // 쉬는 중·끝난 뒤: 팀 사람들을 한 줄로. 잘 끝났으면 도장을 찍는다. 도장 글은 실제 끝 상태 그대로다(검수 없이 끝난 일에 "통과"라고 찍지 않는다)
    const seen = new Set();
    // crew: 접힌 단계의 사람까지 모두(단계가 많은 일이 끝났을 때 앞 단계 사람이 빠지지 않게)
    const everyone = (m?.crew || all.flatMap((x) => [...x.people, ...(x.rest || [])])).filter((p) => !seen.has(p.id) && seen.add(p.id));
    const none = !m || m.goal?.kind === 'none';
    const pass = !!m && !m.active && m.end?.kind === 'pass' && !none;
    const shown = everyone.slice(0, SEATS.rest);
    const title = none ? t('쉬는 중') : m.now.text;
    return {
      key: `${m?.runId || ''}:rest`, kind: 'rest', at: null, steps, banner: banner && banner.text === title ? null : banner, // 제목과 같은 말을 띠로 또 하지 않는다
      title, sub: none ? t('할 일을 보내면 여기서 일하는 모습이 보여') : m.goal.text,
      people: shown.map((p) => ({ ...personView(p), act: pass ? 'done' : actOf(p) })), more: everyone.length - shown.length, moreNames: everyone.slice(SEATS.rest).map((p) => p.name),
      stamp: pass ? 'pass' : null, stampText: pass ? m.end.text : '',
    };
  }

  const kind = sceneKind(at, roleOf);
  const everyone = [...at.people, ...(at.rest || [])];
  const shown = everyone.slice(0, SEATS[kind] || 4);
  const acts = activity(messages, run, at.i);
  const out = {
    key: `${m.runId || ''}:${at.i}:${kind}`, kind, at: at.i, steps, banner,
    title: m.ask?.kind === 'paused' ? m.ask.title : at.state === 'run' ? TITLE()[kind] : stationInfo(at.state).text,
    sub: [at.label, at.meeting?.label, at.ret && t('되돌림 {n}/{of}', at.ret), at.parallel > 1 && `×${at.parallel}`].filter(Boolean).join(' · '),
    people: shown.map((p) => personView(p, acts[p.id])), more: everyone.length - shown.length, moreNames: everyone.slice(shown.length).map((p) => p.name),
  };

  if (kind === 'meet') {
    const every = meetingTalk(messages, run, at.i);
    // 결론은 그 뒤에 다른 회의 말이 없을 때만 지금 결론이다. 회의를 다시 열었으면(수정 요청) 옛 결론 뒤의 말만 본다
    const endAt = every.findLastIndex((x) => x.conclude && !x.live && x.text);
    const end = endAt >= 0 && endAt === every.length - 1 ? every[endAt] : null;
    const talk = end ? [] : every.slice(endAt + 1);
    const live = talk.filter((x) => x.live);
    const last = talk.filter((x) => !x.live && x.text && !x.conclude).at(-1);
    // 말풍선: 지금 쓰는 사람은 모두 점 세 개, 글은 바로 앞에 끝난 말 하나. 한 사람에 하나만. 결론이 난 뒤에는 탁자의 결론이 그 자리를 대신한다
    const bubbles = live.map((x) => ({ id: x.id, agentId: x.agentId, text: '', live: true }));
    if (last && !bubbles.some((b) => b.agentId === last.agentId)) bubbles.push({ id: last.id, agentId: last.agentId, text: last.text, live: false });
    return { ...out, bubbles: bubbles.filter((b) => shown.some((p) => p.id === b.agentId)), conclusion: end ? end.text : '', phase: at.meeting?.label || '' };
  }

  if (kind === 'review' && at.review?.length) {
    const MAX = 5;
    // 이번 판정이 아직이면 지난 바퀴의 통과·불합격을 이번 것처럼 보이지 않는다
    const list = at.judged ? at.review : at.review.map((c) => (c.verdict === 'check' ? c : { ...c, verdict: 'open' }));
    return {
      ...out, crits: list.slice(0, MAX), critMore: Math.max(0, list.length - MAX), checking: list.some((c) => c.verdict === 'check'),
      // 이번 판정이 끝났고(judged) 모두 통과이고 지키기로 한 것도 지켰을 때만 도장
      stamp: at.judged && !at.broken && list.every((c) => c.verdict === 'pass') ? 'pass' : null,
    };
  }

  // 책상 장면(조사·만들기·그 밖의 일·기준 없는 확인): 사람마다 방금 한 일 세 개
  const desks = shown.map((p) => {
    const items = acts[p.id] || [];
    const now = [...items].reverse().find((x) => x.status === 'running') || null;
    return { id: p.id, items: items.slice(-3), now, term: now?.kind === 'run' };
  });
  if (kind !== 'research') return { ...out, desks };
  // 조사: 다 본 자료(검색·읽기)는 게시판에 쪽지로 붙는다. 같은 자료는 한 번만 세고, 무언가를 만들거나 바꾸는 도구(MCP 포함)는 뺀다
  const uniq = new Map();
  for (const x of shown.flatMap((p) => acts[p.id] || [])) {
    if (x.status !== 'done' || !x.target || !(x.kind === 'search' || x.kind === 'read') || !onlyLooks(x.name)) continue;
    uniq.delete(x.key); // 다시 본 자료는 맨 뒤로. 이름만 같은 다른 파일은 따로 센다
    uniq.set(x.key, x);
  }
  const done = [...uniq.values()];
  return { ...out, desks, found: done.slice(-6), foundN: done.length };
}
