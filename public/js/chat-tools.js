// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 채팅 화면이 쓰는 작은 계산들(화면 코드와 떨어져 있어 테스트에서 바로 부를 수 있다)

// 번호·글머리 목록을 쓰다가 줄을 바꾸면 다음 번호를 이어 준다. 빈 항목에서 줄을 바꾸면 목록을 끝낸다.
// start·end: 커서(선택 영역)의 시작과 끝. 돌려주는 값: { text, caret, insert | remove } 또는 null(목록이 아니면 평소처럼 줄만 바꾼다)
// insert: 커서 자리에 넣을 글. remove: 지울 범위 [시작, 끝](빈 항목에서 목록을 끝낼 때)
export function continueList(text, start, end = start) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const line = text.slice(lineStart, start);
  const m = line.match(/^(\s*)(?:(\d{1,3})([.)])|([-*•]))\s+(.*)$/);
  if (!m) return null;
  const [, indent, num, sep, bullet, rest] = m;
  if (!rest.trim()) { // 빈 항목: 표시를 지우고 목록을 끝낸다
    const lineEnd = text.indexOf('\n', end);
    if (text.slice(end, lineEnd < 0 ? undefined : lineEnd).trim()) return null; // 커서 뒤에 글이 있으면 평소처럼 줄만 바꾼다
    return { text: text.slice(0, lineStart) + text.slice(end), caret: lineStart, remove: [lineStart, end] };
  }
  const mark = num ? `${Number(num) + 1}${sep} ` : `${bullet} `;
  const ins = `\n${indent}${mark}`;
  return { text: text.slice(0, start) + ins + text.slice(end), caret: start + ins.length, insert: ins };
}

// 대화에서 찾기: 화면에 그리지 않은 앞 메시지까지 포함해, 그 말이 든 메시지의 id 를 대화 순서대로 돌려준다(대소문자 무시)
export function findInMessages(messages, q) {
  const k = String(q || '').trim().toLowerCase();
  if (!k) return [];
  return messages.filter((m) => (m.role === 'user' || m.role === 'agent') && !m.handoffAsk && (m.text || '').toLowerCase().includes(k)).map((m) => m.id);
}

// 에이전트가 사용자에게 묻는 블록(oc-ask)은 선택 카드로 보여 주니 본문에서는 뺀다.
// asks: 서버가 질문으로 받은 블록들({ from, to } = 글에서의 자리). 그 자리만 뺀다.
// 쓰는 중이면 마지막으로 받은 블록 뒤에 나오는 블록(아직 서버가 읽기 전이거나 쓰다 만 것)도 감춘다.
// 다 쓴 뒤에 서버가 받지 않은 블록(형식이 틀렸거나, 횟수를 넘었거나, 예로 든 것)은 그대로 보여서 사용자가 글로 읽을 수 있다
export function hideAsks(text, asks = [], streaming = false) {
  const src = String(text || '');
  const spans = (asks || []).filter((a) => Number.isInteger(a.from) && Number.isInteger(a.to) && a.from >= 0 && a.to > a.from && a.to <= src.length).sort((a, b) => a.from - b.from);
  let out = '';
  let at = 0;
  for (const a of spans) {
    if (a.from < at) continue;
    out += src.slice(at, a.from);
    at = a.to;
  }
  const tail = src.slice(at);
  // 쓰는 중에는 끝에 오는 질문 블록과 진행자에게 묻는 블록·작은 회의 블록(결정 0031)도 감춘다(서버가 읽기 전. 다 쓴 뒤 받지 않은 블록은 그대로 보인다)
  return out + (streaming ? tail.replace(/```oc-(?:ask|lead|meet)[\s\S]*$/, '') : tail);
}

// 회의 차례 답 끝의 질문 블록(oc-check)은 글 아래 "확인 필요" 줄로 보여 주니 본문에서는 뺀다(hideAsks 와 같은 방식).
// check: 서버가 질문으로 받은 블록({ from, to } = 글에서의 자리). 그 자리에서 글이 정말 ```oc-check 로 시작할 때만 감춘다(아니면 글을 그대로 둔다).
// 쓰는 중이면 끝에 오는 블록(아직 서버가 읽기 전이거나 쓰다 만 것)도 감춘다. 다 쓴 뒤에 서버가 받지 않은 블록(형식이 틀린 것)은 그대로 보인다
export function hideCheck(text, check = null, streaming = false) {
  const src = String(text || '');
  const ok = check && Number.isInteger(check.from) && Number.isInteger(check.to) && check.from >= 0 && check.to > check.from && check.to <= src.length
    && src.startsWith('```oc-check', check.from);
  const out = ok ? src.slice(0, check.from) + src.slice(check.to) : src;
  return streaming ? out.replace(/```oc-check[\s\S]*$/, '') : out;
}

// 진행자 답 끝의 목표 카드 블록(oc-goal)은 목표 카드로 보여 주니 본문에서는 뺀다(hideCheck 와 같은 방식, 결정 0014).
// goal: 서버가 카드로 받은 블록의 자리({ from, to }). 블록은 답의 맨 끝이라 질문 블록 자리보다 뒤에 있다: 질문 블록을 빼기 전에 먼저 부른다
export function hideGoal(text, goal = null, streaming = false) {
  const src = String(text || '');
  const ok = goal && Number.isInteger(goal.from) && Number.isInteger(goal.to) && goal.from >= 0 && goal.to > goal.from && goal.to <= src.length
    && src.startsWith('```oc-goal', goal.from);
  const out = ok ? src.slice(0, goal.from) + src.slice(goal.to) : src;
  return streaming ? out.replace(/```oc-goal[\s\S]*$/, '') : out;
}

// 진행자 답 끝의 조사 질문 블록(oc-research)은 질문 목록으로 보여 주니 본문에서는 뺀다(hideGoal 과 같은 방식, 결정 0017).
// block: 서버가 질문으로 받은 블록의 자리({ from, to }). 받지 않은 블록(형식이 깨진 것)은 그대로 보인다. 쓰는 중이면 끝의 블록도 감춘다
export function hideResearch(text, block = null, streaming = false) {
  const src = String(text || '');
  const ok = block && Number.isInteger(block.from) && Number.isInteger(block.to) && block.from >= 0 && block.to > block.from && block.to <= src.length
    && src.startsWith('```oc-research', block.from);
  const out = ok ? src.slice(0, block.from) + src.slice(block.to) : src;
  return streaming ? out.replace(/```oc-research[\s\S]*$/, '') : out;
}

// 진행자 답 끝의 계획 블록(oc-cards)은 계획 카드로, 일 단계 답 끝의 막힘 블록(oc-blocked)은 "막힘: 이유" 줄로 보여 주니 본문에서는 뺀다(결정 0018, hideGoal 과 같은 방식).
// 받지 않은 블록(형식이 깨진 것)은 그대로 보인다. 쓰는 중이면 끝의 블록도 감춘다
const hideBlock = (name) => (text, block = null, streaming = false) => {
  const src = String(text || '');
  const ok = block && Number.isInteger(block.from) && Number.isInteger(block.to) && block.from >= 0 && block.to > block.from && block.to <= src.length && src.startsWith(`\`\`\`${name}`, block.from);
  const out = ok ? src.slice(0, block.from) + src.slice(block.to) : src;
  return streaming ? out.replace(new RegExp(`\`\`\`${name}[\\s\\S]*$`), '') : out;
};
export const hidePlan = hideBlock('oc-cards');
export const hideBlocked = hideBlock('oc-blocked');
export const hideNext = hideBlock('oc-next'); // 다음 목표 찾기의 답 블록은 읽기 쉬운 한 줄로 보여 준다(결정 0045·0061)
// 카드 답의 배운 것 블록(oc-learned, 결정 0044 개정)을 자리와 상관없이 전부 뗀다(서버의 cutLearned 와 같이 쓴다). → { text, bodies: 블록 속 글들, at: 마지막 블록이 있던 자리 }
// 들여쓴 것, 백틱 네 개 이상, 여는 줄에 이어 쓴 JSON 도. 블록의 끝은 JSON 이 다 읽히는 줄이나 백틱 줄. 안 닫혔으면(다른 블록이 시작해도) JSON 처럼 생긴 줄까지만
// 떼서 뒤에 온 글을 잃지 않는다(쓰는 중이면 글 끝까지)
export function cutLearnedBlocks(text, streaming = false) {
  const lines = String(text || '').split('\n');
  const out = [];
  const bodies = [];
  let at = 0;
  const ok = (s) => { try { JSON.parse(s); return true; } catch { return false; } };
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^[ \t]*`{3,}[ \t]*oc-learned(?![\w-])\s*(.*?)\s*$/);
    if (!open) { out.push(lines[i]); continue; }
    at = out.join('\n').length;
    let body = '';
    let next = 0; // 블록 다음 줄(0: 아직 안 닫힘)
    for (let k = i; k < lines.length && !next; k++) {
      const seg = k > i ? lines[k] : open[1];
      if (k > i && /^\s*`{3,}[\w-]/.test(seg)) break; // 다른 블록이 시작했다
      const close = k > i ? seg.match(/^\s*`{3,}(.*?)\s*$/) : null;
      const last = close || seg.match(/^(.*?)`{3,}\s*$/);
      if (last) {
        next = k + 1;
        if (close) lines[k] = close[1].trim(); else body += last[1];
        if (close?.[1].trim()) next = k; // 닫는 줄에 이어 쓴 글은 남긴다
        break;
      }
      body += `${seg}\n`;
      if (/[}\]]\s*$/.test(seg) && ok(body)) {
        next = k + 1;
        let n = next;
        while (n < lines.length && !lines[n].trim()) n++;
        const fence = (lines[n] ?? '').match(/^\s*`{3,}(?![`\w-])\s*(.*)$/);
        if (fence) { lines[n] = fence[1]; next = fence[1].trim() ? n : n + 1; } // 닫는 줄에 이어 쓴 글은 남긴다
      }
    }
    if (!next) {
      next = i + 1;
      while (next < lines.length && (streaming || /^\s*[{}[\]",]/.test(lines[next]))) next++;
      body = [open[1], ...lines.slice(i + 1, next)].join('\n');
    }
    bodies.push(body.trim());
    i = next - 1;
  }
  return { text: out.join('\n'), bodies, at };
}
// 서버가 답에서 떼기 전(쓰는 동안)에 화면에서 감춘다
export const hideLearned = (text, streaming = false) => cutLearnedBlocks(text, streaming).text;
export const hideTeam = hideBlock('oc-team'); // 문서로 팀 짜기의 초안 블록은 팀 제안 카드로 보여 준다(결정 0024)

// 검수 답 끝의 판정 블록(oc-review)은 기준표로 보여 주니 본문에서는 뺀다(hideGoal 과 같은 방식, 결정 0015).
// block: 서버가 판정으로 받은 블록의 자리({ from, to }). 받지 않은 블록(일회용 값이 틀렸거나 형식이 깨진 것)은 그대로 보인다. 쓰는 중이면 끝의 블록도 감춘다
export function hideReview(text, block = null, streaming = false) {
  const src = String(text || '');
  const ok = block && Number.isInteger(block.from) && Number.isInteger(block.to) && block.from >= 0 && block.to > block.from && block.to <= src.length
    && src.startsWith('```oc-review', block.from);
  const out = ok ? src.slice(0, block.from) + src.slice(block.to) : src;
  return streaming ? out.replace(/```oc-review[\s\S]*$/, '') : out;
}

// 답 머리 모델 칩의 툴팁(결정 0022): 요청한 AI(에이전트 설정, 자동 라우팅이면 그렇다고)와 실제로 돈 AI 가 다르거나 이유 코드가 있으면 "요청: …"과 "이유: …" 두 줄.
// 같고 이유가 없으면 ''. 이유 코드는 서버가 코드가 한 일만 적는다. t: 화면 번역 함수, label: 프로바이더 id → 이름(화면이 넘긴다)
export function routeTip(route, { t = (s) => s, label = (p) => p } = {}) {
  const a = route?.asked;
  const r = route?.ran;
  if (!a || !r) return '';
  const why = Array.isArray(route.why) ? route.why : [];
  if (a.provider === r.provider && a.model === r.model && a.effort === r.effort && !why.length) return '';
  const ai = (x) => (x.provider === 'auto' ? t('자동 라우팅') : [label(x.provider), x.model, x.effort].filter(Boolean).join(' · '));
  const W = { auto: t('자동 라우팅'), 'near-limit': t('한도 임박'), 'daily-budget': t('하루 예산 다 씀'), 'daily-pace': t('하루 예산 속도'), takeover: t('이어받기'), 'wait-reset': t('한도 풀림 기다림'), 'account-gone': t('지운 계정'), 'signed-out': t('로그인 안 됨'), sealed: t('저절로 시작한 일'), raised: t('윗등급에게 넘김'), 'level-easy': t('쉬운 카드'), 'level-hard': t('어려운 카드'), 'level-lift': t('판정 뒤 한 단계 올림') };
  // 일 카드 난이도 맞춤(결정 0052): 난이도 한 줄(기록만이면 실제로 적용한 게 아니라 '(적용)'을 안 붙인다), 기록만(shadow)이면 켰으면 골랐을 모델·노력 한 줄(지금과 같으면 "켜도 같아")
  const lv = route.level;
  const L = { easy: t('쉬움'), normal: t('보통'), hard: t('어려움') };
  // 켰을 때 고를 모델·노력이 지금 돈 것과 같으면 "켜도 같아"(같은 이름을 두 번 보여 주지 않게)
  const same = lv?.would && lv.would.model === r.model && (lv.would.effort || '') === (r.effort || '');
  const would = lv?.mode === 'shadow' && lv.would ? [same ? t('기록만: 켜도 같아') : t('기록만: 켰으면 {model}', { model: [lv.would.modelLabel || lv.would.model, lv.would.effort].filter(Boolean).join(' · ') })] : [];
  const level = lv ? [lv.mode === 'shadow' ? t('난이도: {level}', { level: L[lv.level] || lv.level }) : t('난이도: {level}(적용)', { level: L[lv.level] || lv.level }), ...would] : [];
  return [t('요청: {ai}', { ai: ai(a) }), t('이유: {why}', { why: why.length ? why.map((w) => W[w] || w).join(', ') : t('기록된 이유 없음') }), ...level].join('\n');
}

// 답 머리에 "에이전트가 씀 · 사용자 확인 안 함"을 붙일 답인가(결정 0022): 목표 일 실행의 일 단계·일 카드 답과 회의 결론,
// 두 갈래의 한 장 요약·진행자 답·작은 회의의 의견과 결론(결정 0031. 사용자가 고르거나 카드 담당이 받아 쓰는 글이다).
// 조사·계획·검수·회의 차례, 목표 차례, 목표가 아닌 실행의 답은 아니다. run: 그 답의 실행(실행 기록이 잘렸으면 없고, 그때는 일 카드 답만 안다)
export function agentWrote(m, run) {
  if (!m || (!m.card && run?.mission !== 'work')) return false;
  if (['fork', 'lead', 'meet', 'sum', 'find'].includes(m.prep?.kind)) return true; // sum: 끝난 목표의 진행자 정리(결정 0025 개정), find: 다음 목표 찾기(결정 0045)
  return m.meeting ? m.meeting.phase === 'conclude' : !m.review && !m.prep && !m.once;
}

// 입력 기록(↑/↓, 셸처럼): 이 세션에서 내가 보낸 말을 최근 것부터 입력칸에 불러온다.
// 보낸 말 목록(오래된 것 → 최근): 사용자 메시지의 글. 앱이 만든 방 실행 꼬리표(roomRun)·다음 일 제안에서 고른 요청(nextOf, 결정 0042)·스스로 이어 가기가 만든 요청(autoOf, 결정 0045)·빈 글은 빼고, 바로 앞과 같은 글은 한 번만, 최근 max 개
export function sentTexts(messages = [], max = 100) {
  const out = [];
  for (const m of messages || []) {
    if (m?.role !== 'user' || m.roomRun || m.nextOf || m.autoOf) continue;
    const v = String(m.text || '').trim();
    if (v && out.at(-1) !== v) out.push(v);
  }
  return out.slice(-max);
}

// ↑/↓ 한 번의 기록 이동. 기록 밖에서는 입력칸이 비었거나, ↑ 는 커서가 첫 줄 맨 앞(0), ↓ 는 마지막 줄 맨 끝일 때만 연다(글을 고르고 있으면 안 연다).
// 기록을 보는 중(nav 가 있다)에는 커서 자리를 보지 않고 넘긴다(불러온 글의 커서를 어디에 두었든 계속 넘어가게. 글을 고치면 기록 밖이 된다).
// nav: 지금 기록 위치 { idx: sent 의 칸, draft: 기록을 열기 전에 쓰던 글 } 또는 null(기록 밖).
// 돌려주는 값: { text, nav, caret(놓을 커서 자리) } 또는 null(평소처럼 커서를 옮긴다).
// ↑ 로 불러온 글은 커서를 맨 앞에, ↓ 로 불러온 글은 맨 끝에 둔다(같은 키를 이어 누르면 계속 넘어가게). 가장 최근 말 다음(↓)은 쓰던 글로 돌아간다
export function historyStep(key, { text = '', start = 0, end = start, sent = [], nav = null } = {}) {
  const up = key === 'ArrowUp';
  if (!up && key !== 'ArrowDown') return null;
  if (!nav && (start !== end || (text && (up ? start !== 0 : start !== text.length)))) return null;
  if (up) {
    const idx = nav ? nav.idx - 1 : sent.length - 1;
    if (idx < 0 || idx >= sent.length) return null; // 보낸 말이 없거나 가장 오래된 말에서 더 올라가지 않는다
    return { text: sent[idx], nav: { idx, draft: nav ? nav.draft : text }, caret: 0 };
  }
  if (!nav) return null;
  if (nav.idx + 1 < sent.length) {
    const v = sent[nav.idx + 1];
    return { text: v, nav: { idx: nav.idx + 1, draft: nav.draft }, caret: v.length };
  }
  return { text: nav.draft, nav: null, caret: nav.draft.length };
}
