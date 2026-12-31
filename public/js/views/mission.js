// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 목표 모드 화면(결정 0014): 채팅의 목표 카드(확인·고쳐서 확인·그만, 끊긴 목표 이어서·버리기)와 오른쪽 패널의 "진행 기록" 탭.
// 카드는 서버가 저장한 초안을 그대로 보여 주고, 확인할 때 보여 주던 값 전체를 같이 보낸다(서버가 저장된 초안과 글자까지 대조한다)
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, ProviderChip, Toggle, PERM_LABEL, fmtTok } from '../ui.js';
import { state, changed, toast, agentById, nameById, teamById } from '../state.js';
import { get, post, put } from '../api.js';
import { t, locale } from '../i18n/index.js';
import { sumEstimate, limitRows, recordAge, goalAis, rateRows, goalAverage } from '../mission-numbers.js';
import { WIN_LABEL } from './session.js'; // 한도 창 이름(세션 화면의 계정 한도와 같은 이름)
import { answerRows, durationWords, unverifiedLines, failWords, raisedWords, forkLines, crossWords, cardLines, ownerLine, callWords, verdictWord } from '../report-lines.js'; // 완주 보고의 글줄(서버가 기억에 넣는 글 판과 같은 함수, 결정 0025)
import { goalEndWord, raiseChoices, gateKeys } from '../stage-model.js'; // 끝 상태 이름(흐름 무대의 끝 깃발과 같은 말), 넘기기 보기·번호 키(결정 0027)
import { forkDigest } from '../fork-hash.js'; // 두 갈래 카드의 본 것 해시(서버 forkHash 와 같은 글, 결정 0031)
import { cardWarn, rolePreset, presetName, roleKind } from '../role-presets.js'; // 역할 틀(결정 0043): 카드 배정이 틀·권한과 어긋나면 경고만
import { agentLayer } from '../layers.js'; // 층 표(결정 0046)
import { showHidden } from '../hidden-chars.js'; // 바깥 보고의 보이지 않는 글자 드러내기(서버 outsideLine 과 같은 함수, 결정 0038)
import { levelOf } from '../card-level.js'; // 일 카드 난이도(서버 라우팅과 같은 규칙, 결정 0052)

const CRIT_COUNT = 7; // 서버와 같은 상한(server/mission.js)
const lines = (text) => String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
// 카드 값(서버가 대조하는 모양). 기준마다 확인 방법(checks)과 바뀌면 안 되는 것(keep)은 있을 때만(결정 0014 개정. 옛 카드는 없다)
const viewOf = (x) => ({
  goal: x?.goal || '', criteria: [...(x?.criteria || [])], outOfScope: [...(x?.outOfScope || [])], userDecides: [...(x?.userDecides || [])],
  ...(x?.checks?.some(Boolean) ? { checks: [...x.checks] } : {}), ...(x?.keep?.length ? { keep: [...x.keep] } : {}),
});
const checksOf = (v) => v.criteria.map((_, i) => v.checks?.[i] || '');

// 목표 상태 칩: [글, 칩 모양]
export const missionChip = (status) => ({
  drafting: [t('초안 쓰는 중'), ' accent'], draft: [t('확인 기다림'), ' warn'], active: [t('진행 중'), ' accent'], waiting: [t('답을 기다림'), ' warn'],
  unreviewed: [t('일 끝 · 판정 없음'), ' ok'], done: [t('통과로 끝'), ' ok'], accepted: [t('받아들임'), ' ok'], stopped: [t('멈춤'), ' warn'], cancelled: [t('닫힘'), ''], cut: [t('끊김'), ' err'],
}[status] || [status, '']);

// 기준 판정 칩(결정 0015): [글, 칩 모양]
export const verdictChip = (status) => ({ pass: [t('통과'), ' ok'], fail: [t('불합격'), ' err'], unknown: [t('확인 못 함'), ' warn'] }[status] || [t('아직'), '']);

// ── 일하기 전 조사와 회의(결정 0017) ──
// 카드의 기본 체크: 할 수 있고 진행자가 바로 실행을 권하지 않았으면 켜짐(서버가 정한 on)
const prepOf = (p) => ({ research: !!p?.research?.on, meeting: !!p?.meeting?.on });
// 확인한 카드에 남는 한 줄
const prepWords = (c) => (c.research && c.meeting ? t('일하기 전에 조사하고 회의해.') : c.research ? t('일하기 전에 조사해(회의는 안 해).') : c.meeting ? t('일하기 전에 회의해(조사는 안 해).') : t('조사·회의 없이 바로 일해.'));
// 어림값 한 줄(이 대목만): 조사는 훑어보기 1 + 질문 뽑기 1 + 질문마다 1, 회의는 서버가 지금 회의 엔진대로 센 수(참석자 × 바퀴). 목표 차례·일 단계·기준 판정은 따로
function prepEstimate(pp, on) {
  const parts = [];
  if (on.research) parts.push(t('조사 {min}~{max}번(훑어보기 1 + 질문 뽑기 1 + 질문마다 1, 질문 {a}~{b}개)', { min: pp.research.min, max: pp.research.max, a: pp.research.min - 2, b: pp.research.max - 2 }));
  if (on.meeting) {
    // 1바퀴에 반대편을 포함한 모두의 입장이 같으면 차례 바퀴를 건너뛰어 덜 든다(결정 0017. 서버가 센 fewer 가 calls 보다 작을 때만)
    const fewer = pp.meeting.fewer && pp.meeting.fewer < pp.meeting.calls ? pp.meeting.fewer : 0;
    parts.push(fewer ? t('회의 약 {n}번(참석자 {p}명 · {r}바퀴, 1바퀴에 반대편을 포함한 모두의 입장이 같으면 {f}번으로 줄어)', { n: pp.meeting.calls, p: pp.meeting.who.length, r: pp.meeting.rounds, f: fewer })
      : t('회의 약 {n}번(참석자 {p}명 · {r}바퀴)', { n: pp.meeting.calls, p: pp.meeting.who.length, r: pp.meeting.rounds }));
    if (pp.meeting.checks) parts.push(t('회의 중 조사로 최대 {n}번 더', { n: pp.meeting.checks }));
  }
  // 질문 블록·빈 답을 다시 요청하거나, 다시 시도·이어받기를 하면 그만큼 더 든다
  return `${t('어림값(일하기 전 대목만)')}: ${parts.join(' · ')}. ${t('블록이나 빈 답을 다시 요청하거나 다시 시도하면 더 들어.')}`;
}
// ── 호출 어림·구독 한도·한도 대기(결정 0019) ──
// 시각 한 줄: 오늘이면 시:분, 아니면 월/일 시:분(24시간제는 0~23시로. 자정이 24:05 로 보이지 않게)
const when = (ms) => {
  const d = new Date(ms);
  const same = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(locale(), same ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};
// 목표 카드의 호출 어림 줄: 서버가 실은 조각(m.estimate)을 지금 고른 값으로 더한다(서버도 같은 함수로 확인 시점의 값을 적는다). 예측이 아니라 대략치라고 밝힌다
function EstimateLine({ est, pick, ladder = false }) {
  if (!est) return null;
  const e = sumEstimate(est, pick);
  const words = { min: e.min, max: e.max, spent: e.spent, n: e.returns, cap: e.cap };
  return html`<div class="goal-sec goal-estimate">
    <div class="small muted"><b>${t('호출 어림')}</b></div>
    <div class="small">${e.returns ? t('대략 {min}~{max}번 호출(목표 잡기에 이미 쓴 {spent}번·자동 되돌림 최대 {n}번 포함) · 상한 {cap}번', words) : t('대략 {min}~{max}번 호출(목표 잡기에 이미 쓴 {spent}번 포함) · 상한 {cap}번', words)}</div>
    ${e.max > e.cap && html`<div class="small">${t('상한에 닿으면 물어볼게.')}</div>`}
    <div class="small muted">${t('예측이 아니라 대략치야. 블록이나 빈 답을 다시 요청하거나, 오류로 다시 하거나, 다른 AI가 이어받거나, 한도에 걸려 다시 하면 더 들어.')}</div>
    ${ladder && pick?.work === 'cards' && html`<div class="small muted">${t('사다리 팀이라 막힌 카드를 윗등급에게 넘기면 그만큼 더 들어(어림에 넣지 않았어).')}</div>`}
  </div>`;
}
// 구독 한도 줄: 그 목표에서 일할 AI들의 한도 기록 중 아직 유효한 창만(앱이 이미 받은 기록. 새로 읽지 않고, 이 목표가 몇 %를 쓸지 어림하지 않는다). 보일 창이 없으면 줄 자체를 안 그린다
// 기록이 몇 분·시간·일 전 것인지(24시간을 넘으면 오래된 기록)
const ageWords = (min) => {
  const a = recordAge(min);
  if (!a) return '';
  if (a.unit === 'min') return a.n < 1 ? t('방금 받은 기록') : t('{n}분 전 기준', { n: a.n });
  return a.unit === 'hour' ? t('{n}시간 전 기준', { n: a.n }) : t('{n}일 전 기준', { n: a.n });
};
// 구독 한도 % 상한(결정 0026): 줄 머리에 상한, 지금 일을 시작하면 상한 질문이 물을 AI 에는 "상한 넘음". 그 판단은 서버가 실제 검사와 같게 센 값(ask:
// 일을 다른 AI 로 넘기면 넘겨받는 AI, 이 목표에서 "계속"을 고른 AI·이미 다 찬 AI 는 빼고)이고, 서버 값이 아직 없으면 칩을 달지 않는다. 0 이면 끔
const capOf = () => { const n = Number(state.settings?.limitCap); return Number.isFinite(n) ? n : 90; };
function LimitLine({ providers, ask = [] }) {
  const asked = ask || [];
  const rows = limitRows(state.usage?.limits, [...new Set([...(providers || []), ...asked])]);
  if (!rows.length) return null;
  const cap = capOf();
  const over = (p) => cap > 0 && asked.includes(p);
  return html`<div class="goal-sec goal-limits">
    <div class="small muted"><b>${t('구독 한도(받은 기록)')}</b>${cap > 0 ? ` · ${t('상한 {n}%', { n: cap })}` : ` · ${t('상한 꺼짐')}`}</div>
    ${rows.map((r) => html`<div class="small"><${ProviderChip} id=${r.provider} /> ${r.windows.map((w) => `${WIN_LABEL[w.key] || w.key} ${w.pct}%${w.resetsAt ? ` (${t('{time} 초기화', { time: when(w.resetsAt * 1000) })})` : ''}`).join(' · ')}
      ${r.ago !== null && html`<span class="muted"> · ${ageWords(r.ago)}</span>`}${recordAge(r.ago)?.old ? html` <span class="chip warn">${t('오래된 기록')}</span>` : ''}${over(r.provider) ? html` <span class="chip warn">${t('상한 넘음 · 일을 시작하기 전에 물어')}</span>` : ''}</div>`)}
    <div class="small muted">${t('앱이 이미 받은 기록이야. 이 목표가 몇 %를 쓸지는 어림하지 않아.')}${cap > 0 ? ` ${t('일을 돌 AI 의 창이 상한 이상이면 새 일을 시작하기 전에 물어(사용률을 알려 주는 AI 만).')}` : ''}</div>
  </div>`;
}

// 조사 한 갈래가 끝나지 못한 이유(칩)
// 빈 답은 빈 답 다시 요청까지 두 번 놓친 갈래라 일 카드·판정과 같은 이름 "구멍"을 붙인다(결정 0018)
const missChip = (status) => ({ empty: `${t('빈 답')} · ${t('구멍')}`, failed: t('오류'), skipped: t('건너뜀') }[status] || t('끝나지 않음'));

// 조사 노트 카드(결정 0017): 코드가 묶은 카드. 머리에 확인 못 한 수, 질문마다 답의 앞부분과 그 답으로 가는 "전체 보기". 모두 에이전트가 쓴 글이다
export function ResearchCard({ m }) {
  const qs = m.questions || [];
  return html`<div class="msg proposal"><div class="hire goal-card" role="group" aria-label=${t('조사 노트')}>
    <div class="hire-head"><b>🔎 ${t('조사 노트')}</b><span class=${`chip${m.missing ? ' warn' : ' ok'}`}>${t('질문 {n}개 중 {m}개 확인 못 함', { n: m.total, m: m.missing })}</span>
      <span class="small muted">${t('에이전트가 씀 · 사용자 확인 안 함')}</span></div>
    ${(m.suspect !== undefined || m.unsourced !== undefined) && html`<div class="small">
      <span class=${`chip${m.suspect ? ' warn' : ''}`}>${t('지시처럼 보이는 줄 {n}개', { n: m.suspect || 0 })}</span> <span class=${`chip${m.unsourced ? ' warn' : ''}`}>${t('출처 없는 줄 {n}개', { n: m.unsourced || 0 })}</span>
      <span class="muted">${t('코드가 센 수')}</span></div>`}
    ${m.fallback && html`<div class="warnbox" role="note">${t('진행자 답에서 조사 질문을 읽지 못해서 질문 하나로 조사했어.')}</div>`}
    ${m.textOnly?.length && html`<div class="warnbox" role="note">${t('읽기 전용을 강제하는 장치가 없는 AI로 조사해서, 글 지시로만 묶였어: {names}', { names: m.textOnly.map((x) => `${x.name}(${x.ai})`).join(', ') })}</div>`}
    ${m.noTools?.length && html`<div class="small muted" role="note">${t('도구가 없는 AI라 검색 없이 아는 것으로만 조사했어: {names}', { names: m.noTools.map((x) => `${x.name}(${x.ai})`).join(', ') })}</div>`}
    ${m.noWebRead?.length && html`<div class="warnbox" role="note">${t('이 AI는 이 실행에서 웹을 읽지 못했어(성공한 웹 검색·가져오기 0번): {list}', { list: m.noWebRead.map((x) => `${x.id === 'scan' ? t('훑어보기') : x.id} ${x.name}(${x.ai}${x.errors ? ` · ${t('거부·실패 {n}번', { n: x.errors })}` : ''})`).join(', ') })}</div>`}
    ${qs.map((q) => html`<div class="research-q">
      <div class="small"><b>${q.id}</b> · ${q.text} <span class="muted">— ${agentById(q.agentId)?.name || q.agentId}</span>${q.status !== 'done' ? html` <span class="chip warn">${t('확인 못 함')} · ${missChip(q.status)}</span>` : ''}${q.noWebRead ? html` <span class="chip warn" title=${t('이 AI는 이 실행에서 웹을 읽지 못했어(성공한 웹 검색·가져오기 0번).')}>${t('웹 못 읽음')}</span>` : ''}</div>
      ${q.suspect > 0 && html`<div class="warnbox" role="note">${t('이 답에는 지시처럼 보이는 줄이 {n}개 있어. 일 단계에는 그 줄만 빼고 가.', { n: q.suspect })}</div>`}
      ${q.excerpt && html`<div class="small research-ex">${q.excerpt}${q.more ? '…' : ''}</div>`}
      ${q.msgId && html`<button type="button" class="btn ghost sm" onClick=${() => jump(q.msgId)}>${t('전체 보기')}</button>`}
    </div>`)}
  </div></div>`;
}

// 기준 줄의 번호: 기준 id 가 순서 번호(c1, c2, …)와 어긋나면(도중에 빼거나 더함, 결정 0014 개정) 판정·보고와 같은 id(c3)로, 아니면 지금처럼 1. 2.
const critNo = (list, c, i) => (list.some((x, k) => x.id && x.id !== `c${k + 1}`) ? c.id : i + 1);

// 기준 한 줄: 칩, 기준(사용자 확인), 근거(에이전트가 씀)
// 교차 검수(결정 0032)의 표시: 한 명만 본 기준, 판정 카드에서 사용자가 정한 것(사유는 사용자 글)
const PICK = () => ({ fix: t('불합격으로 고치기'), fold: t('합격으로 접기'), hold: t('보류') });
function CritRow({ c, n }) {
  const [label, cls] = verdictChip(c.status);
  return html`<div class="crit" role="listitem">
    <div class="crit-head"><span class=${`chip${cls}`}>${label}</span><span>${n ? `${n}. ` : ''}${c.text || c.id}</span>${c.changed && html` <span class="chip accent" title=${t('목표가 도는 중에 사용자가 바꾼 기준이야. 바꾼 뒤의 판정만 셀게.')}>${c.changed === 'added' ? t('사용자가 더함') : t('사용자가 고침')}</span>`}${c.one && html` <span class="chip" title=${t('다른 검수자의 판정을 받지 못한 기준이야.')}>${t('한 명만 봄')}</span>`}${c.user && html` <span class="chip accent">${t('사용자가 정함: {pick}', { pick: PICK()[c.user.pick] || c.user.pick })}</span>`}</div>
    ${c.evidence && html`<div class="small muted crit-ev">${c.evidence} <span class="crit-who">· ${t('에이전트가 씀 · 사용자 확인 안 함')}</span></div>`}
    ${c.user?.note && html`<div class="small crit-ev">${t('사유')}: ${c.user.note} <span class="crit-who muted">· ${t('사용자가 씀')}</span></div>`}
  </div>`;
}

// 검수 답의 기준표: 서버가 받은 판정(msg.review). 판정 블록을 받지 못했으면 그렇다고만 보여 준다(블록 글은 본문에 그대로 남는다)
export function ReviewTable({ r }) {
  if (!r || (!r.results?.length && !r.missing)) return null;
  if (r.quota) return html`<div class="notice">🎯 ${t('검수자가 사용량 한도에 걸려 이 답에는 판정이 없어(같은 회차는 다시 판정하면 다음 답에 있어).')}</div>`; // 결정 0019
  if (r.missing) return html`<div class="notice">🎯 ${t('이 답에서는 판정 블록을 받지 못했어(판정 없음).')}</div>`;
  const t2 = { pass: 0, fail: 0, unknown: 0 };
  for (const x of r.results) t2[x.verdict] = (t2[x.verdict] || 0) + 1;
  // 교차 검수(결정 0032): 어느 쪽 검수자의 판정인지(합치기 전 한 사람의 판정이다)
  const who = r.role === 'red' ? t('레드팀 판정 · 합치기 전') : r.role === 'check' ? t('검증 판정 · 합치기 전') : '';
  return html`<div class="crit-table" role="list" aria-label=${t('기준 판정')}>
    <div class="small muted">${who ? html`<span class="chip">${who}</span> ` : ''}${t('기준 {total}개 중 통과 {pass} · 불합격 {fail} · 확인 못 함 {unknown}', { total: r.results.length, pass: t2.pass, fail: t2.fail, unknown: t2.unknown })}</div>
    ${r.results.map((x) => html`<${CritRow} c=${{ status: x.verdict, text: x.text ? `${x.id}. ${x.text}` : x.id, evidence: x.evidence, id: x.id }} />`)}
  </div>`;
}

// 끊긴 목표 버리기
export async function discardMission(sid, missionId) {
  if (!window.confirm(t('끊긴 목표를 버릴까? 버리면 새 요청을 보낼 수 있어.'))) return;
  try { await post(`/api/sessions/${sid}/mission/discard`, { missionId }); } catch (e) { toast(e.message, 'error'); }
}

// 일하기 전 조사·회의(결정 0017)의 대목 이름(서버 mission.js 의 PREP_KINDS 와 같다)
const PREP = ['scan', 'questions', 'research', 'meeting'];
const Q_FINAL = ['done', 'empty', 'failed', 'skipped']; // 끝난 조사 질문(이어서 할 때 다시 안 돈다)

// 끊긴 목표를 이어서 하면 어디서부터 다시 도는지 한 줄(결정 0016). 끊긴 자리(m.at)와 끊긴 실행의 단계로, 서버가 하는 대로 적는다. 자리가 적혀 있지 않은 옛 목표면 null
export function resumeFrom(s, m) {
  const at = m?.at;
  if (!at || !Array.isArray(m.keep)) return null;
  const prep = PREP.includes(at.phase);
  // 승인·오류·판정 뒤 묻기·호출 상한. 준비 대목(결정 0017)은 호출 상한만 다시 묻고, 그 밖의 대기는 그 대목을 처음부터 다시
  if (at.wait && (!prep || ['cap', 'limitcap'].includes(at.wait.reason))) return t('끊기기 전에 묻던 질문을 다시 띄워(AI 호출 없음).'); // 구독 한도 상한(결정 0026)도 그 대목 앞에서 다시 묻는다
  const run = (s?.runs || []).findLast((r) => r.mission === 'work' && r.missionId === m.id);
  const st = run?.stages?.[at.stageIndex];
  const label = st?.label || '?';
  // 준비 대목은 한 번 실행이라 새 대화로 바꿀 사람이 없다. 끝난 대목은 다시 안 돌고, 조사는 안 끝난 질문만, 회의는 1바퀴부터
  if (at.phase === 'research') return t('조사에서 끝나지 않은 질문 {n}개만 다시 해. 끝난 질문의 답은 그대로 써.', { n: (m.research?.questions || []).filter((q) => !Q_FINAL.includes(q.status)).length });
  if (at.phase === 'meeting') return t('일하기 전 회의를 1바퀴부터 다시 해.');
  if (prep) return t('"{label}" 단계부터 다시 해.', { label });
  if (at.phase === 'review') return st?.mission === 'review' ? t('"{label}" 단계부터 다시 해.', { label }) : t('검수할 다른 팀원이 없어서 판정 없이 바로 물어.'); // 기준 판정은 늘 새 대화(바꿀 것 없음)
  const head = at.back ? t('"{label}" 단계의 되돌림(걸린 기준 고치기)부터 다시 해.', { label }) : t('"{label}" 단계부터 다시 해.', { label });
  if (st?.meeting && !at.back) return `${head} ${t('회의는 1바퀴부터 다시 해. 회의 차례는 늘 새 대화라 참석자의 저장된 대화는 그대로 둬.')}`;
  const names = (at.working || []).map((id) => nameById(id));
  const parts = [head];
  if (at.finished?.length) parts.push(t('이미 끝낸 담당의 답은 그대로 써.'));
  if (names.length) parts.push(t('끊긴 담당({names})만 새 대화로 시작해.', { names: names.join(', ') }));
  return parts.join(' ');
}

// 이어서가 거절된 이유와 누르는 중 표시는 끊긴 목표 알림 세 군데(카드·진행 기록·입력창 위)가 같이 쓴다(목표 id 마다)
const resumeUi = () => (state.ui.resume ||= {});

// 끊긴 목표 알림: 이어서(주 단추) / 버리기, 어디서부터 다시 도는지 한 줄. 이어서가 거절되면(409·400) 그 이유를 보여 준다.
// compact: 입력창 위처럼 좁은 자리(한 줄로)
export function CutBox({ s, m, compact = false }) {
  const ui = resumeUi()[m.id] || {};
  const busy = !!ui.busy;
  const why = ui.why || '';
  const from = resumeFrom(s, m);
  const set = (v) => { resumeUi()[m.id] = { ...(resumeUi()[m.id] || {}), ...v }; changed(); };
  const resume = async () => {
    if (busy) return;
    set({ busy: true, why: '' });
    try { await post(`/api/sessions/${s.id}/mission/resume`, { missionId: m.id }); set({ busy: false }); } catch (e) { set({ busy: false, why: e.message }); toast(e.message, 'error'); }
  };
  // 한도 대기에서 끊겼으면 초기화 예정 시각(결정 0019. 자동 이어서 타이머는 메모리라 앱을 끄면 사라진다)
  const q = m.at?.wait?.reason === 'quota' ? m.at.wait : null;
  const quota = q ? (q.until > Date.now() ? t('한도 초기화 예정 {time}.', { time: when(q.until) }) : q.until ? t('한도 초기화 예정 시각({time})이 지났어.', { time: when(q.until) }) : t('사용량 한도에 걸려 기다리던 중이었어(초기화 시각은 몰라).')) : '';
  return html`<div class=${compact ? 'warnbox row' : 'warnbox'} role="note" style=${compact ? 'max-width:860px;margin:0 auto 8px;flex-wrap:wrap' : ''}>
    <span>${compact ? '⚠ ' : ''}${t('앱이 꺼져서 목표가 끊겼어. 저절로 다시 시작하지 않아.')} ${from ? html`<span class="small">${from}</span>` : t('이 목표는 끊긴 자리가 적혀 있지 않아서 이어 갈 수 없어. 버리고 요청을 다시 보내 줘.')}${quota ? html` <span class="small">${quota}</span>` : ''}</span>
    ${compact && html`<span class="grow"></span>`}
    <div class="hire-acts">
      ${from && html`<button class="btn primary sm" disabled=${busy} onClick=${resume}>${t('이어서')}</button>`}
      <button class="btn sm danger" disabled=${busy} onClick=${() => discardMission(s.id, m.id)}>${t('버리기')}</button>
    </div>
    ${why && html`<div class="small" role="alert" style="flex-basis:100%">${t('이어 가지 못했어: {why}', { why })}</div>`}
  </div>`;
}

// 카드의 목록 한 칸(목표·기준·범위 밖·사용자가 정할 것)
function Section({ title, items, ordered = false, empty }) {
  return html`<div class="goal-sec">
    <div class="small muted"><b>${title}</b></div>
    ${items.length ? (ordered ? html`<ol>${items.map((x) => html`<li>${x}</li>`)}</ol>` : html`<ul>${items.map((x) => html`<li>${x}</li>`)}</ul>`)
      : html`<div class="small muted">${empty}</div>`}
  </div>`;
}

function CardBody({ v }) {
  const checks = checksOf(v);
  // 기준마다 확인 방법이 있으면 그 기준 아래 작게(결정 0014 개정)
  const crit = v.criteria.map((c, i) => (checks[i] ? html`${c}<div class="small muted">${t('확인 방법')}: ${checks[i]}</div>` : c));
  return html`
    <div class="goal-sec"><div class="small muted"><b>${t('목표')}</b></div><div>${v.goal || html`<span class="muted">${t('(비어 있음)')}</span>`}</div></div>
    <${Section} title=${t('합격 기준')} items=${crit} ordered=${true} empty=${t('기준이 없어. "고쳐서 시작"으로 기준을 적어 줘.')} />
    <${Section} title=${t('범위 밖')} items=${v.outOfScope} empty=${t('없음')} />
    <${Section} title=${t('사용자가 정할 것')} items=${v.userDecides} empty=${t('없음')} />
    ${v.keep?.length > 0 && html`<${Section} title=${t('바뀌면 안 되는 것')} items=${v.keep} empty=${t('없음')} />`}`;
}

// 교차 검수를 못 하는 까닭(결정 0032)
const crossWhy = (why) => ({
  none: t('검수자가 없어서 교차 검수는 못 해.'),
  few: t('진행자와 첫째 검수자 말고 검수할 팀원이 없어서 교차 검수는 못 해.'),
  signin: t('둘째로 검수할 팀원의 AI가 로그인돼 있지 않아서 교차 검수는 못 해.'),
}[why] || t('지금은 교차 검수를 못 해.'));

// ── 일 카드(결정 0018) ──
// 일하는 방식을 못 쓰는 이유
const workWhy = (why) => ({
  approve: t('팀 단계에 승인 관문이 있어서 일 카드로는 못 해(관문을 말없이 없애지 않아).'),
  meeting: t('팀 단계에 회의가 있어서 일 카드로는 못 해(회의를 말없이 없애지 않아).'),
  few: t('검수 역할이 아닌 팀원이 한 명뿐이라 일 카드로 나눌 수 없어.'),
  assistant: t('팀에 폰 비서가 있어서 일 카드로는 못 해(비서의 차례를 말없이 빼지 않게 단계표대로 해).'),
}[why] || '');
// 카드 상태 칩: [글, 칩 모양]. 기다리는 카드는 하는 중으로 세지 않는다
export const cardChip = (status) => ({ waiting: [t('기다림'), ''], running: [t('하는 중'), ' accent'], done: [t('끝'), ' ok'], blocked: [t('막힘'), ' err'], skipped: [t('건너뜀'), ' warn'], hole: [t('구멍'), ' warn'] }[status] || [status, '']);
const KIND = () => ({ research: t('조사'), write: t('글'), build: t('만들기'), check: t('확인') });
// 일 카드 난이도 이름표(결정 0052): 진행자가 쉬움이라 했는데 코드가 보통으로 적용했으면 "쉬움 → 보통"과 까닭 툴팁. 난이도 칸이 없는 옛 계획 카드는 이름표 없음
const LEVEL = () => ({ easy: t('쉬움'), normal: t('보통'), hard: t('어려움') });
const LEVEL_WHY = () => ({ files: t('파일이 0개거나 3개 이상'), done: t('완료 기준이 없어'), needs: t('앞 카드가 둘 이상'), kind: t('확인 카드라'), sensitive: t('민감한 곳이라'), big: t('큰 파일이라') });
function LevelChip({ c }) {
  if (!c?.level) return null;
  const lv = levelOf(c);
  const L = LEVEL();
  const tip = lv.why ? t('쉬운 카드로 보지 않은 까닭: {why}', { why: LEVEL_WHY()[lv.why] || lv.why }) : t('난이도: {level}', { level: L[lv.level] });
  return html` <span class="chip" title=${tip}>${lv.asked !== lv.level ? `${L[lv.asked]} → ${L[lv.level]}` : L[lv.level]}</span>`;
}
// 윗등급에게 넘긴 카드(결정 0027): "↑ 앞 담당 → 새 담당"(여러 번 넘겼으면 차례대로)
const raisedChain = (c) => (c?.raised?.length ? `↑ ${[c.raised[0].from, ...c.raised.map((r) => r.to)].map((id) => agentById(id)?.name || id).join(' → ')}` : '');
// 진행자에게 질문 중인 카드(결정 0031). 질문 글은 카드 담당이 쓴 것이라 툴팁에 글로만. 물은 횟수는 끝난 뒤에도 작게
const LeadChip = ({ c }) => (c?.lead ? html` <span class="chip warn" title=${c.lead.question || ''}>🧭 ${t('진행자에게 질문 중')}</span>` : c?.leadAsks ? html` <span class="chip">${t('진행자 질문 {n}번', { n: c.leadAsks })}</span>` : '');
const RaisedChip = ({ c }) => (c?.raised?.length ? html` <span class="chip accent" title=${`${t('윗등급에게 넘긴 카드')}: ${raisedChain(c)}`}>${raisedChain(c)}</span>` : '');
// 기다리는 카드가 무엇을 기다리는지(앞 카드가 다 끝났으면 차례를 기다림)
const waitWords = (c, cards) => {
  const left = (c.needs || []).filter((n) => !['done', 'hole', 'skipped', 'blocked'].includes(cards.find((x) => x.id === n)?.status));
  return left.length ? t('{ids}을(를) 기다림', { ids: left.join(', ') }) : t('차례를 기다림');
};

// 계획 뒤 남은 호출 어림 한 줄(결정 0025): 카드 단계·기준 판정·남은 자동 되돌림, 진행자 정리(sum, 결정 0025 개정. 0 이거나 이 값이 없는 옛 계획 카드는 정리를 빼고 센 옛 문구). 대략치
// 카드 수 n 은 어림이 센 앱 카드 수(e.cards, 바깥 카드는 앱 호출이 아니라 빼고 센다. 담당을 바꾼 뒤 다시 센 어림은 아직 시작하지 않은 카드만). 그 값이 없는 옛 계획 카드는 카드 전체 수
const planEstimateWords = (e, all) => planEstimateLine(e, typeof e.cards === 'number' ? e.cards : all);
const planEstimateNote = (e) => [e.outside > 0 ? t('바깥 카드 {n}장은 앱 호출이 아니라 어림에 세지 않았어.', { n: e.outside }) : '', e.left ? t('담당을 바꾼 뒤라 아직 시작하지 않은 카드만 다시 셌어.') : ''].filter(Boolean).join(' ');
const planEstimateLine = (e, n) => (e.sum
  ? (e.returns
    ? t('남은 호출 어림 {min}~{max}번(카드 {n}장 · 기준 판정 · 자동 되돌림 최대 {r}번 · 진행자 정리) · 지금까지 {used}번 · 상한 {cap}번', { min: e.min, max: e.max, n, r: e.returns, used: e.used, cap: e.cap })
    : t('남은 호출 어림 {min}~{max}번(카드 {n}장 · 진행자 정리) · 지금까지 {used}번 · 상한 {cap}번', { min: e.min, max: e.max, n, used: e.used, cap: e.cap }))
  : e.returns
    ? t('남은 호출 어림 {min}~{max}번(카드 {n}장 · 기준 판정 · 자동 되돌림 최대 {r}번) · 지금까지 {used}번 · 상한 {cap}번', { min: e.min, max: e.max, n, r: e.returns, used: e.used, cap: e.cap })
    : t('남은 호출 어림 {min}~{max}번(카드 {n}장) · 지금까지 {used}번 · 상한 {cap}번', { min: e.min, max: e.max, n, used: e.used, cap: e.cap }));

// ── 방의 바깥 에이전트에게 맡긴 카드(결정 0038) ──
const QUIET_MIN = 10; // 방 화면과 같다: 받기 전·받음 과제가 이만큼 조용하면 "소식 없음 N분"(자동 실패 처리는 하지 않는다)
// 방 과제 상태(카드의 c.outside.state). 'blocked' 는 바깥 에이전트가 질문한 상태(목표 카드의 막힘과 다르다)
const OUT_STATE = () => ({ new: t('맡기기 전'), waiting: t('받기 전'), accepted: t('받음'), blocked: t('막힘(질문)'), done: t('끝남 보고'), failed: t('실패 보고'), cancelled: t('취소됨'), cut: t('참가자 끊김') });
function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, []);
  return now;
}
// 바깥 카드 표시: 바깥 칩·참가자·과제 번호·과제 상태·소식 없음 N분·보고(확인 안 됨, 펼치면 보고 글).
// 보고를 기다리는 동안(카드가 하는 중이고 과제가 열림)은 건너뛰기 단추와 방에서 취소하는 길을 같이 보인다(소식이 없을 때 빠져나갈 길)
function OutsideInfo({ s, c }) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const o = c?.outside;
  if (!o) return null;
  const st = o.ask ? 'blocked' : o.state;
  const quiet = ['waiting', 'accepted'].includes(st) && o.quietFrom ? Math.floor((now - o.quietFrom) / 60000) : 0;
  const waiting = c.status === 'running' && !!o.taskId && ['waiting', 'accepted', 'blocked'].includes(o.state) && ['active', 'waiting'].includes(s?.mission?.status);
  const skip = async () => {
    setBusy(true);
    try { const r = await post(`/api/sessions/${s.id}/control`, { action: 'skip', agentId: c.ownerId }); if (r && r.ok === false && r.reason) toast(r.reason, 'error'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  return html`<div class="small outside-info">
    <span class="chip accent">${t('바깥')}</span> ${o.name}${o.no ? ` · ${t('과제 #{no} · 시도 {attempt}', { no: o.no, attempt: o.attempt })}` : ''} <span class=${`chip${['blocked', 'failed', 'cut', 'cancelled'].includes(st) ? ' warn' : ''}`}>${OUT_STATE()[st] || st}</span>
    ${quiet >= QUIET_MIN && html` <span class="chip warn" title=${t('조용하다고 실패로 치지 않아. 상태는 보고로만 바뀌어.')}>${t('소식 없음 {n}분', { n: quiet })}</span>`}
    ${st === 'blocked' && html`<div class="small muted">${t('바깥 에이전트가 물었어. 답은 방 화면에서 해.')}</div>`}
    ${waiting && html`<div class="row small" style="gap:6px;align-items:center;flex-wrap:wrap">
      <button type="button" class="btn ghost sm" disabled=${busy} onClick=${skip}>${t('이 카드 건너뛰기')}</button>
      <span class="muted">${t('건너뛰면 기다림을 끝내고 방의 과제를 취소해. 방 화면에서 과제를 취소하면 이 카드는 막힘으로 물어.')}</span></div>`}
    ${o.report && html`<details class="small"><summary>${o.report.ok ? t('보고(확인 안 됨)') : t('실패 보고(확인 안 됨)')}<${HiddenChip} text=${o.report.text} /></summary>
      <${ReportText} text=${o.report.text} /></details>`}
  </div>`;
}
// 바깥 보고 글(확인 안 됨): 보이지 않는 글자(폭 없는 글자·방향 제어·태그 글자·소프트 하이픈)는 ⟨U+XXXX⟩로 드러내 보이고,
// 몇 개인지는 접힌 줄에서도 보인다. 서버가 모델 프롬프트에 넣을 때(outsideLine)와 같은 함수(public/js/hidden-chars.js)
function HiddenChip({ text }) {
  const n = showHidden(text).n;
  return n > 0 ? html` <span class="chip warn" title=${t('보이지 않는 글자는 ⟨U+…⟩로 드러내 보였어. 화면에서 안 보이는 지시가 숨어 있을 수 있어.')}>${t('보이지 않는 글자 {n}개', { n })}</span>` : null;
}
function ReportText({ text }) {
  const h = showHidden(text);
  return html`<div class="small" style="white-space:pre-wrap;overflow-wrap:anywhere">${h.text || t('(빈 보고)')}</div><div class="small muted">${t('바깥 에이전트가 씀 · 앱이 확인하지 않음')}</div>`;
}
// 이번 물결의 바깥 보고 목록: 이어가기 창, 그리고 그 보고를 같이 보이는 다른 질문 창(오류·막힘·상한. 서버의 hold.outsideCards)
export function OutsideReports({ cards }) {
  return html`<ul class="small">${(cards || []).map((c) => html`<li><b>${c.id}</b> · ${c.title} · ${c.name}: ${c.ok ? t('끝남 보고') : t('실패 보고')} <span class="muted">· ${t('확인 안 됨')}</span><${HiddenChip} text=${c.text} />
    ${typeof c.text === 'string' && html`<details class="small"><summary>${t('보고 글 펼치기')}</summary><${ReportText} text=${c.text} /></details>`}</li>`)}</ul>`;
}
export function OutsideShown({ cards }) {
  if (!cards?.length) return null;
  return html`<div class="notice small" role="note" aria-label=${t('이번 바깥 보고')}><b>📨 ${t('이번 바깥 보고')}</b> <span class="muted">${t('확인 안 된 참고 자료야. 이 창에서 답하면 이 보고를 본 걸로 쳐서 "바깥 보고가 왔어"를 다시 묻지 않아.')}</span>
    <${OutsideReports} cards=${cards} /></div>`;
}
// 바깥 보고가 오면 자동으로 이어가기(기본 꺼짐): 지금 상태가 늘 보이고, 목표가 도는 동안·끊긴 동안 끄고 켤 수 있다. 사용자가 누른 것만 바꾼다
function OutsideAuto({ s }) {
  const m = s.mission;
  const [busy, setBusy] = useState(false);
  const on = m.outsideAuto === true;
  const can = m.work === 'cards' && ['active', 'waiting', 'cut'].includes(m.status);
  const set = async (v) => {
    setBusy(true);
    try { await post(`/api/sessions/${s.id}/mission/outside-auto`, { missionId: m.id, on: v }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const did = `oauto-${m.id}`;
  return html`<div class="small outside-auto">
    <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><${Toggle} checked=${on} disabled=${busy || !can} title=${t('바깥 보고가 오면 자동으로 이어가기')} describedBy=${did} onChange=${set} />
      <span>${t('바깥 보고가 오면 자동으로 이어가기')}: <b>${on ? t('켜짐') : t('꺼짐')}</b></span></div>
    <div id=${did} class="muted">${t('끄면 바깥 보고가 와도 "이어가기"를 누를 때까지 앱 에이전트를 부르지 않아. 켜도 보고는 확인 안 된 자료이고 호출 상한·한도는 그대로야.')}</div>
  </div>`;
}
// 바깥 보고는 읽기 전용 검수자만 읽기(기본 꺼짐, 결정 0039): OutsideAuto 와 같은 모양·규칙(지금 상태가 늘 보이고, 사용자가 누른 것만 바꾼다)
function OutsideGuard({ s }) {
  const m = s.mission;
  const [busy, setBusy] = useState(false);
  const on = m.outsideGuard === true;
  const can = m.work === 'cards' && ['active', 'waiting', 'cut'].includes(m.status);
  const set = async (v) => {
    setBusy(true);
    try { await post(`/api/sessions/${s.id}/mission/outside-guard`, { missionId: m.id, on: v }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const did = `oguard-${m.id}`;
  return html`<div class="small outside-auto">
    <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><${Toggle} checked=${on} disabled=${busy || !can} title=${t('바깥 보고는 읽기 전용 검수자만 읽기')} describedBy=${did} onChange=${set} />
      <span>${t('바깥 보고는 읽기 전용 검수자만 읽기')}: <b>${on ? t('켜짐') : t('꺼짐')}</b></span></div>
    <div id=${did} class="muted">${t('켜면 뒤 카드는 보고 글 없이 원래 권한으로 돌고, 검수자는 보고 글을 읽되 그 실행만 읽기 전용이라 명령·테스트를 못 돌리고, 앱에서 붙인 커넥터도 안 붙고(CLI 에 직접 등록한 것은 그대로), 웹 가져오기도 막아(Claude·ACP). 그 검수 답은 다른 에이전트에게 넘기는 대화에 싣지 않아. 앱이 읽기 전용을 걸지 못하는 AI(Hermes·API·내 PC 모델, 읽기 전용 모드가 없는 ACP)는 글 지시로만 묶여. 이 설정은 이 목표 안에서만 적용되고, 바꾸면 다음에 시작하는 실행부터 적용돼.')}</div>
  </div>`;
}
// 일 카드를 맡을 수 있는 팀원(서버의 cardRoster 와 같은 규칙: 팀 단계 순서, 검수 역할·검수자는 뺀다)
const cardPeople = (s) => [...new Set((state.teams.find((x) => x.id === s.teamId)?.stages || []).flatMap((st) => st.agentIds || []).map(String))]
  .map((id) => agentById(id)).filter((a) => a && String(a.id) !== String(s.mission?.reviewerId ?? '') && roleKind(a.role) !== 'review');
// 담당 바꾸기(계획 카드·계획 보고 시작 창): 다른 팀원(결정 0047)이나 방의 바깥 참가자(결정 0038)를 고른다. 되는 때와 되는 사람은 서버가 다시 본다
// localLead: 계획을 쓴 진행자 답이 내 PC 모델이었다(그 카드 글이 방으로 나간다고 경고한다). 자동 이어가기와 읽기 전용 검수자만 읽기(결정 0039)는 사용자가 그 스위치를 만졌을 때만 보낸다(touched·guardTouched)
// at: 같은 카드의 양식이 화면 두 곳에 있을 때 id 가 겹치지 않게 붙이는 자리 이름
function OwnerPicker({ s, c, localLead = false, at = 'plan' }) {
  const m = s.mission;
  const [open, setOpen] = useState(false);
  const [rooms, setRooms] = useState(null);
  const [roomId, setRoomId] = useState(m.room?.id || '');
  const [members, setMembers] = useState(null);
  const [who, setWho] = useState(''); // 고른 팀원 id 또는 'room'(방의 바깥 참가자)
  const [pick, setPick] = useState(''); // 방의 참가자 id
  const [auto, setAuto] = useState(m.outsideAuto === true);
  const [touched, setTouched] = useState(false);
  const [guard, setGuard] = useState(m.outsideGuard === true);
  const [guardTouched, setGuardTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  // 사용자가 양식에서 만지지 않은 스위치는 목표의 지금 값을 따라간다(열어 둔 사이에 계획 카드의 스위치로 바뀌어도)
  const autoNow = touched ? auto : m.outsideAuto === true;
  const guardNow = guardTouched ? guard : m.outsideGuard === true;
  const people = cardPeople(s).filter((a) => String(a.id) !== String(c.ownerId));
  const whoNow = who || (c.outside || !people[0] ? 'room' : String(people[0].id)); // 바깥 카드면 지금 참가자부터
  const toRoom = whoNow === 'room';
  useEffect(() => {
    if (!open) return;
    setWho('');
    setTouched(false);
    setGuardTouched(false);
  }, [open]);
  useEffect(() => {
    if (!open || !toRoom) return;
    get('/api/rooms').then((list) => { setRooms(list); setRoomId((r) => (list.some((x) => x.id === r) ? r : m.room?.id && list.some((x) => x.id === m.room.id) ? m.room.id : list[0]?.id || '')); })
      .catch((e) => { toast(e.message, 'error'); setRooms([]); });
  }, [open, toRoom]);
  useEffect(() => {
    if (!open || !toRoom || !roomId) { setMembers(null); return; }
    get(`/api/rooms/${roomId}`).then((r) => {
      const live = (r.members || []).filter((x) => !x.cut);
      setMembers(live);
      setPick((p) => (live.some((x) => x.id === p) ? p : live.find((x) => x.id === c.outside?.memberId)?.id || live[0]?.id || ''));
    }).catch(() => setMembers([]));
  }, [open, toRoom, roomId]);
  const ready = toRoom ? !!pick && !!rooms?.length : true;
  const send = async (e) => {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    try {
      const r = await post(`/api/sessions/${s.id}/mission/card-owner`, { missionId: m.id, cardId: c.id, to: toRoom ? { roomId, memberId: pick } : whoNow === c.outside?.from ? null : whoNow, ...(toRoom && touched ? { auto } : {}), ...(toRoom && guardTouched ? { guard } : {}) });
      toast(t('담당을 바꿨어.'));
      for (const x of r.notes || []) toast(x, 'warn');
      setOpen(false);
    } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  const fid = `owner-${at}-${m.id}-${c.id}`;
  if (!open) return html`<button type="button" class="btn ghost sm" aria-expanded="false" aria-controls=${fid} onClick=${() => setOpen(true)}>${t('담당 바꾸기')}</button>`;
  return html`<form id=${fid} class="owner-pick small" onSubmit=${send} aria-label=${t('담당 바꾸기')}>
    <label class="col">${t('맡을 사람')}<select value=${whoNow} disabled=${busy} onChange=${(e) => setWho(e.target.value)}>
      ${people.map((a) => html`<option value=${a.id}>${String(a.id) === c.outside?.from ? t('원래 담당: {name}', { name: a.name }) : `${a.name}${a.role ? ` (${a.role})` : ''}`}</option>`)}
      <option value="room">${t('방의 바깥 참가자…')}</option>
    </select></label>
    ${toRoom && (rooms === null ? html`<div class="muted">${t('방 목록을 불러오는 중…')}</div>`
      : !rooms.length ? html`<div class="notice" role="note">${t('방이 없어. 왼쪽의 방 메뉴에서 방을 만들고 참가자를 추가해 줘.')}</div>`
        : html`<label class="col">${t('방')}<select value=${roomId} disabled=${busy} onChange=${(e) => setRoomId(e.target.value)}>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></label>
          <label class="col">${t('참가자')}<select value=${pick} disabled=${busy || members === null} onChange=${(e) => setPick(e.target.value)}>
            ${(members || []).map((x) => html`<option value=${x.id}>${t('바깥: {name}', { name: x.name })}</option>`)}
          </select></label>
          ${members !== null && !members.length && html`<div class="notice" role="note">${t('이 방에 끊기지 않은 참가자가 없어. 방 화면에서 참가자를 추가해 줘.')}</div>`}
          <div class="muted">${t('목표·기준·카드 조건과 앞 카드 요약이 방으로 나가. 방의 바깥 에이전트가 읽어.')}</div>
          ${localLead && html`<div class="warnbox" role="note">${t('진행자가 내 PC 모델이라 진행자가 쓴 카드 글(제목·조건)이 방으로 나가. 내 PC 모델이 맡은 앞 카드의 끝 요약은 싣지 않아.')}</div>`}
          <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><${Toggle} checked=${autoNow} disabled=${busy} title=${t('바깥 보고가 오면 자동으로 이어가기')} onChange=${(v) => { setAuto(v); setTouched(true); }} /><span>${t('바깥 보고가 오면 자동으로 이어가기')}: <b>${autoNow ? t('켜짐') : t('꺼짐')}</b></span></div>
          <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><${Toggle} checked=${guardNow} disabled=${busy} title=${t('바깥 보고는 읽기 전용 검수자만 읽기')} describedBy=${`${fid}-guard`} onChange=${(v) => { setGuard(v); setGuardTouched(true); }} /><span>${t('바깥 보고는 읽기 전용 검수자만 읽기')}: <b>${guardNow ? t('켜짐') : t('꺼짐')}</b></span></div>
          <div id=${`${fid}-guard`} class="muted">${t('켜면 보고 글은 읽기 전용 검수자만 읽고 뒤 카드에는 한 줄만 가. 이 목표 안에서만 적용돼.')}</div>`)}
    ${!m.planReview && html`<div class="muted">${t('1단계 카드는 계획 뒤 바로 시작해. 1단계 카드를 바꾸려면 시작 전에 일시정지로 잡아 줘.')}</div>`}
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <button type="submit" class="btn sm" disabled=${busy || !ready}>${t('바꾸기')}</button>
      <button type="button" class="btn ghost sm" disabled=${busy} onClick=${() => setOpen(false)}>${t('취소')}</button>
    </div>
  </form>`;
}
// 계획 카드에서 담당을 바꿀 수 있어 보이는 카드: 도는 일 카드 목표의 기다리는 카드(미리 시작·되풀이 상한·윗등급 넘김·이미 과제를 보낸 카드는 아님). 물결 때는 서버가 본다
const ownerEditable = (s, c) => !!c && s?.mission?.work === 'cards' && ['active', 'waiting'].includes(s.mission.status) && c.status === 'waiting' && !c.ahead && !c.limited && !c.raised?.length && !c.outside?.taskId;

// 카드 배정이 지금 담당의 역할 틀·저장된 권한과 어긋나면 한 줄 경고(결정 0043). 막지 않는다(진행자가 정한 배정을 사용자가 보고 고른다).
// 지금 목표의 기다림·도는 중·막힘 카드만, 윗등급에게 넘긴 카드는 넘겨받은 담당으로, 바깥 참가자가 맡은 카드는 보지 않는다(cardWarn)
function FitWarn({ c, now }) {
  const w = cardWarn(c, now, agentById);
  if (!w) return null;
  const { why, agent: a } = w;
  const kind = KIND()[now.kind || c.kind] || c.kind;
  const text = why === 'role'
    ? t('역할 틀과 어긋나: {name}({preset} 틀)은 보통 "{kind}" 카드를 맡지 않아. 막지는 않아.', { name: a.name, preset: presetName(t, rolePreset(a.role)?.kind), kind })
    : t('권한과 어긋나: {name}의 권한({perm})으로는 파일을 못 바꿔. "{kind}" 카드는 파일을 고쳐야 할 수 있어. 막지는 않아.', { name: a.name, perm: PERM_LABEL[a.permission]?.[0] || a.permission, kind });
  return html`<div class="warnbox small" role="note">⚠ ${text}</div>`;
}

// 계획을 쓴 진행자 답이 내 PC 모델이었나(계획 카드 메시지의 답으로, 못 찾으면 진행자 에이전트의 AI 로). 담당 바꾸기 양식이 경고한다(결정 0038)
const leadLocal = (s, plan) => {
  const draft = plan?.draftMsgId ? (s?.messages || []).find((x) => x.id === plan.draftMsgId) : null;
  return draft ? draft.provider === 'local' || (draft.aiChain || []).includes('local') : agentById(plan?.leadId)?.provider === 'local';
};

// 역할 배분 표(결정 0047): 지금 목표의 카드마다 담당·층과 AI·맡긴 까닭·맡은 파일을 한 줄로. 앱이 아는 값만 적고 없는 값은 빈 칸으로 둔다.
// edit: 시작 안 한 카드의 담당을 여기서 바꿀 수 있게(계획 보고 시작 창)
function RolesTable({ s, edit = false }) {
  const m = s.mission;
  const localLead = leadLocal(s, (s.messages || []).find((x) => x.id === m.planMsgId));
  return html`<div class="roles-wrap" role="group" aria-label=${t('역할 배분')}><table class="roles-table small">
    <thead><tr>${[t('일 카드'), t('담당'), t('층 · AI'), t('맡긴 까닭'), t('맡을 파일')].map((x) => html`<th scope="col">${x}</th>`)}</tr></thead>
    <tbody>${(m.cards || []).map((c) => {
      const a = c.outside ? null : agentById(c.ownerId);
      const l = a && agentLayer(a, state.settings.layers);
      return html`<tr>
        <td><b>${c.id}</b> · ${c.title}</td>
        <td>${c.outside ? t('바깥: {name}', { name: c.outside.name }) : a?.name || ''}
          ${edit && html`<${FitWarn} c=${c} now=${c} />`}${edit && ownerEditable(s, c) && html`<div><${OwnerPicker} s=${s} c=${c} localLead=${localLead} at="roles" /></div>`}</td>
        <td>${l ? html`<div>${l.layer.name}${l.guess ? html` <span class="muted">(${t('추정')})</span>` : ''}</div>` : ''}${a ? (a.routing === 'auto' ? t('자동 라우팅') : html`<${ProviderChip} id=${a.provider} /> <span class="muted">${a.model || ''}</span>`) : ''}</td>
        <td>${c.planOwner ? t('사용자가 바꿈') : c.outside || c.raised?.length ? '' : c.why || ''}</td>
        <td>${(c.files || []).join(', ')}</td>
      </tr>`;
    })}</tbody>
  </table></div>`;
}

// 계획 카드: 진행자가 쓴 일 카드 목록(코드가 다듬고 번호·단계를 붙임). 사용자 확인 없이 이어 간다. 지금 목표의 카드면 상태 칩도
export function PlanCard({ m }) {
  const s = state.sessionData[state.route.id];
  const live = s?.mission?.id === m.missionId ? s.mission.cards || [] : [];
  const localLead = leadLocal(s, m);
  return html`<div class="msg proposal"><div class="hire goal-card" role="group" aria-label=${t('일 계획')}>
    <div class="hire-head"><b>📋 ${t('일 계획')}</b><span class="chip">${t('카드 {n}장', { n: m.cards.length })}</span>
      <span class="small muted">${t('에이전트가 씀 · 사용자 확인 안 함')}</span></div>
    ${live.some((c) => c.outside) && html`<${OutsideAuto} s=${s} />`}
    ${(live.some((c) => c.outside) || (s?.mission?.id === m.missionId && s.mission.outsideGuard === true)) && html`<${OutsideGuard} s=${s} />`}
    ${m.fallback && html`<div class="warnbox" role="note">${t('진행자 답에서 계획 블록을 읽지 못해서 카드 하나로 일해.')}</div>`}
    ${(m.reassigned || []).map((x) => html`<div class="notice" role="note">${t('{id}의 담당 "{from}"이(가) 팀 명단에 없어서 {to}에게 맡겼어.', { id: x.id, from: x.from || '?', to: x.to })}</div>`)}
    <div class="small">${m.wavesText}</div>
    ${m.estimate && html`<div class="small">${planEstimateWords(m.estimate, m.cards.length)}</div>
      ${planEstimateNote(m.estimate) && html`<div class="small muted">${planEstimateNote(m.estimate)}</div>`}
      ${m.estimate.max > m.estimate.cap - m.estimate.used && html`<div class="small muted">${t('어림의 큰 쪽이 상한까지 남은 호출보다 많아서 첫 카드 단계 앞에서 물어봐.')}</div>`}`}
    <ol class="plan-cards">${m.cards.map((c) => {
      const now = live.find((x) => x.id === c.id);
      const [label, cls] = now ? cardChip(now.status) : ['', ''];
      const own = now && !now.raised?.length ? { id: now.ownerId, why: now.planOwner ? t('사용자가 바꿈') : now.why } : { id: c.ownerId, why: c.why }; // 사용자가 바꾼 담당(결정 0047)
      return html`<li>
        <div><b>${c.id}</b> · ${c.title} <span class="muted">— ${KIND()[c.kind] || c.kind}</span><${LevelChip} c=${c} />${now && html` <span class=${`chip${cls}`}>${label}</span>`}<${RaisedChip} c=${now} /><${LeadChip} c=${now} /></div>
        <div class="small">${now?.outside ? t('담당: 바깥 {name} · 원래 담당 {from}', { name: now.outside.name, from: agentById(now.outside.from)?.name || c.owner || '?' }) : ownerLine(t, agentById(own.id)?.name || c.owner, own.why)}</div>
        <${FitWarn} c=${c} now=${now} />
        <${OutsideInfo} s=${s} c=${now} />
        ${ownerEditable(s, now) && html`<${OwnerPicker} s=${s} c=${now} localLead=${localLead} />`}
        ${c.needs?.length > 0 && html`<div class="small muted">${t('{ids}의 결과를 기다려', { ids: c.needs.join(', ') })}</div>`}
        ${c.done && html`<div class="small muted">${t('끝 기준')}: ${c.done}</div>`}
        <div class="small muted">${t('맡을 파일')}: ${c.files?.length ? c.files.join(', ') : t('(적지 않음)')}${c.solo ? ` · ${t('파일을 안 적어서 혼자 돌아')}` : ''}</div>
        ${c.not && html`<div class="small muted">${t('건드리면 안 되는 것')}: ${c.not}</div>`}
      </li>`;
    })}</ol>
  </div></div>`;
}

// ── 완주 보고(결정 0025) ──
// 목표가 끝나면 코드가 모은 사실로 만든 카드(AI 호출 없음). 처음엔 한 줄 요약으로 접혀 있고, 펼치면 호출·기준·사용자가 누른 것·확인 못 한 것·실패 종류·바뀐 파일·회의 결론.
// 에이전트가 쓴 글(기준 근거·회의 결론)은 "에이전트가 씀" 표시와 함께. 기억에는 사용자가 "기억에 넣기"를 눌러야 들어가고, 빼면 검색에서 빠진다
// 실행 기록 내보내기(결정 0030): 이 세션의 지금 목표 하나를 JSON 파일 하나로 받는다(서버가 비밀·경로를 가린 값. 기존 /api 인증 그대로).
// "본문 포함"을 켜야 답·요청 글이 들어간다(프롬프트 전문은 앱이 저장하지 않아서 못 넣는다). 새 목표가 덮어쓴 지난 목표는 기록이 없어서 단추를 보이지 않는다
export function ExportRun({ s, missionId }) {
  const [body, setBody] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!s?.mission || s.mission.id !== missionId) return null;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await get(`/api/sessions/${s.id}/mission/${missionId}/export${body ? '?body=1' : ''}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `goal-run-${missionId}${body ? '-body' : ''}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(t('실행 기록을 파일로 내보냈어(API 키·알림 주소·토큰은 가렸어)'), 'ok');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  return html`<span class="row small" style="gap:8px;flex-wrap:wrap">
    <label class="row small" style="gap:4px" title=${t('켜면 답·요청 글도 넣어(비밀·경로는 똑같이 가려). 프롬프트 전문은 앱이 저장하지 않아서 못 넣어.')}><input type="checkbox" aria-label=${t('본문 포함')} checked=${body} disabled=${busy} onChange=${(e) => setBody(e.target.checked)} /> ${t('본문 포함')}</label>
    <button type="button" class="btn sm" disabled=${busy} onClick=${save} title=${t('목표·기준·카드·진행 기록·호출마다의 기록·완주 보고의 사실을 JSON 파일 하나로 받아.')}>${t('실행 기록 내보내기')}</button>
  </span>`;
}

export function ReportCard({ m }) {
  const sid = state.route.id;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const bodyId = `report-${m.id}`;
  const crit = m.criteria || [];
  const pass = crit.filter((c) => c.status === 'pass').length;
  const used = m.calls?.used ?? 0;
  const calls = callWords(t, used, m.estimate); // 옛 어림에 진행자 정리 몫이 없으면 그렇다고(결정 0025 개정)
  const rows = answerRows(t, m.answers);
  const left = unverifiedLines(t, m);
  const fails = failWords(t, m.fails);
  const memOn = state.settings.memory === true;
  const inMem = !!m.memory?.added && m.memory.on !== false;
  const remember = async (on) => {
    if (busy) return;
    setBusy(true);
    try { const r = await post(`/api/sessions/${sid}/report/${m.id}/memory`, { on }); if (r?.notice) toast(r.notice, 'error'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const files = m.filesState === 'pending' ? html`<div class="small muted">${t('git 에 물어보는 중…')}</div>`
    : m.filesState !== 'done' || !m.files?.list?.length ? html`<div class="small muted">${t('git 저장소가 아니거나 커밋 안 된 변경이 없어.')}</div>`
      : html`<ul class="small report-files">${m.files.list.map((f) => html`<li>${f}</li>`)}</ul>${m.files.more ? html`<div class="small muted">${t('…(그 밖에 {n}개)', { n: m.files.more })}</div>` : ''}
        <div class="small muted">${t('끝났을 때 커밋 안 된 변경이야(이 목표 전부터 있던 변경도 섞일 수 있어).')}</div>`;
  return html`<div class="msg proposal"><div class="hire goal-card report-card" role="group" aria-label=${t('완주 보고')}>
    <div class="hire-head"><b>📊 ${t('완주 보고')}</b><span class=${`chip${m.end === 'stopped' ? ' warn' : ' ok'}`}>${goalEndWord(m.end) || m.end}</span>
      <span class="small muted">${m.summary?.text ? t('코드가 모은 기록 · 맨 아래 정리만 에이전트가 씀') : t('코드가 모은 기록 · AI 호출 없음')}</span></div>
    <div class="small">${t('확인부터 끝까지 {t}', { t: durationWords(t, (m.to || 0) - (m.from || 0)) })} · ${calls} · ${t('기준 {pass}/{total} 통과', { pass, total: crit.length })}</div>
    ${m.learned?.length > 0 && html`<div class="row small" style="gap:6px;flex-wrap:wrap"><span>📒 ${t('배운 것 초안 {n}개', { n: m.learned.reduce((k, x) => k + x.n, 0) })}</span>
      ${m.learned.map((x) => (agentById(x.id)
        ? html`<button type="button" class="chip btnish" title=${t('{name}의 역할 노트 열기', { name: x.name })} aria-label=${`${x.name} ${x.n} — ${t('{name}의 역할 노트 열기', { name: x.name })}`} onClick=${() => { state.ui.editAgent = x.id; state.ui.editAgentNotes = true; changed(); }}>${x.name} ${x.n}</button>`
        : html`<span class="chip">${x.name} ${x.n}</span>`))}</div>`}
    <div class="hire-acts">
      <button type="button" class="btn ghost sm" aria-expanded=${open ? 'true' : 'false'} aria-controls=${bodyId} onClick=${() => setOpen(!open)}>${open ? t('보고 접기') : t('보고 펼치기')}</button>
      <span class="grow"></span>
      ${!memOn ? html`<span class="small muted">${t('프로젝트 기억이 꺼져 있어서 기억에 넣을 수 없어.')}</span>`
        : inMem ? html`<span class="chip ok">${t('기억에 넣었어')}</span><button type="button" class="btn sm" disabled=${busy} onClick=${() => remember(false)}>${t('기억에서 빼기')}</button>`
          : html`<button type="button" class="btn sm" disabled=${busy} onClick=${() => remember(true)}>${m.memory?.added ? t('기억에 다시 넣기') : t('기억에 넣기')}</button>`}
    </div>
    <div class="hire-acts"><${ExportRun} s=${state.sessionData[sid]} missionId=${m.missionId} /></div>
    ${memOn && html`<div class="small muted">${inMem ? t('빼면 기억 검색에서 빠져(원문은 디스크에 남아).') : t('넣으면 이 작업 폴더의 다음 실행들이 참고 자료로 찾을 수 있어. 코드가 모은 사실과 기준별 결과만 넣고, 회의 결론·조사 노트는 넣지 않아.')}${m.local ? ` ${t('내 PC 모델만 받은 목표라 내 PC 모델 전용으로 넣어(클라우드 AI 에게는 안 줘).')}` : ''}</div>`}
    <div id=${bodyId} class="report-body" role="region" aria-label=${t('완주 보고 자세히')} hidden=${!open}>
      <div class="goal-sec"><div class="small muted"><b>${t('호출')}</b></div>
        <div class="small">${calls} · ${t('상한 {cap}번', { cap: m.calls?.cap ?? 0 })}</div>
        <div class="small">${t('종류별 답 수')}: ${rows.map(([k, name]) => `${name} ${m.answers?.[k] || 0}`).join(' · ')}${m.answerFails > 0 ? ` ${t('(오류·중지로 끝난 답 {n}개 포함)', { n: m.answerFails })}` : ''}</div>
        <div class="small muted">${t('메시지 표시로 센 답 수야(오류·중지로 끝난 답도 들어가). 다시 요청·이어받기는 한 답 안에서 호출이 더 들 수 있어.')}</div></div>
      ${m.forks?.length > 0 && html`<div class="goal-sec"><div class="small muted"><b>${t('두 갈래')}</b> · ${t('입장은 에이전트가 씀')}</div>
        <ul class="small">${forkLines(t, m.forks).map((x) => html`<li>${x}</li>`)}</ul>
        <div class="small muted">${t('고른 안은 뒤 단계에 사용자가 정한 것으로 갔고, 버린 안은 여기에만 남아.')}</div></div>`}
      ${m.raised?.length > 0 && html`<div class="goal-sec"><div class="small muted"><b>${t('윗등급에게 넘긴 카드')}</b></div>
        <div class="small">${raisedWords(t, m.raised)}</div>
        <div class="small muted">${t('카드 기록에서 코드가 모았어(넘기기는 질문 창에서 고른 것).')}</div></div>`}
      <div class="goal-sec"><div class="small muted"><b>${t('기준별 최종 판정')}</b></div>
        ${crit.length ? html`<div class="crit-table" role="list" aria-label=${t('기준별 최종 판정')}>${crit.map((c, i) => html`<${CritRow} c=${c} n=${critNo(crit, c, i)} />`)}</div>` : html`<div class="small muted">${t('없음')}</div>`}
        ${m.removed?.length > 0 && html`<div class="small muted" style="margin-top:4px"><b>${t('사용자가 뺀 기준')}</b> · ${t('판정에서 빠졌어')}</div>
          <ul class="small">${m.removed.map((c) => html`<li>${c.id} <span class="chip">${t('사용자가 뺌')}</span> ${c.text}</li>`)}</ul>`}</div>
      ${m.cards?.length > 0 && html`<div class="goal-sec"><div class="small muted"><b>${t('일 카드')}</b> · ${t('카드 {n}장', { n: m.cards.length })}</div>
        <ul class="small report-cards">${cardLines(t, m.cards).map((x) => html`<li>${x}</li>`)}</ul>
        <div class="small muted">${t('카드 기록에서 코드가 모았어(남은 것·막힌 까닭은 카드 담당이 쓴 글).')}</div></div>`}
      ${m.cross && html`<div class="goal-sec"><div class="small muted"><b>${t('교차 검수')}</b></div>
        <ul class="small">${crossWords(t, m.cross).map((x) => html`<li>${x}</li>`)}</ul>
        <div class="small muted">${t('회차 기록과 기준의 표시에서 코드가 모았어(판정 카드의 고치기·접기·보류는 사용자가 고른 것).')}</div></div>`}
      <div class="goal-sec"><div class="small muted"><b>${t('사용자가 확정한 것')}</b></div>
        ${m.user?.length ? html`<ul class="small">${m.user.map((x) => html`<li>${x.text}</li>`)}</ul>` : html`<div class="small muted">${t('없음')}</div>`}
        ${m.userMore > 0 && html`<div class="small muted">${t('그 앞의 {n}줄은 줄였어.', { n: m.userMore })}</div>`}
        <div class="small muted">${t('진행 기록에서 뽑았어. 승인·오류 대기에서 고른 것과 에이전트에게 바로 보낸 지시는 진행 기록에 없어서 빠져.')}</div></div>
      <div class="goal-sec"><div class="small muted"><b>${t('확인 못 한 것')}</b></div>
        ${left.length ? html`<ul class="small">${left.map((x) => html`<li>${x}</li>`)}</ul>` : html`<div class="small muted">${t('없음')}</div>`}</div>
      <div class="goal-sec"><div class="small muted"><b>${t('실패 종류')}</b></div>
        <div class="small">${fails || t('없음')}</div>
        ${m.routes > 0 && html`<div class="small">${t('배정이 평소와 달랐던 답: {n}개', { n: m.routes })}</div>`}
        ${m.logCut > 0 && html`<div class="small muted">${t('진행 기록의 앞 {n}줄이 잘려서 그 앞의 선택·실패는 빠졌어.', { n: m.logCut })}</div>`}
        <div class="small muted">${t('코드가 진행 기록에서 센 수야.')}</div></div>
      <div class="goal-sec"><div class="small muted"><b>${t('바뀐 파일(git)')}</b></div>${files}</div>
      ${m.meetings?.length > 0 && html`<div class="goal-sec"><div class="small muted"><b>${t('회의 결론(결정·남은 이견)')}</b> · ${t('에이전트가 씀 · 사용자 확인 안 함')}</div>
        ${m.meetings.map((x) => html`<div class="research-q">
          <div class="small"><b>${x.prep ? t('준비 회의') : x.label || t('회의')}</b></div>
          ${x.decision ? html`<div class="small">${t('결정')}: ${x.decision}</div>` : html`<div class="small muted">${t('결론 형식을 읽지 못했어(전문은 그 메시지에).')}</div>`}
          ${x.dissent?.length > 0 && html`<div class="small">${t('남은 이견')}: ${x.dissent.join(' · ')}</div>`}
          ${x.msgId && html`<button type="button" class="btn ghost sm" onClick=${() => jump(x.msgId)}>${t('그 메시지로 가기')}</button>`}
        </div>`)}</div>`}
      ${m.summary && html`<div class="goal-sec report-summary"><div class="small muted"><b>${t('진행자 정리')}</b>${m.summary.text ? html` · ${t('에이전트가 씀 · 사용자 확인 안 함')}` : ''}</div>
        ${m.summary.text ? html`<div class="small">${m.summary.text}</div>
          <div class="small muted">${t('{name}이(가) 위 사실 표와 카드 끝 칸을 읽고 쓴 한 단락이야. 사실 표와 다르면 사실 표가 맞아.', { name: agentById(m.summary.agentId)?.name || m.summary.name || '?' })}</div>
          ${m.summary.msgId && html`<button type="button" class="btn ghost sm" onClick=${() => jump(m.summary.msgId)}>${t('그 메시지로 가기')}</button>`}`
          : html`<div class="small muted">${m.summary.note || t('정리 없음')}</div>`}</div>`}
    </div>
  </div></div>`;
}

// ── 다음 일 제안(결정 0042) ──
// 끝난 목표의 완주 보고 재료로 코드가 고른 다음 목표 후보(AI 호출 없음). "이걸로 새 목표"는 목표 카드 초안만 채운다(시작은 그 카드에서 사용자가 확인해야). "닫기"도
const NEXT_KIND = () => ({ criterion: t('못 채운 기준'), card: t('막힌 카드'), keep: t('지킬 것 어김'), extra: t('검수가 본 남은 일'), left: t('카드의 남은 것') });
const LIVE = ['drafting', 'draft', 'active', 'waiting', 'cut']; // 살아 있는 목표(서버 alive 와 같다)
export function NextCard({ m }) {
  const sid = state.route.id;
  const s = state.sessionData[sid];
  const [busy, setBusy] = useState(false);
  const mission = s?.mission || null;
  const items = m.items || [];
  const send = async (body) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await post(`/api/sessions/${sid}/mission/next`, { msgId: m.id, ...body });
      if (r?.cardMsgId) setTimeout(() => jump(r.cardMsgId), 60); // 채운 목표 카드로 내려 준다
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  // 지금 고를 수 없는 까닭(서버도 같은 조건으로 409·400)
  const why = m.status !== 'open' ? ''
    : !mission || mission.id !== m.missionId ? t('이 제안을 낸 목표 뒤에 다른 목표가 있어서 새 목표로 고를 수 없어.')
      : LIVE.includes(mission.status) ? t('살아 있는 목표가 있어서 지금은 고를 수 없어.')
        : !s?.goalMode ? t('목표 모드가 꺼져 있어서 지금은 고를 수 없어. 켜면 고를 수 있어.') : '';
  const chip = m.status === 'used' ? [m.used?.auto ? t('스스로 이어 가기가 가져감') : t('골랐어'), ' ok'] : m.status === 'closed' ? [t('닫음'), ''] : [t('고르기 기다림'), ' warn'];
  // 고른 제안: 사용자가 고른 하나(itemId), 또는 스스로 이어 가기가 한 목표로 묶어 가져간 전부(itemIds, 결정 0045)
  const picked = (x) => m.used?.itemId === x.id || !!m.used?.itemIds?.includes(x.id);
  return html`<div class="msg proposal"><div class="hire goal-card next-card" role="group" aria-label=${t('다음 일 제안')}>
    <div class="hire-head"><b>🧭 ${t('다음 일 제안')}</b><span class=${`chip${chip[1]}`}>${chip[0]}</span>
      <span class="small muted">${t('완주 보고 재료에서 코드가 골랐어 · AI 호출 없음')}</span></div>
    ${m.status === 'open' && html`<div class="small muted">${t('"이걸로 새 목표"를 누르면 목표 카드 초안만 채워(아무것도 시작하지 않아). 그 카드에서 확인해야 팀이 일해.')}</div>`}
    ${m.local && html`<div class="small muted">${t('내 PC 모델만 받은 목표에서 나온 제안이야. 내 PC 모델만으로 짠 팀에서만 새 목표로 고를 수 있어.')}</div>`}
    ${why && html`<div class="notice" role="status">${why}</div>`}
    <ul class="next-list" aria-label=${t('다음 일 제안')}>
      ${m.used?.auto && html`<div class="small muted">${t('스스로 이어 가기가 이 제안 전부를 한 목표로 묶어 사용자 확인 없이 시작했어(코드가 씀 · AI 호출 없음).')}</div>`}
      ${items.map((x) => html`<li class=${`research-q${picked(x) ? ' picked' : ''}`}>
        <div class="small"><b>${NEXT_KIND()[x.kind] || x.kind}${x.ref ? ` ${x.ref}` : ''}</b>${x.kind === 'criterion' ? ` · ${verdictWord(t, x.status)}` : x.kind === 'card' ? ` · ${x.status === 'blocked' ? t('막힘') : t('구멍')}` : ''}
          ${x.by === 'agent' ? html` <span class="chip">${t('에이전트가 씀')}</span>` : html` <span class="chip ok">${t('사용자가 확인한 기준')}</span>`}
          ${x.warn ? html` <span class="chip warn" title=${t('지시처럼 보이는 글이 있어. 고르기 전에 잘 읽어 봐.')}>⚠ ${t('지시처럼 보이는 글')}</span>` : ''}
          ${picked(x) ? html` <span class="chip ok">${t('고른 제안')}</span>` : ''}</div>
        <div class="small">${x.text}</div>
        ${x.why && html`<div class="small muted">${t('막힌 까닭(에이전트가 씀)')}: ${x.why}</div>`}
        ${m.status === 'open' && html`<div class="hire-acts"><button type="button" class="btn sm" disabled=${busy || !!why} onClick=${() => send({ action: 'goal', itemId: x.id })}>${t('이걸로 새 목표')}</button></div>`}
      </li>`)}
    </ul>
    ${m.status === 'used' && m.used?.cardMsgId && html`<div class="hire-acts"><button type="button" class="btn ghost sm" onClick=${() => jump(m.used.cardMsgId)}>${t('그 목표 카드로 가기')}</button></div>`}
    ${m.status === 'open' && html`<div class="hire-acts"><span class="grow"></span><button type="button" class="btn sm" disabled=${busy} onClick=${() => send({ action: 'close' })}>${t('닫기')}</button></div>`}
  </div></div>`;
}

// ── 두 갈래(결정 0031) ──
const FORK_WORD = () => ({ ask: t('묻고 요약 받기'), auto: t('바로 요약 받기'), off: t('두 갈래 안 함') });
// 화면이 보여 준 글로 해시를 만든다(서버 forkHash 와 같은 모듈 fork-hash.js 의 글: 안마다 [키, 입장, 요약]). 서버는 저장된 요약으로 다시 만든 값과 대조하고 다르면 반영하지 않는다.
// 브라우저가 못 하면(안전하지 않은 주소 등) 서버가 카드에 실어 준 값
async function seenHash(m) {
  try { return await forkDigest(m.options || []); } catch { return m.hash || ''; }
}
const FORK_CHIP = () => ({ offer: [t('요약을 받을지 물어봄'), ' warn'], writing: [t('요약 쓰는 중'), ' accent'], open: [t('고르기 기다림'), ' warn'], picked: [t('골랐어'), ' ok'], team: [t('팀이 정함'), ''],
  failed: [t('요약 못 받음'), ' warn'], skipped: [t('상한으로 안 엶'), ' warn'], cancelled: [t('닫힘'), ''] });
const OPT_STATE = () => ({ pending: t('아직'), writing: t('쓰는 중'), failed: t('못 받음') });
// 회의가 두 안으로 갈린 카드: 갈린 곳(입장)을 먼저, 안마다 민 사람과 한 장 요약(에이전트가 씀), 추가 호출 수, 고르기(그 카드를 기다리는 대기가 있을 때만 단추)
export function ForkCard({ m }) {
  const sid = state.route.id;
  const s = state.sessionData[sid];
  const run = s?.runs?.[s.runs.length - 1];
  const hold = run && !run.endedAt && run.status === 'waiting' && run.hold?.reason === 'fork' && run.hold.msgId === m.id ? run.hold : null;
  const [busy, setBusy] = useState(false);
  const name = (id) => agentById(id)?.name || id;
  const [label, cls] = FORK_CHIP()[m.status] || [m.status, ''];
  const live = ['offer', 'writing', 'open'].includes(m.status);
  const cut = live && !hold && s?.mission?.status === 'cut' && s.mission.forkAt?.msgId === m.id;
  const send = async (pick) => {
    if (busy || !hold) return;
    setBusy(true);
    try {
      const body = { action: 'fork', pick, msgId: m.id, ...(hold.step === 'pick' && pick !== 'team' ? { hash: await seenHash(m) } : {}) };
      const r = await post(`/api/sessions/${sid}/control`, body);
      if (r?.ok === false) toast(r.reason || t('지금은 고를 수 없어.'), 'error');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const key = (o) => String(o.key || '').toUpperCase();
  return html`<div class="msg proposal"><div class="hire goal-card fork-card" role="group" aria-label=${t('두 갈래')}>
    <div class="hire-head"><b>🔀 ${t('두 갈래')} — ${t('회의 "{label}"', { label: m.label || '' })}</b><span class=${`chip${cls}`}>${label}</span>
      <span class="small muted">${t('입장·요약은 에이전트가 씀 · 사용자 확인 안 함')}</span></div>
    <div class="small">${m.stall ? t('입장이 두 바퀴째 그대로라 회의가 두 안으로 갈린 채 끝났어.') : t('결론에 남은 이견이 있고 참석자의 입장이 두 안으로 갈렸어.')} ${t('진행자 결론은 그대로 있어. 안을 고르면 그 안이 뒤 단계에 사용자가 정한 것으로 가.')}</div>
    <div class="fork-opts">
      ${(m.options || []).map((o) => html`<div class="fork-opt" role="group" aria-label=${t('안 {key}', { key: key(o) })}>
        <div class="small"><b>${t('안 {key}', { key: key(o) })}</b> · ${t('입장')}: <span class="fork-pos">${o.position}</span></div>
        <div class="small muted">${t('민 사람: {names}', { names: (o.agentIds || []).map(name).join(', ') })}</div>
        ${o.state === 'done' ? html`<div class="small fork-sum">${o.summary}</div>` : html`<div class="small muted">${t('요약')}: ${OPT_STATE()[o.state] || o.state}</div>`}
        ${o.msgId && html`<button type="button" class="btn ghost sm" onClick=${() => jump(o.msgId)}>${t('요약 답 보기')}</button>`}
      </div>`)}
    </div>
    <div class="small muted">${m.status === 'offer' ? t('요약을 받으면 추가 호출 약 {n}번이 들어(안마다 그 안을 민 사람이 한 번, 읽기 전용).', { n: m.calls || 2 }) : t('추가로 든 호출 {n}번', { n: m.spent || 0 })}</div>
    ${m.status === 'picked' && html`<div class="notice" role="status">${t('안 {key}를 골랐어. 뒤 단계는 이 안을 사용자가 정한 것으로 받아. 다른 안은 버린 안으로 완주 보고에 남아.', { key: String(m.picked || '').toUpperCase() })}</div>`}
    ${m.status === 'team' && html`<div class="notice" role="status">${t('고르지 않고 팀이 정하게 했어(진행자 결론대로).')}</div>`}
    ${cut && html`<div class="small muted" role="note">${t('앱이 꺼져서 끊겼어. 끊긴 목표를 이어서 하면 이 카드를 다시 띄워.')}</div>`}
    ${live && !hold && !cut && m.status !== 'writing' && html`<div class="small muted" role="note">${t('지금은 이 카드를 기다리지 않아.')}</div>`}
    ${hold && hold.step === 'offer' && html`<div class="hire-acts">
      <button type="button" class="btn primary sm" disabled=${busy} onClick=${() => send('write')}>${t('요약 받아 보기 (추가 호출 약 {n}번)', { n: m.calls || 2 })}</button>
      <button type="button" class="btn sm" disabled=${busy} onClick=${() => send('team')}>${t('팀이 정해 (진행자 결론대로)')}</button></div>`}
    ${hold && hold.step === 'pick' && html`<div class="hire-acts">
      ${(m.options || []).map((o, k) => html`<button type="button" class=${`btn sm${k === 0 ? ' primary' : ''}`} disabled=${busy} onClick=${() => send(o.key)}>${t('{key}로', { key: key(o) })}</button>`)}
      <button type="button" class="btn sm" disabled=${busy} onClick=${() => send('team')}>${t('팀이 정해 (진행자 결론대로)')}</button></div>`}
    ${m.conclusionId && html`<div><button type="button" class="btn ghost sm" onClick=${() => jump(m.conclusionId)}>${t('회의 결론 보기')}</button></div>`}
  </div></div>`;
}

// ── 스스로 이어 가기(결정 0045) ──
const AUTO_GOALS = 3; // 서버와 같은 기본값·범위(server/mission.js)
const AUTO_GOALS_MAX = 10;
const AUTO_CALLS = 100;
const KEEP = { on: true, goals: '10', calls: '200', guard: true, persist: true }; // 계속 일하기(∞, 결정 0061)로 켰을 때 카드에 미리 채우는 값
const autoPicks = new Map(); // 카드 id → 확인 전에 고른 이어 가기 값(이 창에서만)
const AUTO_CALLS_MIN = 10;
const AUTO_CALLS_MAX = 1000;
const inRange = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
const FROM_WORD = () => ({ user: t('처음 목표(사용자 확인)'), left: t('못 채운 것에서(코드가 씀)'), find: t('진행자가 찾은 후보(에이전트가 씀)') });
// 묶음에서 지금까지 쓴 호출: 끝난 목표들은 서버가 used 에 더했다. 살아 있는 목표는 그 목표가 쓴 것(처음 목표면 다음 목표 찾기 몫만)을 더해 보인다
const chainUsed = (ch, m) => ch.used + (m?.chain?.id === ch.id && LIVE.includes(m.status) ? (m.chain.n > 0 ? m.calls?.used || 0 : m.autoFind?.calls || 0) : 0);
// 요금 가드가 실제로 쓰는 숫자 기준(결정 0050): % 상한(꺼져 있으면 90%)과 주간 하루 몫(하루 예산이 켜져 있으면 그 값, 꺼져 있으면 남은 양 ÷ 남은 날)
const guardBasis = (st = {}) => [
  Number(st.limitCap) > 0 ? t('기준 {cap}%(구독 한도 % 상한 설정)', { cap: Number(st.limitCap) }) : t('기준 90%(% 상한이 꺼져 있으면 90%)'),
  st.dailyBudget ? t('주간 하루 몫 {n}%p(하루 예산 설정)', { n: Number(st.dailyBudgetPercent) || 13 }) : t('주간 하루 몫 = 오늘 시작 때 남은 % ÷ 초기화까지 남은 날 수(하루 미만이면 1일, 하루 예산이 꺼져 있을 때)'),
].join(' · ');
// 진행 중 줄: "스스로 이어 가는 중 (n/max)"과 묶음 호출, "이어 가기 끄기" 단추. 끈 뒤·끝난 뒤에는 그 상태 한 줄
export function ChainLine({ s, m }) {
  const ch = s?.autoChain;
  const [busy, setBusy] = useState(false);
  if (!ch || !m?.chain || m.chain.id !== ch.id) return null;
  const off = async () => {
    if (busy) return;
    setBusy(true);
    try { await post(`/api/sessions/${s.id}/mission/auto-off`, { chainId: ch.id }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const calls = `${t('묶음 호출 {used}/{cap}번', { used: chainUsed(ch, m), cap: ch.cap })} · ${ch.guard === false ? t('요금 가드 꺼짐') : t('요금 가드 켜짐')}`; // 요금 가드(결정 0050)
  if (ch.status === 'on') {
    return html`<div class="goal-sec goal-chain" role="status">
      <div class="small"><span class="chip accent">${ch.persist ? '∞' : '🔁'} ${t('스스로 이어 가는 중 ({n}/{max})', { n: ch.n, max: ch.max })}</span> <span class="muted">${calls}</span></div>
      <div class="small muted">${t('이 목표가 통과·받아들임으로 끝나면 다음 목표를 확인 없이 시작해. 멈추려면 중지하거나 이어 가기를 꺼.')}</div>
      <div class="hire-acts"><button type="button" class="btn sm" disabled=${busy} onClick=${off}>${t('이어 가기 끄기')}</button></div>
    </div>`;
  }
  if (ch.status === 'off') return html`<div class="small muted goal-chain" role="status">🔁 ${t('이어 가기를 껐어. 지금 목표는 끝까지 가고, 그 뒤에는 이어 가지 않아.')} · ${calls}</div>`;
  return html`<div class="small muted goal-chain" role="status">🔁 ${t('스스로 이어 가기 끝: {text}', { text: ch.stop?.text || '' })}
    ${ch.reportMsgId && html` <button type="button" class="btn ghost sm" onClick=${() => jump(ch.reportMsgId)}>${t('묶음 보고 보기')}</button>`}</div>`;
}
// 묶음 보고 카드(kind 'chain'): 이어 간 목표 목록과 각 결과·호출, 멈춘 까닭(코드가 씀). "할 일 없음"의 까닭은 진행자가 쓴 글이라 따로 표시한다
export function ChainCard({ m }) {
  const s = state.sessionData[state.route.id];
  const cardOf = (id) => (s?.messages || []).find((x) => x.role === 'proposal' && x.kind === 'goal' && x.missionId === id);
  return html`<div class="msg proposal"><div class="hire goal-card chain-card" role="group" aria-label=${t('스스로 이어 가기 보고')}>
    <div class="hire-head"><b>🔁 ${t('스스로 이어 가기 보고')}</b><span class="chip">${t('이어 간 목표 {n}/{max}개', { n: m.n, max: m.max })}</span>
      <span class="small muted">${t('묶음 호출 {used}/{cap}번', { used: m.used, cap: m.cap })} · ${t('코드가 씀')}</span></div>
    <ol class="chain-list" aria-label=${t('이어 간 목표')}>
      ${(m.goals || []).map((g) => {
        const [label, cls] = g.end ? missionChip(g.end) : [t('진행 중'), ' accent'];
        const c = cardOf(g.missionId);
        return html`<li class="research-q">
          <div class="small"><b>${g.n === 0 ? t('처음 목표') : t('{n}번째 이어 간 목표', { n: g.n })}</b> · ${FROM_WORD()[g.from] || g.from} <span class=${`chip${cls}`}>${label}</span> <span class="muted">${t('호출 {n}번', { n: g.calls || 0 })}</span></div>
          <div class="small">${g.goal}</div>
          ${c && html`<button type="button" class="btn ghost sm" onClick=${() => jump(c.id)}>${t('그 목표 카드로 가기')}</button>`}
        </li>`;
      })}
    </ol>
    <div class="notice" role="status"><b>${t('멈춘 까닭')}</b> · ${m.stop?.text || ''}</div>
    ${m.stop?.agentWhy && html`<div class="small muted">${t('진행자가 쓴 까닭(에이전트가 씀)')}: ${m.stop.agentWhy}</div>`}
    <div class="small muted">${t('묶음 호출은 처음 목표 뒤에 쓴 호출(다음 목표 찾기와 이어 간 목표들)이야. 목표마다의 호출 상한·구독 한도 상한은 따로 그대로 물어.')}</div>
  </div></div>`;
}

// ── 목표 카드 ──
export function GoalCard({ m }) {
  const sid = state.route.id;
  const s = state.sessionData[sid];
  const mission = s?.mission && s.mission.id === m.missionId ? s.mission : null;
  const [shown, setShown] = useState(null); // 확인이 어긋났을 때 서버가 준 지금 초안(있으면 이걸 보여 준다)
  const [edit, setEdit] = useState(null); // 고치는 중인 글 { goal, criteria, outOfScope, userDecides }(목록은 줄 단위 글)
  const [busy, setBusy] = useState(false);
  const [rvShown, setRvShown] = useState(null); // 검수 줄이 어긋났을 때 서버가 준 지금 값(결정 0015)
  const [kept, setKept] = useState([]); // "남기기"를 고른 팀 단계 번호
  const [prepShown, setPrepShown] = useState(null); // 조사·회의 먼저가 지금 팀으로 안 될 때 서버가 준 지금 값(결정 0017)
  const [prepOn, setPrepOn] = useState(null); // 사용자가 고친 체크 { research, meeting }(없으면 카드의 기본값)
  const [workShown, setWorkShown] = useState(null); // 일 카드를 지금 팀으로 못 쓸 때 서버가 준 지금 값(결정 0018)
  const [workSel, setWorkSel] = useState(null); // 사용자가 고른 일하는 방식('cards' | 'stages', 없으면 카드의 기본값)
  const [planReview, setPlanReview] = useState(false); // 계획 보고 시작(결정 0047, 기본 꺼짐)
  const [estShown, setEstShown] = useState(null); // 확인이 어긋났을 때 서버가 준 지금 팀의 호출 어림 조각(결정 0019)
  const [forkSel, setForkSel] = useState(null); // 사용자가 고른 두 갈래 값(결정 0031. 없으면 카드의 기본값 = 팀 설정)
  const [crossShown, setCrossShown] = useState(null); // 교차 검수의 둘째 검수자가 어긋났을 때 서버가 준 지금 값(결정 0032)
  const [crossSel, setCrossSel] = useState(null); // 사용자가 고친 교차 검수 스위치(없으면 카드의 기본값: 팀 설정)
  const [forkShown, setForkShown] = useState(null); // 확인이 어긋났을 때 서버가 준 지금 팀의 두 갈래 줄(결정 0031, 0046 개정)
  const [provShown, setProvShown] = useState(null); // 같은 때의 구독 한도 줄 프로바이더(결정 0026)
  const [autoSel, setAutoNow] = useState(() => autoPicks.get(m.id) || (s?.persistent ? KEEP : { on: false, goals: String(AUTO_GOALS), calls: String(AUTO_CALLS), guard: true })); // 스스로 이어 가기 스위치와 두 상한(결정 0045, 기본 꺼짐)
  const setAutoSel = (v) => { autoPicks.set(m.id, v); setAutoNow(v); }; // 다른 화면에 다녀와도 고른 값이 그대로 남게
  const goalIn = useRef(null);
  const editBtn = useRef(null);
  const editing = !!edit;
  // 카드가 떠 있는 동안 ∞ 를 켜고 끄면 이 카드의 이어 가기도 따라간다(결정 0061)
  const keepOn = !!s?.persistent;
  const keepWas = useRef(keepOn);
  useEffect(() => { if (keepWas.current === keepOn) return; keepWas.current = keepOn; setAutoSel(keepOn ? KEEP : { ...autoSel, on: false, persist: false }); }, [keepOn]);
  useEffect(() => { if (editing) goalIn.current?.focus(); }, [editing]);
  const lead = agentById(m.leadId);

  if (m.status === 'cancelled') return html`<div class="msg system"><span role="status">${t('목표 카드를 닫았어.')}</span></div>`;

  // 확정한 카드: 읽기 전용, "사용자 확인" 표시. 검수자·건너뛴 단계·끝 상태. 끊긴 목표면 "끊김"과 이어서·버리기
  if (m.status === 'confirmed') {
    const v = viewOf(m.confirmed);
    const [label, cls] = mission ? missionChip(mission.status) : [t('지난 목표'), ''];
    const left = mission ? (mission.criteria || []).filter((c) => c.status !== 'pass').length : 0;
    return html`<div class="msg proposal"><div class="hire goal-card" role="group" aria-label=${t('목표 카드')}>
      <div class="hire-head"><b>🎯 ${t('목표 카드')}</b>${m.autoStarted ? html`<span class="chip warn" title=${t('스스로 이어 가기가 사용자 확인 없이 시작한 목표야.')}>🔁 ${t('스스로 이어 감 {n}/{max} · 확인 없이 시작', { n: m.autoStarted.n, max: m.autoStarted.max })}</span>` : html`<span class="chip ok">${t('사용자 확인')}</span>`}${m.edited && html`<span class="chip">${t('고쳐서 확인')}</span>`}<span class=${`chip${cls}`}>${label}</span></div>
      ${m.autoStarted && html`<div class="small muted">${m.autoOf?.src === 'find' ? t('진행자가 다음 목표 찾기에서 낸 후보야(에이전트가 씀). 범위 밖·사용자가 정할 것·바뀌면 안 되는 것은 처음 목표 카드에서 물려받았어.') : t('앞 목표의 못 채운 것으로 코드가 잡은 목표야(AI 호출 없음). 범위 밖·사용자가 정할 것·바뀌면 안 되는 것은 처음 목표 카드에서 물려받았어.')}</div>`}
      <${CardBody} v=${v} />
      ${m.autoChosen && html`<div class="small muted">${t('스스로 이어 가기 켬: 최대 {n}개 · 묶음 전체 호출 상한 {c}번', { n: m.autoChosen.goals, c: m.autoChosen.calls })}</div>`}
      ${mission && html`<${ChainLine} s=${s} m=${mission} />`}
      ${mission && 'reviewerId' in mission && mission.status !== 'unreviewed' && html`<div class="small muted">${mission.reviewerId ? t('검수: {name}이(가) 기준마다 판정해.', { name: agentById(mission.reviewerId)?.name || mission.reviewerId }) : t('검수할 다른 팀원이 없어서 판정 없이 끝나고 네게 물어.')}${mission.dropped?.length ? ` · ${t('기준 판정으로 대신해서 건너뛰는 단계: {labels}', { labels: mission.dropped.join(', ') })}` : ''}</div>`}
      ${m.prepChosen && html`<div class="small muted">${prepWords(m.prepChosen)}</div>`}
      ${m.workChosen && html`<div class="small muted">${m.workChosen === 'cards' ? t('일 카드로 나눠 해.') : t('팀 단계표대로 해.')}</div>`}
      ${m.planReviewChosen && html`<div class="small muted">${t('계획 보고 시작: 계획이 나오면 첫 카드 앞에서 멈춰.')}</div>`}
      ${m.forkChosen && m.fork?.can && html`<div class="small muted">${t('회의가 두 안으로 갈리면: {mode}', { mode: FORK_WORD()[m.forkChosen] || m.forkChosen })}</div>`}
      ${m.crossChosen && mission?.cross?.secondId && html`<div class="small muted">${t('교차 검수: {name}이(가) 레드팀으로 따로 판정해.', { name: agentById(mission.cross.secondId)?.name || mission.cross.secondId })}</div>`}
      ${mission?.status === 'unreviewed' && html`<div class="notice">${t('일은 끝났어. 기준 판정은 아직 없어.')}</div>`}
      ${mission?.status === 'done' && html`<div class="notice">✅ ${t('기준 {n}개를 모두 통과해서 끝냈어.', { n: mission.criteria.length })}</div>`}
      ${mission?.status === 'accepted' && html`<div class="notice">${t('받아들여서 끝냈어 · 남은 기준 {n}개', { n: left })}</div>`}
      ${mission?.calls && ['done', 'accepted', 'stopped'].includes(mission.status) && html`<div class="small muted">${callWords(t, mission.calls.used, (s?.messages || []).find((x) => x.kind === 'report' && x.missionId === mission.id)?.estimate || mission.estimate)}</div>`}
      ${mission && ['active', 'waiting', 'cut'].includes(mission.status) && html`<${LimitLine} providers=${m.providers} ask=${s?.capAsk} />`}
      ${mission?.status === 'cut' && html`<${CutBox} s=${s} m=${mission} />`}
      ${mission && html`<div class="hire-acts"><${ExportRun} s=${s} missionId=${m.missionId} /></div>`}
    </div></div>`;
  }

  // 지금 목표의 카드가 아니거나 이미 다른 상태면 닫힌 카드로
  if (!mission || mission.status !== 'draft') return html`<div class="msg system"><span role="status">${t('목표 카드를 닫았어.')}</span></div>`;

  const v = shown || viewOf(m);
  // 카드 뒤에 사용자의 새 말이 있으면 이 카드로는 시작할 수 없다(서버도 409)
  const at = s.messages.findIndex((x) => x.id === m.id);
  const stale = at >= 0 && s.messages.slice(at + 1).some((x) => x.role === 'user' && !x.teamGoal); // 팀 편성 보기(결정 0046)의 요청 줄은 새 말이 아니다
  // 검수 줄(결정 0015): 카드를 만들 때 서버가 계산한 검수자와 기준 판정으로 대신할 수 있는 단계. 옛 카드(이 칸 없음)는 보내지 않는다(아무것도 안 뺀다)
  const rv = rvShown || m.review || null;
  const send = async (path, body) => {
    if (busy) return false;
    setBusy(true);
    try { await post(`/api/sessions/${sid}/mission/${path}`, body); setBusy(false); return true; } catch (e) {
      // 본 것과 저장된 초안이 달랐으면 서버가 준 지금 초안으로 다시 그린다. 고치는 중이면 고치던 글은 그대로 두고, 지금 초안을 고치는 칸 위에 보여 준다
      if (e.data?.draft) setShown(viewOf(e.data.draft));
      // 검수 줄이 달랐으면 서버가 준 지금 값으로 다시 그린다(남기기는 아직 뺄 수 있는 단계만 그대로 둔다)
      if (e.data?.review) { setRvShown(e.data.review); setKept((k) => k.filter((i) => e.data.review.droppable?.some((d) => d.index === i))); }
      // 조사·회의 먼저가 지금 팀으로 안 되면 지금 값으로 다시 그린다(이제 못 하는 대목의 체크는 끈다)
      if (e.data?.prep) { const p = e.data.prep; setPrepShown(p); setPrepOn((o) => ({ research: !!(o || prepOf(p)).research && p.research.can, meeting: !!(o || prepOf(p)).meeting && p.meeting.can })); }
      // 일 카드를 지금 팀으로 못 쓰면 지금 값으로 다시 그리고 팀 단계표로 돌린다
      if (e.data?.work) { setWorkShown(e.data.work); setWorkSel(e.data.work.can ? null : 'stages'); }
      // 팀이 바뀌어 어긋났으면 호출 어림도 지금 팀의 조각으로 다시 더한다
      if (e.data?.estimate) setEstShown(e.data.estimate);
      // 교차 검수의 둘째 검수자가 바뀌었으면 지금 값으로 다시 그린다(이제 못 하면 스위치를 끈다)
      if (e.data?.cross) { setCrossShown(e.data.cross); setCrossSel((o) => !!(o ?? e.data.cross.on) && !!e.data.cross.can); }
      // 두 갈래 줄과 구독 한도 줄도 지금 팀으로 다시 그린다(두 갈래를 이제 못 하면 고른 값은 버린다)
      if (e.data?.fork) { setForkShown(e.data.fork); if (!e.data.fork.can) setForkSel(null); }
      if (Array.isArray(e.data?.providers)) setProvShown(e.data.providers);
      toast(e.message, 'error');
      setBusy(false);
      return false;
    }
  };
  // 보여 주던 뺄 단계 목록도 같이 보낸다(서버가 지금 팀과 글자까지 대조한다)
  const review = rv ? { reviewerId: rv.reviewerId || null, droppable: rv.droppable || [], drop: (rv.droppable || []).map((d) => d.index).filter((i) => !kept.includes(i)) } : undefined;
  // 조사·회의 먼저(결정 0017): 고른 체크와 보여 주던 조사 담당·참석자를 같이 보낸다(서버가 지금 팀으로 할 수 있는지 대조한다). 옛 카드(이 칸 없음)는 보내지 않는다(바로 일한다)
  const pp = prepShown || m.prep || null;
  const on = pp ? prepOn || prepOf(pp) : null;
  const prep = pp ? { research: !!on.research && pp.research.can, meeting: !!on.meeting && pp.meeting.can, ...(pp.lead ? { lead: pp.lead.id } : {}), researchers: pp.research.who.map((w) => w.id), attendees: pp.meeting.who.map((w) => w.id) } : undefined;
  const noLead = !!pp?.lead && !pp.lead.inTeam; // 카드를 본 뒤 진행자가 팀에서 빠졌다(조사 질문·회의를 맡을 사람이 없다)
  // 일하는 방식(결정 0018): 옛 카드(이 칸 없음)는 보내지 않는다(팀 단계표대로)
  const wk = workShown || m.work || null;
  const work = wk ? (workSel || wk.on) : undefined;
  // 호출 어림(결정 0019): 보여 주는 범위의 두 숫자도 보낸다(지금 팀으로 다시 센 값과 다르면 서버가 409 와 지금 조각을 준다). 옛 카드(이 칸 없음)는 보내지 않는다
  // 교차 검수(결정 0032): 스위치 값과 카드가 보여 준 둘째 검수자를 같이 보낸다(서버가 지금 팀·로그인으로 다시 고른 사람과 대조한다). 옛 카드(이 칸 없음)는 보내지 않는다(한 명 검수)
  const cx = crossShown || m.cross || null;
  const crossOn = !!cx?.can && !!(crossSel ?? cx.on);
  const cross = cx ? { cross: { on: crossOn, secondId: cx.secondId || null } } : {};
  const est = estShown || m.estimate || null;
  // 두 갈래(결정 0031): 갈릴 수 있는 회의가 있는 카드만 고르게 하고 보낸다(옛 카드·못 갈리는 팀은 보내지 않는다: 서버가 팀 설정을 쓴다)
  const fkNow = forkShown || m.fork;
  const fk = fkNow?.can ? fkNow : null;
  const fork = fk ? forkSel || fk.mode : undefined;
  const estPick = { work: work === 'cards' ? 'cards' : 'stages', research: !!prep?.research, meeting: !!prep?.meeting, kept, ...(fork ? { fork } : {}), cross: crossOn };
  const seen = est ? sumEstimate(est, estPick) : null;
  const estimate = seen ? { estimate: { min: seen.min, max: seen.max } } : {};
  const seeFirst = work === 'cards' && planReview ? { planReview: true } : {};
  // 스스로 이어 가기(결정 0045): 켰을 때만 보낸다(꺼 두면 보내지 않아 지금과 같다). 값이 범위 밖이면 시작 단추를 막는다(서버도 400)
  const autoGoals = Number(autoSel.goals);
  const autoCalls = Number(autoSel.calls);
  const autoBad = autoSel.on && (!inRange(autoGoals, 1, AUTO_GOALS_MAX) || !inRange(autoCalls, AUTO_CALLS_MIN, AUTO_CALLS_MAX));
  const auto = autoSel.on ? { auto: { on: true, goals: autoGoals, calls: autoCalls, ...(autoSel.guard === false ? { guard: false } : {}), ...(autoSel.persist ? { persist: true } : {}) } } : {}; // 요금 가드는 끌 때만 보낸다(결정 0050)
  const start = () => { if (!autoBad) send('confirm', { missionId: m.missionId, expected: v, review, prep, ...(wk ? { work } : {}), ...seeFirst, ...(fork ? { fork } : {}), ...cross, ...estimate, ...auto }); };
  // 고친 값: 기준 줄과 같은 줄의 확인 방법을 짝지어 빈 기준은 그 확인 방법과 같이 뺀다
  const pairs = edit ? String(edit.criteria).split(/\r?\n/).map((c, i) => [c.trim(), (String(edit.checks || '').split(/\r?\n/)[i] || '').trim()]).filter(([c]) => c) : [];
  const edited = edit && { goal: edit.goal.trim(), criteria: pairs.map((x) => x[0]), checks: pairs.map((x) => x[1]), outOfScope: lines(edit.outOfScope), userDecides: lines(edit.userDecides), keep: lines(edit.keep) };
  const canEdited = !!edited && !!edited.goal && edited.criteria.length > 0;
  const startEdited = () => { if (canEdited && !autoBad) send('confirm', { missionId: m.missionId, expected: v, edited, review, prep, ...(wk ? { work } : {}), ...seeFirst, ...(fork ? { fork } : {}), ...cross, ...estimate, ...auto }); };
  const names = (who) => who.map((w) => agentById(w.id)?.name || w.name || w.id).join(', ');
  const prepLine = pp && html`<div class="goal-sec goal-prep">
    <div class="small muted"><b>${t('조사·회의 먼저')}</b></div>
    ${prepShown && html`<div class="notice" role="status">${t('조사·회의를 맡을 팀원이 바뀌어서 지금 값으로 다시 그렸어. 다시 확인해 줘.')}</div>`}
    ${pp.direct && html`<div class="small">💡 ${t('진행자가 작은 목표라 조사·회의 없이 바로 일하기를 권했어.')}</div>`}
    <label class="goal-keep small">
      <input type="checkbox" checked=${prep.research} disabled=${busy || !pp.research.can} onChange=${(e) => setPrepOn({ ...on, research: e.target.checked })} />
      <span><b>${t('조사')}</b> — ${pp.research.can ? t('훑어보고, 조사 질문을 뽑아, 질문마다 찾아 와({names}).', { names: names(pp.research.who) }) : noLead ? t('진행자({name})가 지금 팀에 없어서 조사·회의는 못 해.', { name: pp.lead.name }) : t('팀에 조사 역할이 없어서 조사는 못 해.')}</span>
    </label>
    <label class="goal-keep small">
      <input type="checkbox" checked=${prep.meeting} disabled=${busy || !pp.meeting.can} onChange=${(e) => setPrepOn({ ...on, meeting: e.target.checked })} />
      <span><b>${t('회의')}</b> — ${!pp.meeting.can ? (noLead ? t('진행자({name})가 지금 팀에 없어서 조사·회의는 못 해.', { name: pp.lead.name }) : t('회의에 들 사람이 둘이 안 돼서 회의는 못 해(진행자와, 만들기·검수가 아닌 팀원이 들어가).'))
        : prep.research ? t('조사 노트를 놓고 무엇을 할지 회의해(참석자 {names}, 새 대화로).', { names: names(pp.meeting.who) }) : t('무엇을 해야 목표를 채우는지 회의해(참석자 {names}, 새 대화로).', { names: names(pp.meeting.who) })}</span>
    </label>
    ${(prep.research || prep.meeting) && html`<div class="small muted">${prepEstimate(pp, prep)}</div>`}
  </div>`;
  const keep = (i, on) => setKept((k) => (on ? [...new Set([...k, i])] : k.filter((x) => x !== i)));
  const reviewLine = rv && html`<div class="goal-sec goal-review">
    <div class="small muted"><b>${t('검수')}</b></div>
    ${rvShown && html`<div class="notice" role="status">${t('검수자나 건너뛸 단계가 바뀌어서 지금 값으로 다시 그렸어. 다시 확인해 줘.')}</div>`}
    <div>${rv.reviewerId ? t('검수: {name}이(가) 기준마다 판정해.', { name: rv.reviewerName || agentById(rv.reviewerId)?.name || rv.reviewerId }) : t('검수할 다른 팀원이 없어서 판정 없이 끝나고 네게 물어.')}</div>
    ${rv.reviewerId && m.reviewerReadOnly !== undefined && !crossOn && html`<div class="small">${m.reviewerReadOnly ? t('읽기 전용이라 명령·테스트를 못 돌려. 파일을 읽어서 확인하는 데까지만 판정해.') : t('명령·테스트를 돌려 확인할 수 있어.')}</div>`}
    ${rv.reviewerId && cx && html`<div class="goal-cross">
      ${crossShown && html`<div class="notice" role="status">${t('교차 검수의 둘째 검수자가 바뀌어서 지금 값으로 다시 그렸어. 다시 확인해 줘.')}</div>`}
      <div class="goal-keep small">
        <${Toggle} checked=${crossOn} disabled=${busy || !cx.can} title=${t('교차 검수')} describedBy=${`cross-why-${m.id}`} onChange=${(on) => setCrossSel(on)} />
        <span id=${`cross-why-${m.id}`}><b>${t('교차 검수')}</b> · ${t('검수마다 호출 +1')} — ${!cx.can ? crossWhy(cx.why)
          : t('{name}({ai})이(가) 레드팀으로 따로 판정해: 기준이 깨지는 경우·빠진 것·증거 없는 주장을 찾아. 두 판정은 코드가 합치고, 엇갈리면 판정 카드로 물어.', { name: agentById(cx.secondId)?.name || cx.secondName, ai: cx.ai })}
          ${cx.can && crossOn && html`<span class="muted goal-keep-ins">${t('두 검수자 모두 그 실행만 읽기 전용으로 돌아(명령·테스트를 못 돌려). 서로의 글은 보지 않아.')}</span>`}
          ${cx.can && cx.sameAi && html`<span class="muted goal-keep-ins">${t('둘째 검수자도 첫째와 같은 회사 AI(또는 모르는 AI)라서 교차가 약해.')}</span>`}
          ${cx.can && cx.worked && html`<span class="muted goal-keep-ins">${t('둘째 검수자가 팀의 일 단계에도 있어서 자기가 한 일을 검수할 수 있어.')}</span>`}</span>
      </div>
    </div>`}
    ${work !== 'cards' && (rv.droppable || []).map((d) => html`<label class="goal-keep small">
      <input type="checkbox" checked=${kept.includes(d.index)} disabled=${busy} onChange=${(e) => keep(d.index, e.target.checked)} />
      <span><b>${t('남기기')}</b> · "${d.label}"${d.names?.length ? ` (${d.names.join(', ')})` : ''} — ${kept.includes(d.index) ? t('남겨서 그대로 돌려.') : t('이 단계는 기준 판정으로 대신해서 건너뛰어.')}
        ${d.instruction && html`<span class="muted goal-keep-ins">${t('이 단계의 지시(건너뛰면 안 쓰여): {text}', { text: d.instruction })}</span>`}</span>
    </label>`)}
  </div>`;
  const workLine = wk && html`<div class="goal-sec goal-work" role="radiogroup" aria-label=${t('일하는 방식')}>
    <div class="small muted"><b>${t('일하는 방식')}</b></div>
    ${workShown && html`<div class="notice" role="status">${t('지금 팀으로는 일 카드로 나눠 할 수 없어서 다시 그렸어. 다시 확인해 줘.')}</div>`}
    <label class="goal-keep small"><input type="radio" name=${`work-${m.id}`} checked=${work === 'cards'} disabled=${busy || !wk.can} onChange=${() => setWorkSel('cards')} />
      <span><b>${t('일 카드로 나눠 하기')}</b> — ${wk.can ? t('진행자가 일을 카드 몇 장으로 나눠 담당에게 맡겨(계획 1번). 결과가 실제로 필요할 때만 순서를 걸어. 팀 단계표의 단계는 이번 목표에서 돌지 않아.') : workWhy(wk.why)}</span></label>
    <label class="goal-keep small"><input type="radio" name=${`work-${m.id}`} checked=${work !== 'cards'} disabled=${busy} onChange=${() => setWorkSel('stages')} />
      <span><b>${t('팀 단계표대로')}</b> — ${t('팀에 짜 둔 단계를 순서대로 돌아.')}</span></label>
    ${work === 'cards' && html`<label class="goal-keep small"><input type="checkbox" checked=${planReview} disabled=${busy} onChange=${(e) => setPlanReview(e.target.checked)} />
      <span><b>${t('계획 보고 시작')}</b> — ${t('계획이 나오면 첫 카드 앞에서 멈춰. 누가 무엇을 맡는지 보고 바꾼 뒤 시작을 눌러(AI 호출 없음).')}</span></label>`}
  </div>`;
  // 두 갈래 줄(결정 0031): 회의가 두 안으로 갈리면 묻고 요약 받기(기본) · 바로 요약 받기 · 안 하기. 기본값은 팀 설정
  const forkLine = fk && html`<div class="goal-sec goal-fork" role="radiogroup" aria-label=${t('회의가 두 안으로 갈리면')}>
    <div class="small muted"><b>${t('회의가 두 안으로 갈리면')}</b></div>
    ${['ask', 'auto', 'off'].map((v0) => html`<label class="goal-keep small"><input type="radio" name=${`fork-${m.id}`} checked=${fork === v0} disabled=${busy} onChange=${() => setForkSel(v0)} />
      <span><b>${FORK_WORD()[v0]}</b> — ${{ ask: t('정체로 끝났거나 남은 이견이 있고 입장이 두 안이면, 안마다 한 장 요약을 받을지 먼저 물어(받으면 추가 호출 약 {n}번).', { n: fk.calls }), auto: t('묻지 않고 바로 안마다 한 장 요약을 받아 나란히 보여 줘(추가 호출 약 {n}번).', { n: fk.calls }), off: t('지금처럼 진행자 결론대로 가.') }[v0]}</span></label>`)}
  </div>`;
  // 호출 어림(결정 0019): 조사·회의 체크, 일하는 방식, 남기기를 바꾸면 바로 다시 더한다(옛 카드는 이 칸이 없어 안 보인다). 구독 한도는 받은 기록이 있을 때만
  const estLine = est && html`<${EstimateLine} est=${est} pick=${estPick} ladder=${!!(state.teams || []).find((x) => x.id === s?.teamId)?.ladder} />`;
  const limLine = html`<${LimitLine} providers=${provShown || m.providers} ask=${s?.capAsk} />`;
  // 스스로 이어 가기 줄(결정 0045): 스위치와 이어 갈 목표 수·묶음 전체 호출 상한. 켜면 시작 전 어림에 "최대 N개 × 목표당 상한" 줄
  const perGoal = seen?.cap || 40;
  const autoLine = html`<div class="goal-sec goal-auto">
    <div class="small muted"><b>${t('스스로 이어 가기')}</b></div>
    <div class="goal-keep small">
      <${Toggle} checked=${autoSel.on} disabled=${busy} title=${t('스스로 이어 가기')} describedBy=${`auto-why-${m.id}`} onChange=${(on) => setAutoSel({ ...autoSel, on })} />
      <span id=${`auto-why-${m.id}`}><b>${t('스스로 이어 가기')}</b> — ${t('이 목표가 통과·받아들임으로 끝나면 먼저 못 채운 것을, 없으면 진행자가 읽기 전용으로 한 번 찾은 다음 목표를 사용자 확인 없이 이어서 시작해. 꺼 두면 지금처럼 끝날 때마다 네가 골라.')}</span>
    </div>
    ${autoSel.on && autoSel.persist && html`<div class="small goal-keep-note"><b>∞ ${t('계속 일하기')}</b> — ${t('이 카드만 확인하면 그 뒤는 스스로 이어 가. 기다리면 되는 일이 남으면 끝내지 않고 쉬었다가 다시 봐(쉬는 동안 AI 호출 없음, 다시 볼 때마다 1번).')}</div>`}
    ${autoSel.on && html`<div class="row goal-auto-caps" style="gap:12px;flex-wrap:wrap">
        <label class="small">${t('이어 갈 목표 수 (1~{n})', { n: AUTO_GOALS_MAX })} <input class="input" type="number" min="1" max=${AUTO_GOALS_MAX} step="1" style="width:80px" value=${autoSel.goals} disabled=${busy} onInput=${(e) => setAutoSel({ ...autoSel, goals: e.target.value })} /></label>
        <label class="small">${t('묶음 전체 호출 상한 ({a}~{b})', { a: AUTO_CALLS_MIN, b: AUTO_CALLS_MAX })} <input class="input" type="number" min=${AUTO_CALLS_MIN} max=${AUTO_CALLS_MAX} step="10" style="width:90px" value=${autoSel.calls} disabled=${busy} onInput=${(e) => setAutoSel({ ...autoSel, calls: e.target.value })} /></label>
      </div>
      ${autoBad ? html`<div class="warnbox" role="alert">${t('이어 갈 목표 수는 1~{n}, 묶음 전체 호출 상한은 {a}~{b} 사이 정수로 적어 줘.', { n: AUTO_GOALS_MAX, a: AUTO_CALLS_MIN, b: AUTO_CALLS_MAX })}</div>`
        : html`<div class="small">${t('이어 가기 최대 {n}개 × 목표당 상한 {cap}번 = 최대 {x}번. 그보다 먼저 묶음 전체 상한 {c}번에 닿으면 멈춰(이 목표의 어림과 따로).', { n: autoGoals, cap: perGoal, x: autoGoals * perGoal, c: autoCalls })}</div>`}
      <div class="goal-keep small goal-guard">
        <${Toggle} checked=${autoSel.guard !== false} disabled=${busy} title=${t('요금 가드')} describedBy=${`guard-why-${m.id}`} onChange=${(guard) => setAutoSel({ ...autoSel, guard })} />
        <span id=${`guard-why-${m.id}`}><b>${t('요금 가드')}</b> — ${t('다음 목표를 시작하기 전에 팀이 쓸 AI의 구독 한도를 봐(AI 호출 없음). 창이 기준 % 이상이거나 다 찼으면 멈추고 까닭을 묶음 보고에 남겨. 30분 안에 초기화되는 창은 남은 걸 써(주간 창은 다 찼을 때만). 사용률을 모르는 AI는 막지 않아.')}
          <br />${guardBasis(state.settings)}</span>
      </div>
      <div class="small muted">${t('이어 가는 목표가 시작할 때 대화와 진행 기록에 알려. 언제든 중지하거나 "이어 가기 끄기"로 멈출 수 있어. 멈춤·실패·중지로 끝나거나, 제안에 지시처럼 보이는 글(⚠)이 있거나, 진행자가 할 일이 없다고 하면 이어 가지 않고 보고해. 구독 한도 % 상한은 지금처럼 물어.')}</div>`}
  </div>`;
  const openEdit = () => setEdit({ goal: v.goal, criteria: v.criteria.join('\n'), checks: checksOf(v).join('\n'), outOfScope: v.outOfScope.join('\n'), userDecides: v.userDecides.join('\n'), keep: (v.keep || []).join('\n') });
  const closeEdit = () => { setEdit(null); setTimeout(() => editBtn.current?.focus(), 0); };
  const cancel = () => send('cancel', { missionId: m.missionId });
  // 팀 편성 보기(결정 0046): 목표 글과 지금 팀을 보고 늘리기·줄이기 제안 카드를 받는다(쓰는 사람 1번 실행, 블록을 못 읽으면 1번 더). 카드의 만들기를 눌러야 반영된다
  const teamOpen = s.messages.some((x) => x.role === 'proposal' && x.kind === 'team' && x.source === 'goal' && x.missionId === m.missionId && x.status === 'open');
  // 실행이 도는 동안(편성 제안을 쓰는 중 포함)은 누를 수 없다(서버도 409)
  const lastRun = s.runs?.at(-1);
  const runLive = !!lastRun && !lastRun.endedAt;
  const writing = runLive && s.messages.findLast((x) => x.role === 'user')?.teamGoal?.missionId === m.missionId;
  const seeTeam = async () => {
    if (busy) return;
    setBusy(true);
    try { await post(`/api/sessions/${sid}/mission/team`, { missionId: m.missionId }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  // 고치는 칸: Esc 는 고치기 취소, Ctrl+Enter 만 이 내용으로 시작(목표 한 줄 칸도 Enter 만으로는 시작하지 않는다)
  const onKey = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeEdit(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); startEdited(); }
  };
  const field = (key, label, rows) => html`<label>${label}<textarea class="textarea" rows=${rows} value=${edit[key]} disabled=${busy}
    onInput=${(e) => setEdit({ ...edit, [key]: e.target.value })} onKeyDown=${(e) => onKey(e)}></textarea></label>`;
  return html`<div class="msg proposal"><div class="hire goal-card" role="group" aria-label=${t('목표 카드')}>
    <div class="hire-head"><b>🎯 ${t('목표 카드')}</b><span class="chip warn">${t('사용자 확인 전')}</span>
      <span class="small muted">${m.from === 'next' ? t('다음 일 제안에서 코드가 채운 초안이야(AI 호출 없음). 확인해야 팀이 일을 시작해. 아직 아무것도 시작하지 않았어.')
        : m.from === 'auto' ? t('스스로 이어 가기가 잡았지만 시작하지 못한 초안이야. 확인해야 팀이 일을 시작해. 아직 아무것도 시작하지 않았어.')
          : t('{name}이(가) 쓴 초안이야. 확인해야 팀이 일을 시작해. 아직 아무것도 시작하지 않았어.', { name: lead?.name || t('진행자') })}</span></div>
    ${m.from === 'auto' && html`<div class="small muted">${m.autoOf?.src === 'find' ? t('진행자가 다음 목표 찾기에서 낸 후보야(에이전트가 씀). 읽고 고쳐서 시작해도 돼.') : t('앞 목표의 못 채운 것으로 코드가 잡은 목표야(AI 호출 없음).')}</div>`}
    ${m.from === 'next' && html`<div class="small muted">${t('지난 목표의 완주 보고에서 고른 제안이야. 목표·기준은 에이전트가 쓴 글에서 왔을 수 있으니 읽고 고쳐서 시작해도 돼.')}${!v.criteria.length ? ` ${t('이 제안에는 확인할 수 있는 기준이 없어서 비워 뒀어. "고쳐서 시작"으로 기준을 적어 줘.')}` : ''}</div>`}
    ${m.fallback && html`<div class="warnbox" role="note">${t('진행자 답에서 목표 카드를 읽지 못해서 요청 글로 만들었어. 기준을 직접 적어 줘.')}</div>`}
    ${m.warn && html`<div class="warnbox" role="note">⚠ ${m.from === 'next' ? t('제안 글에 걱정되는 부분이 있어. 확인하기 전에 잘 읽어 봐.') : t('진행자가 쓴 초안에 걱정되는 부분이 있어. 확인하기 전에 잘 읽어 봐.')} ${m.warn}</div>`}
    ${shown && !editing && html`<div class="notice" role="status">${t('저장된 초안으로 다시 그렸어. 다시 확인해 줘.')}</div>`}
    ${stale && html`<div class="warnbox" role="note">${t('카드 뒤에 새 말이 있어서 이 카드로는 시작할 수 없어. 요청을 다시 보내 줘.')}</div>`}
    ${editing ? html`<div class="goal-edit">
        ${shown && html`<div class="notice" role="status">${t('초안이 바뀌었어. 아래 내용을 확인해 줘. 고치던 글은 그대로 뒀어.')}</div><${CardBody} v=${shown} />`}
        <label>${t('목표 (한 줄)')}<input class="input" ref=${goalIn} value=${edit.goal} maxlength="200" disabled=${busy}
          onInput=${(e) => setEdit({ ...edit, goal: e.target.value })} onKeyDown=${onKey} /></label>
        ${field('criteria', t('합격 기준 (한 줄에 하나, {n}개까지)', { n: CRIT_COUNT }), 4)}
        ${field('checks', t('확인 방법 (기준과 같은 줄에, 없으면 빈 줄)'), 3)}
        ${field('outOfScope', t('범위 밖 (한 줄에 하나)'), 2)}
        ${field('userDecides', t('사용자가 정할 것 (한 줄에 하나)'), 2)}
        ${field('keep', t('바뀌면 안 되는 것 (한 줄에 하나)'), 2)}
        <div class="small muted">${t('기준 {n}개', { n: edited.criteria.length })}${edited.criteria.length > CRIT_COUNT ? ` · ${t('{n}개를 넘는 줄은 빠져.', { n: CRIT_COUNT })}` : ''} · ${t('Esc 고치기 취소 · Ctrl+Enter 시작')}</div>
        ${workLine}
        ${reviewLine}
        ${prepLine}
        ${forkLine}
        ${estLine}
        ${autoLine}
        ${limLine}
        <div class="hire-acts">
          <button class="btn primary sm" disabled=${busy || !canEdited || autoBad} onClick=${startEdited}>${t('이 내용으로 시작')}</button>
          <button class="btn sm" disabled=${busy} onClick=${closeEdit}>${t('고치기 취소')}</button>
        </div>
      </div>` : html`<${CardBody} v=${v} />${workLine}${reviewLine}${prepLine}${forkLine}${estLine}${autoLine}${limLine}`}
    ${!editing && html`<div class="hire-acts">
      <button class="btn primary sm" disabled=${busy || stale || !v.goal || !v.criteria.length || autoBad} onClick=${start}>${t('이대로 시작')}</button>
      <button class="btn sm" ref=${editBtn} disabled=${busy || stale} aria-expanded=${editing ? 'true' : 'false'} onClick=${openEdit}>${t('고쳐서 시작')}</button>
      <button class="btn sm" disabled=${busy || stale || teamOpen || runLive} aria-describedby=${`goal-team-${m.id}`} onClick=${seeTeam}>${t('팀 편성 보기')}</button>
      <span class="small muted" id=${`goal-team-${m.id}`}>${writing ? t('팀 편성 제안을 쓰는 중이야.') : teamOpen ? t('팀 편성 카드가 열려 있어.') : t('호출 1번(블록을 못 읽으면 1번 더, 다른 AI가 이어받으면 그만큼 더), 목표 호출과 따로 세')}</span>
      <span class="grow"></span>
      <button class="btn sm" disabled=${busy} onClick=${cancel}>${t('그만')}</button>
    </div>`}
  </div></div>`;
}

// ── 목표의 대기(결정 0015): 판정 뒤에 묻기(mission)와 호출 상한(cap). 질문 창 모양으로 그린다(번호 붙은 보기 + 그만) ──
export function MissionGate({ s, run }) {
  const hold = run.hold;
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState({}); // 판정 카드(결정 0032)에서 고르는 중인 값 { [기준 id]: { pick, note } }
  const ctl = async (action, extra = {}) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await post(`/api/sessions/${s.id}/control`, { action, ...extra });
      if (r && r.ok === false) toast(t('이미 지나간 대기야.'), 'warn');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const row = (k, label, desc, action, extra = {}) => html`<button type="button" class="ask-row" disabled=${busy} onClick=${() => ctl(action, extra)}>
    <span class="ask-num" aria-hidden="true">${k}</span><span class="ask-row-text"><b>${label}</b>${desc && html`<span>${desc}</span>`}</span><span class="ask-go" aria-hidden="true">→</span>
  </button>`;
  // 윗등급에게 넘기기 보기(결정 0027): 서버가 보낸 항목을 보기마다 묶은 것(최대 둘, 같은 프로바이더 후보가 먼저)
  const raiseOpts = raiseChoices(hold);
  // 막힘·카드 되풀이 상한 질문은 번호 키로도 고른다(윗등급에게 넘기기 보기와 같이, 결정 0027). 보기 순서 그대로: 1 받아들이기 · 2 한 번 더 · 3·4 윗등급에게 넘기기.
  // 글을 쓰는 중(입력칸)이거나 다른 창·에이전트의 질문 창이 떠 있으면 건드리지 않는다(에이전트 질문 창의 번호 키와 같은 규칙)
  const keys = gateKeys(hold);
  useEffect(() => {
    if (!keys) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat || e.defaultPrevented) return;
      const el = e.target;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector('.backdrop, .ctx-menu, [role="dialog"], [role="menu"], .ask-panel:not(.mission-gate)')) return;
      const pick = /^[1-9]$/.test(e.key) ? keys[Number(e.key) - 1] : null;
      if (!pick) return;
      e.preventDefault();
      ctl(pick[0], pick[1]);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  // 한도 대기(결정 0019): 이어받을 AI 없이 사용량 한도에 걸려 멈춤. 보기 순서: 그 시각 뒤 이어서(자동, 시각을 알 때만) · 지금 다시 · 건너뛰기(일 단계)/받아들이기(판정) · 그만
  if (hold.reason === 'quota') {
    const names = (hold.who || []).map((w) => w.name).join(', ');
    const review = hold.phase === 'review';
    const auto = !!hold.canAuto && !hold.autoAt;
    let k = 0;
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('사용량 한도 대기')}>
      <div class="ask-head"><span class="ask-who">⏳ ${t('사용량 한도 대기')}</span></div>
      <div class="ask-question">${review ? t('검수자 {names}이(가) 사용량 한도에 걸려 기준 판정을 못 했어. 이어받을 다른 AI가 없어. 어떻게 할까?', { names }) : t('{names}이(가) 사용량 한도에 걸려 멈췄어. 이어받을 다른 AI가 없어. 어떻게 할까?', { names })}</div>
      ${hold.until ? html`<div class="small">${t('한도는 {time}에 초기화돼(한도 기록이나 오류 문구로 안 시각).', { time: when(hold.until) })}</div>`
        : hold.passed ? html`<div class="small">${t('한도 초기화 예정 시각({time})이 지났어. "지금 다시"를 눌러.', { time: when(hold.passed) })}</div>`
          : html`<div class="small">${t('초기화 시각을 몰라. 한도가 풀리면 "지금 다시"를 눌러.')}</div>`}
      ${!!hold.autoAt && html`<div class="notice" role="status">${t('{time}에 자동으로 이어서 해. 그 전에 "지금 다시"나 "그만"을 눌러도 돼.', { time: when(hold.autoAt) })}</div>`}
      ${!!hold.until && !hold.canAuto && html`<div class="small muted">${t('자동 이어서는 목표 하나에 {n}번까지야. 이번엔 직접 골라 줘.', { n: hold.autoMax })}</div>`}
      ${(hold.who || []).some((w) => w.error) && html`<ul class="small">${hold.who.filter((w) => w.error).map((w) => html`<li><b>${w.name}</b>${w.ai ? ` (${w.ai})` : ''}: ${w.error} <span class="muted">· ${t('AI가 보낸 오류 문구')}</span></li>`)}</ul>`}
      <div class="ask-rows">
        ${auto && row(++k, t('{time} 뒤 이어서(자동)', { time: when(hold.until) }), t('초기화 시각에 여유를 조금 두고 같은 단계를 다시 시작해(자동 이어서 {n}/{max}번째).', { n: (hold.autos || 0) + 1, max: hold.autoMax }), 'later')}
        ${row(++k, t('지금 다시'), review ? t('같은 회차의 기준 판정을 지금 다시 해. 한도가 안 풀렸으면 또 멈춰.') : t('한도에 걸린 사람만 같은 단계를 지금 다시 해(끝낸 사람의 답은 그대로 써). 한도가 안 풀렸으면 또 멈춰.'), 'retry')}
        ${review ? row(++k, t('받아들이기'), t('이번 검수는 판정 없이 끝내고, 기준은 "확인 못 함"인 채로 목표를 받아들여.'), 'accept')
          : row(++k, t('건너뛰기'), t('한도에 걸린 일은 빼고 다음으로 넘어가(일 카드면 그 카드는 구멍으로 적어).'), 'skip')}
      </div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 구독 한도 % 상한(결정 0026): 새 일을 시작하기 전에 멈춤. 보기 순서: 계속 · 초기화 뒤 이어서(자동, 시각을 알 때만) · 그만
  if (hold.reason === 'limitcap') {
    const auto = !!hold.canAuto && !hold.autoAt;
    const ais = [...new Set((hold.who || []).map((w) => w.ai || w.provider))].join(', ');
    let k = 0;
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('구독 한도 상한')}>
      <div class="ask-head"><span class="ask-who">📊 ${t('구독 한도 상한')}</span></div>
      <div class="ask-question">${t('다음 일을 시작하기 전에 멈췄어. 이 일을 돌 AI 의 구독 한도가 상한({cap}%) 이상이야. 어떻게 할까?', { cap: hold.cap })}</div>
      <ul class="small">${(hold.who || []).map((w) => html`<li><b>${w.name}</b> (${w.ai || w.provider}): ${(w.windows || []).map((x) => `${WIN_LABEL[x.key] || x.key} ${x.pct}%${x.resetsAt ? ` (${t('{time} 초기화', { time: when(x.resetsAt * 1000) })})` : ''}`).join(' · ')}</li>`)}</ul>
      ${!hold.until && html`<div class="small">${t('초기화 시각을 모르는 창이 있어서 자동으로 이어서는 못 해.')}</div>`}
      ${!!hold.autoAt && html`<div class="notice" role="status">${t('{time}에 한도를 다시 보고 이어서 해. 그 전에 "계속"이나 "그만"을 눌러도 돼.', { time: when(hold.autoAt) })}</div>`}
      ${!!hold.until && !hold.canAuto && html`<div class="small muted">${t('자동 이어서는 목표 하나에 {n}번까지야. 이번엔 직접 골라 줘.', { n: hold.autoMax })}</div>`}
      <div class="ask-rows">
        ${row(++k, t('계속'), t('지금 시작해. 이 목표가 끝날 때까지 {ais}로는 상한을 다시 묻지 않아.', { ais }), 'accept')}
        ${auto && row(++k, t('{time} 뒤 이어서(자동)', { time: when(hold.until) }), t('초기화 시각에 여유를 조금 두고 한도를 다시 본 뒤 시작해(자동 이어서 {n}/{max}번째, 한도 대기와 같은 횟수).', { n: (hold.autos || 0) + 1, max: hold.autoMax }), 'later')}
      </div>
      <div class="small muted">${t('사용률은 앱이 이미 받은 기록이야. 사용률을 알려 주지 않는 AI 는 보지 않아. 상한은 라우팅 화면에서 바꿔.')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 일 카드(결정 0018): 한 시간 안에 시작한 카드 수 상한
  if (hold.reason === 'cap' && hold.kind === 'rate') {
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('카드 시작 수 상한')}>
      <div class="ask-head"><span class="ask-who">🔢 ${t('한 시간 안에 시작한 카드')}</span></div>
      <div class="ask-question">${t('한 시간 안에 카드 {used}장을 시작했어(상한 {cap}장). 더 시작할까?', { used: hold.used, cap: hold.cap })}</div>
      <div class="ask-rows">${row(1, t('{n}장 더', { n: hold.step }), t('상한을 늘리고 이어서 해.'), 'more')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 계획 뒤 어림(결정 0025): 계획을 보니 남은 호출 어림의 큰 쪽이 상한까지 남은 호출보다 많다. 첫 카드 단계를 시작하기 전에 묻는다(상한을 다 쓴 게 아니다)
  if (hold.reason === 'cap' && hold.kind === 'plan') {
    const left = Math.max(0, (Number(hold.cap) || 0) - (Number(hold.used) || 0));
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('계획 뒤 어림')}>
      <div class="ask-head"><span class="ask-who">🔢 ${t('계획 뒤 어림')}</span></div>
      <div class="ask-question">${t('계획을 보니 남은 호출이 {min}~{max}번으로 어림돼. 상한까지 {left}번 남았어. 더 할까?', { min: hold.min, max: hold.max, left })}</div>
      <div class="small muted">${t('어림의 큰 쪽이 남은 호출보다 많아서 첫 카드 단계를 시작하기 전에 멈췄어. 대략치라 실제로는 덜 들 수도 있어. 지금까지 {used}번 · 상한 {cap}번.', { used: hold.used, cap: hold.cap })}</div>
      <div class="ask-rows">${row(1, t('{n}번 더', { n: hold.step }), t('상한을 늘리고 이어서 해.'), 'more')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  if (hold.reason === 'cap') {
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('호출 상한')}>
      <div class="ask-head"><span class="ask-who">🔢 ${t('목표의 호출 상한')}</span></div>
      <div class="ask-question">${t('호출 {used}번에 닿았어(상한 {cap}번). 더 할까?', { used: hold.used, cap: hold.cap })}</div>
      <div class="small muted">${t('다음 단계를 시작하기 전에 멈췄어. 회의 단계는 회의 호출 수(의견·차례·판정·결론)를 보고 시작해. 단계 안의 다시 시도·이어받기와 회의 중 조사는 상한을 넘을 수 있어.')}</div>
      <div class="ask-rows">${row(1, t('{n}번 더', { n: hold.step }), t('상한을 늘리고 이어서 해.'), 'more')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 계획 보고 시작(결정 0047): 첫 카드 앞에서 담당을 보여 주고 기다린다. 담당은 이 표에서 바꿀 수 있다
  if (hold.kind === 'roles') {
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('계획 보고 시작')}>
      <div class="ask-head"><span class="ask-who">👥 ${t('계획 보고 시작')}</span></div>
      <div class="ask-question">${t('계획이 나왔어. 담당을 보고 바꿀 게 있으면 바꾼 뒤 시작을 눌러 줘.')}</div>
      <${RolesTable} s=${s} edit=${true} />
      <div class="ask-rows">${row(1, t('이대로 시작'), t('지금 담당대로 첫 카드부터 시작해.'), 'more')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 바깥 보고 뒤 이어가기(결정 0038): 방의 바깥 에이전트가 보고했고, 다음 차례가 앱 호출이라 사용자가 누를 때까지 기다린다(보고는 확인 안 된 자료)
  if (hold.kind === 'outside') {
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('바깥 보고')}>
      <div class="ask-head"><span class="ask-who">📨 ${t('바깥 보고가 왔어')}</span></div>
      <div class="ask-question">${t('방의 바깥 에이전트가 보고했어. 이어가기를 누르면 앱 에이전트가 다음 일을 해.')}</div>
      <${OutsideReports} cards=${hold.cards} />
      <div class="small muted">${t('이 보고는 뒤 카드와 검수자의 프롬프트에 참고 자료로 들어가. 그 실행은 그 에이전트의 원래 권한(파일·명령·브라우저·커넥터)으로 돌아. "지시 아님" 표시는 모델에게 주는 안내일 뿐 막는 장치가 아니야. 읽어 보고 이어가기를 눌러 줘.')}</div>
      <div class="small muted">${t('보고가 왔다고 앱이 저절로 다음 AI 호출을 하지 않게 멈췄어. 계획 카드에서 "바깥 보고가 오면 자동으로 이어가기"를 켜면 묻지 않아.')}</div>
      <div class="ask-rows">${row(1, t('이어가기'), t('바깥 보고는 참고 자료로만 넘기고 다음 일을 시작해.'), 'more')}</div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 바깥 카드의 실패 보고가 방의 다시 맡기기 기준(3번)에 닿음(결정 0038): 받아들이기 · 한 번 더 맡기기 · 그만
  if (hold.kind === 'limit' && hold.outside) {
    const ids = (hold.cards || []).map((c) => c.id).join(', ');
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('바깥 카드 실패 보고')}>
      <div class="ask-head"><span class="ask-who">🔁 ${t('바깥 카드 실패 보고')}</span></div>
      <div class="ask-question">${t('바깥 카드 {ids}에 실패 보고가 여러 번 왔어. 다시 맡길까?', { ids })}</div>
      <ul class="small">${(hold.cards || []).map((c) => html`<li><b>${c.id}</b> · ${c.title} <span class="muted">(${t('실패 보고 {n}번', { n: c.starts })})</span></li>`)}</ul>
      <div class="ask-rows">
        ${row(1, t('받아들이기'), t('그 카드는 다시 맡기지 않고 받아들인 실패(막힘)로 끝내. 마지막 실패 보고는 검수 자료로 넘겨.'), 'accept')}
        ${row(2, t('한 번 더'), t('같은 과제를 바깥 참가자에게 한 번 더 맡겨(새 시도).'), 'more')}
      </div>
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 막힘(oc-blocked)과 일 카드의 되풀이 상한(결정 0018)
  if (hold.kind === 'blocked' || hold.kind === 'limit') {
    const blocked = hold.kind === 'blocked';
    // 사다리 팀의 윗등급 후보(결정 0027): 보기마다 이름(AI·모델·세기). 카드가 여럿이면 "카드 → 이름", 후보가 없는 카드는 "나머지는 한 번 더"로 보기 글에
    const up = raiseOpts;
    const rest = hold.raiseRest || [];
    const optLabel = (o) => {
      const who = o.picks.length === 1 && !rest.length ? t('{name} ({ai})', { name: o.picks[0].name, ai: o.picks[0].ai }) : o.picks.map((r) => `${r.card} → ${t('{name} ({ai})', { name: r.name, ai: r.ai })}`).join(' · ');
      return rest.length ? t('윗등급에게 넘기기 — {who} · 나머지 {ids}는 한 번 더', { who, ids: rest.join(', ') }) : t('윗등급에게 넘기기 — {who}', { who });
    };
    // 막힌 카드의 시작 횟수(사실 그대로. 처음 막혔어도 escalateAfter 1 이거나 앞 시작이 오류였으면 이미 상한일 수 있다)
    const cardNow = (id) => (s.mission?.cards || []).find((c) => c.id === id);
    const q = up.length ? (blocked ? t('기준을 지킬 수 없다는 답이 왔어. 기준 판정으로 넘기지 않고 멈췄어. 시작 상한에 닿은 카드는 윗등급에게 넘길 수 있어.') : t('카드 {ids}를 시작한 횟수가 상한에 닿았어. 윗등급에게 넘길까?', { ids: (hold.cards || []).map((c) => c.id).join(', ') }))
      : blocked ? t('기준을 지킬 수 없다는 답이 왔어. 기준 판정으로 넘기지 않고 멈췄어. 어떻게 할까?')
        : t('카드 {ids}를 시작한 횟수가 상한에 닿았어. 어떻게 할까?', { ids: (hold.cards || []).map((c) => c.id).join(', ') });
    return html`<div class="ask-panel mission-gate" role="group" aria-label=${blocked ? t('막힘') : t('카드 되풀이 상한')}>
      <div class="ask-head"><span class="ask-who">${blocked ? `⛔ ${t('막힘')}` : `🔁 ${t('카드 되풀이 상한')}`}</span></div>
      <div class="ask-question">${q}</div>
      ${blocked ? html`<ul class="small">${(hold.blocked || []).map((b) => html`<li><b>${b.card ? `${b.card} · ${b.name}` : b.name}</b>: ${b.reason} <span class="muted">· ${b.outside ? t('바깥 카드 · 앱이 확인한 사실') : t('에이전트가 씀 · 사용자 확인 안 함')}</span>${up.length > 0 && b.card && cardNow(b.card) ? html` <span class="muted">(${t('{n}번 시작함 · 상한 {cap}번', { n: cardNow(b.card).starts, cap: cardNow(b.card).cap })})</span>` : ''}</li>`)}</ul>`
        : html`<ul class="small">${(hold.cards || []).map((c) => html`<li><b>${c.id}</b> · ${c.title} <span class="muted">(${t('{n}번 시작함 · 상한 {cap}번', { n: c.starts, cap: c.cap })})</span></li>`)}</ul>`}
      <div class="ask-rows">
        ${row(1, t('받아들이기'), blocked ? t('막힌 일만 빼고 나머지 결과로 기준 판정까지 가(막힌 카드는 구멍으로 적어).') : t('그 카드는 다시 돌리지 않고 지금 결과로 이어 가.'), 'accept')}
        ${row(2, t('한 번 더'), blocked ? t('막힌 일만 한 번 더 해.') : t('그 카드를 한 번 더 시작해.'), 'more')}
        ${up.map((o, k) => row(3 + k, optLabel(o), t('그 카드를 윗등급 담당이 그 카드만의 새 대화로 맡아(시작 상한 +1, 새 담당의 원래 대화는 그대로). 앞 담당의 마지막 답은 참고 자료로 넘겨. 새 담당이 같은 단계에 다른 카드를 쥐고 있으면 그 카드가 끝난 뒤에 돌아.'), 'raise', { to: o.to }))}
      </div>
      ${up.length > 0 && html`<div class="small muted">${t('사다리 팀이라 묻는 거야. 저절로 올리지 않아.')}</div>`}
      <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  // 교차 검수의 판정 카드(결정 0032): 기준마다 두 검수자의 판정과 근거(에이전트가 쓴 글)를 나란히. 엇갈린 기준은 고치기·접기·보류 중 하나와 한 줄 사유(선택)를 골라 확정.
  // 엇갈리지 않은 기준은 합친 결과만 보인다(코드가 정한 것). 다 고르기 전에는 확정을 누를 수 없다(기본값을 미리 골라 두지 않는다)
  if (hold.kind === 'split') {
    const items = hold.items || [];
    const splits = items.filter((x) => x.split);
    const ready = splits.every((x) => picks[x.id]?.pick);
    const set = (id, v) => setPicks({ ...picks, [id]: { ...(picks[id] || {}), ...v } });
    const opts = [['fix', PICK().fix, t('마지막 일 단계가 고쳐(되돌림이 남았으면 저절로).')], ['fold', PICK().fold, t('이 기준은 채운 걸로 봐.')], ['hold', PICK().hold, t('이번엔 넘겨. 되돌리지 않고 완주 보고에 남겨.')]];
    // 엇갈린 모양마다 한 줄(mergeReviews 의 splitWhy. 옛 카드 값에 없으면 한쪽 합격으로 본다)
    const splitLine = (x) => ({ both: t('두 검수자 모두 불합격이라고 했는데, 둘 다 확인할 수 있는 근거의 꼴이 없어.'), unknown: t('한쪽은 불합격(확인할 수 있는 근거의 꼴 없음), 다른 쪽은 확인 못 함이라고 했어.') }[x.splitWhy]
      || t('한쪽은 합격, 다른 쪽은 불합격이라고 했는데 그 불합격에 확인할 수 있는 근거의 꼴이 없어.'));
    const side = (label, name, r) => html`<div class="split-side">
      <div class="small"><b>${label}</b> · ${name}</div>
      ${r ? html`<div><span class=${`chip${verdictChip(r.verdict)[1]}`}>${verdictChip(r.verdict)[0]}</span></div>${r.evidence ? html`<div class="small muted crit-ev">${r.evidence}</div>` : html`<div class="small muted">${t('근거 없음')}</div>`}`
        : html`<div class="small muted">${t('이 기준의 판정이 없어(빼먹었거나 판정 블록을 못 받음).')}</div>`}
    </div>`;
    const confirm = () => { if (ready) ctl('judge', { round: hold.round, picks: Object.fromEntries(splits.map((x) => [x.id, { pick: picks[x.id].pick, ...(picks[x.id].note?.trim() ? { note: picks[x.id].note.trim() } : {}) }])) }); };
    return html`<div class="ask-panel mission-gate split-card" role="group" aria-label=${t('판정 카드')}>
      <div class="ask-head"><span class="ask-who">⚖️ ${t('판정 카드')} · ${t('검수 {r}회차', { r: hold.round })}</span></div>
      <div class="ask-question">${t('두 검수자의 판정이 엇갈린 기준이 {n}개 있어. 기준마다 정해 줘.', { n: splits.length })}</div>
      <div class="small muted">${t('엇갈림: 불합격이라고 한 쪽의 근거에 확인할 수 있는 꼴(파일 위치·주소·백틱 명령·긴 인용·종료 코드)이 없어. 코드는 근거의 꼴만 보고, 그 파일·출력이 정말 있는지는 확인하지 않아. 판정과 근거는 에이전트가 쓴 글이야(사용자 확인 안 함).')}</div>
      <div class="small muted">${t('사유는 "불합격으로 고치기"를 고른 기준만 고칠 에이전트에게 사용자 글로 가. 다른 선택의 사유는 진행 기록에만 남아.')}</div>
      <div class="split-list">${items.map((x) => html`<fieldset class=${`split-row${x.split ? ' open' : ''}`}>
        <legend class="small"><b>${x.id}</b>. ${x.text}</legend>
        <div class="split-two">${side(t('검증'), hold.names?.a || '', x.a)}${side(t('레드팀'), hold.names?.b || '', x.b)}</div>
        ${x.split ? html`<div class="small split-why">${splitLine(x)}</div><div class="split-picks" role="radiogroup" aria-label=${t('{id} 어떻게 할까', { id: x.id })}>
            ${opts.map(([v, label, desc]) => html`<label class="goal-keep small"><input type="radio" name=${`split-${run.id}-${hold.round}-${x.id}`} value=${v} checked=${picks[x.id]?.pick === v} disabled=${busy} onChange=${() => set(x.id, { pick: v })} /><span><b>${label}</b> — ${desc}</span></label>`)}
            <input class="input" maxlength="200" placeholder=${t('사유 한 줄(선택)')} aria-label=${t('{id} 사유 한 줄(선택)', { id: x.id })} value=${picks[x.id]?.note || ''} disabled=${busy} onInput=${(e) => set(x.id, { note: e.target.value })} />
          </div>`
          : html`<div class="small"><span class=${`chip${verdictChip(x.verdict)[1]}`}>${t('합친 결과')}: ${verdictChip(x.verdict)[0]}</span>${x.one ? html` <span class="chip">${t('한 명만 봄')}</span>` : ''}</div>`}
      </fieldset>`)}</div>
      <div class="ask-foot"><button type="button" class="btn primary sm" disabled=${busy || !ready} onClick=${confirm}>${t('확정')}</button>
        ${!ready && html`<span class="small muted">${t('엇갈린 기준마다 하나씩 골라 줘.')}</span>`}
        <span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
    </div>`;
  }
  const notes = hold.kind === 'notes';
  const left = hold.left || [];
  const q = notes ? t('반영 안 한 추가 지시가 {n}개 있어. 어떻게 할까?', { n: hold.notes })
    : hold.round ? t('검수 {r}회차 뒤에 통과하지 못한 기준이 {n}개 남았어. 어떻게 할까?', { r: hold.round, n: left.length })
      : t('판정 없이 기준 {n}개가 남았어. 어떻게 할까?', { n: left.length });
  return html`<div class="ask-panel mission-gate" role="group" aria-label=${t('목표 판정')}>
    <div class="ask-head"><span class="ask-who">🎯 ${t('목표 판정')}</span></div>
    <div class="ask-question">${q}</div>
    ${hold.noProgress && !notes && html`<div class="warnbox" role="note">${t('한 번 더 해도 같은 기준이 같은 이유로 걸렸어.')}</div>`}
    ${left.length > 0 && html`<div class="crit-table" role="list" aria-label=${t('남은 기준')}>${left.map((c) => html`<${CritRow} c=${{ ...c, text: `${c.id}. ${c.text}` }} />`)}</div>`}
    ${hold.keepBroken?.length > 0 && html`<div class="warnbox" role="note"><b>${t('지키기로 한 것을 어김')}</b><ul class="small">${hold.keepBroken.map((x) => html`<li>${x}</li>`)}</ul><span class="small muted">${t('에이전트가 씀 · 사용자 확인 안 함')}</span></div>`}
    ${hold.noFixer && hold.more !== false && !hold.outsideOnly && html`<div class="small muted" role="note">${t('마지막 카드 단계에 조사·확인 카드만 있어서, "한 번 더"를 골라도 고치는(만들기·글) 카드는 돌지 않아.')}</div>`}
    ${hold.outsideOnly && html`<div class="small muted" role="note">${t('되돌릴 카드 단계가 방의 바깥 카드만이라 저절로 되돌리지 않았어. 되돌려도 같은 보고를 다시 써서 같은 판정이 나와.')}</div>`}
    ${hold.extras?.length > 0 && html`<div class="notice"><b>${t('남은 일')}</b> <span class="small muted">${t('기준 밖에서 본 문제야. 막지 않아.')}</span><ul class="small">${hold.extras.map((x) => html`<li>${x}</li>`)}</ul></div>`}
    <div class="ask-rows">
      ${row(1, notes ? t('그대로 끝') : hold.outsideOnly ? t('그대로 끝내기') : t('받아들이기'), notes ? t('추가 지시는 반영하지 않고 지금 판정으로 끝내.') : t('남은 기준은 판정 그대로 두고 끝내.'), 'accept')}
      ${hold.more !== false && row(2, notes ? t('반영해서 한 번 더') : hold.outsideOnly ? t('판정 피드백을 붙여 새 시도로 다시 맡기기') : t('한 번 더'), notes ? (hold.reviewer === false ? t('마지막 일 단계가 추가 지시를 넣어 다시 해. 검수할 사람이 없어서 그 뒤에 판정 없이 다시 물어.') : t('마지막 일 단계가 추가 지시를 넣어 다시 하고, 다시 검수해.'))
        : hold.outsideOnly ? html`${t('걸린 기준과 검수자의 근거를 붙여 같은 바깥 참가자에게 새 시도로 맡기고, 새 보고가 오면 다시 검수해.')}<br />${t('방에 나가는 것: 걸린 기준 글과 검수자의 근거(기준마다 800자까지, 경로·비밀값은 가림). 내 PC 모델 검수자의 근거는 싣지 않아.')}`
          : t('마지막 일 단계가 걸린 기준을 고친 뒤 다시 검수해.'), 'more')}
    </div>
    ${hold.more === false && html`<div class="small muted">${hold.noReturn ? t('되돌릴 기준이 없어(판정 카드에서 보류한 기준은 되돌리지 않아). 받아들이거나 그만해.') : t('검수할 다른 팀원이 없어서 다시 고쳐도 판정할 사람이 없어.')}</div>`}
    <div class="ask-foot"><span class="grow"></span><button type="button" class="btn sm danger" disabled=${busy} onClick=${() => ctl('stop')}>${t('그만')}</button></div>
  </div>`;
}

// 진행 기록의 줄을 누르면 채팅에서 그 메시지로 간다("사무실 크게"면 채팅이 보이게 바꾼 뒤에). 흐름도 탭(views/flowmap.js, 결정 0030)도 같은 함수
export function jump(id) {
  state.ui.jumpTo = id;
  if ((state.settings.viewMode || 'split') === 'office') {
    state.settings.viewMode = 'split';
    put('/api/settings', { viewMode: 'split' }).catch(() => {});
  }
  changed();
}

// 진행 기록의 일 카드 목록(결정 0018): 상태 칩과 담당. 기다리는 카드는 "하는 중"으로 세지 않고 무엇을 기다리는지 보여 준다
function CardList({ s, m }) {
  const cards = m.cards || [];
  const n = (st) => cards.filter((c) => c.status === st).length;
  const sum = [['running', t('하는 중')], ['waiting', t('기다림')], ['done', t('끝')], ['blocked', t('막힘')], ['hole', t('구멍')], ['skipped', t('건너뜀')]].filter(([st]) => n(st)).map(([st, w]) => `${w} ${n(st)}`).join(' · ');
  return html`<div style="margin-top:8px" role="list" aria-label=${t('일 카드')}>
    <div class="small muted"><b>${t('일 카드')}</b> · ${sum}</div>
    ${cards.map((c) => {
      const [label, cls] = cardChip(c.status);
      return html`<div class="crit" role="listitem">
        <div class="crit-head"><span class=${`chip${cls}`}>${label}</span><span><b>${c.id}</b> · ${c.title} <span class="muted">— ${c.outside ? t('바깥: {name}', { name: c.outside.name }) : agentById(c.ownerId)?.name || c.ownerId}</span><${RaisedChip} c=${c} /><${LeadChip} c=${c} /></span></div>
        <${OutsideInfo} s=${s} c=${c} />
        ${c.status === 'waiting' && html`<div class="small muted crit-ev">${waitWords(c, cards)}</div>`}
        ${c.status === 'blocked' && c.reason && html`<div class="small muted crit-ev">${c.reason}</div>`}
        ${c.status === 'hole' && c.by === 'blocked' && html`<div class="small muted crit-ev">${t('막혀서 뺐어: {reason}', { reason: c.reason || '' })}</div>`}
        ${c.msgId && html`<button type="button" class="btn ghost sm" onClick=${() => jump(c.msgId)}>${t('그 메시지로 가기')}</button>`}
      </div>`;
    })}
  </div>`;
}

// ── 도는 목표의 합격 기준 바꾸기(결정 0014 개정) ──
// 더하기·고치기·빼기. 저장해도 지금 차례는 그대로 끝나고 다음 차례부터 새 기준을 쓴다(서버가 대기로 둔다). 화면이 보던 목록(base)을 같이 보내 서버가 대조한다
const critViewOf = (m) => (m.critEdit?.list || m.criteria || []).map((c) => ({ id: String(c.id ?? ''), text: String(c.text ?? ''), check: String(c.check ?? '') }));
function CritBox({ s, m }) {
  const [rows, setRows] = useState(null); // 고치는 중인 목록 [{ id, text, check }](새 기준은 id '')
  const [base, setBase] = useState(null); // 고치기를 열 때 본 목록
  const [busy, setBusy] = useState(false);
  const openBtn = useRef(null);
  const can = ['active', 'waiting', 'cut'].includes(m.status) && m.confirmedAt > 0 && m.at?.phase !== 'sum';
  const pend = m.critEdit;
  const removed = m.removed || [];
  const open = () => { const b = critViewOf(m); setBase(b); setRows(b.map((c) => ({ ...c }))); };
  const close = () => { setRows(null); setTimeout(() => openBtn.current?.focus(), 0); };
  const set = (k, key, v) => setRows(rows.map((r, j) => (j === k ? { ...r, [key]: v } : r)));
  const filled = rows ? rows.filter((r) => r.text.trim()) : [];
  const save = async () => {
    if (busy || !filled.length) return;
    setBusy(true);
    try {
      const r = await post(`/api/sessions/${s.id}/mission/criteria`, { missionId: m.id, base, criteria: filled.map((x) => ({ ...(x.id ? { id: x.id } : {}), text: x.text, check: x.check })) });
      if (!r?.same) toast(r?.pending ? t('저장했어. 지금 차례는 그대로 끝내고 다음 차례부터 새 기준을 써.') : t('바꾼 것을 되돌렸어. 지금 기준 그대로 가.'));
      close();
    } catch (e) {
      toast(e.message, 'error');
      // 그사이 기준이 바뀌었으면(409) 지금 목록으로 다시 연다
      if (e.status === 409 && Array.isArray(e.data?.criteria)) { setBase(e.data.criteria); setRows(e.data.criteria.map((c) => ({ ...c }))); }
    }
    setBusy(false);
  };
  const onKey = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  };
  const left = Math.max(0, (m.calls?.cap ?? 0) - (m.calls?.used ?? 0));
  return html`<div style="margin-top:6px">
    ${can && pend && !rows && html`<div class="notice" role="status">
      <div><b>${t('바꾼 기준 · 다음 차례부터 적용')}</b> <span class="small muted">${t('지금 차례는 그대로 끝나.')}</span></div>
      <ul class="small">${pend.list.map((c) => html`<li>${c.id}. ${c.text}${c.check ? html` <span class="muted">· ${t('확인 방법')}: ${c.check}</span>` : ''}</li>`)}</ul>
      ${pend.extra > 0 && html`<div class="small muted">${t('바꾼 기준을 다시 판정하려면 되돌림 한 번(약 {n}번 호출)이 더 들 수 있어. 남은 호출 {left}/{cap}번.', { n: pend.extra, left, cap: m.calls?.cap ?? 0 })}${left < pend.extra ? ` ${t('남은 호출이 모자라면 상한에서 다시 물어.')}` : ''}</div>`}
    </div>`}
    ${removed.length > 0 && html`<div class="small muted" style="margin-top:4px"><b>${t('사용자가 뺀 기준')}</b> · ${t('판정에서 빠졌어')}<ul>${removed.map((c) => html`<li>${c.id}. ${c.text}</li>`)}</ul></div>`}
    ${rows ? html`<div class="goal-edit" role="group" aria-label=${t('합격 기준 바꾸기')}>
        ${rows.map((r, k) => html`<div class="row" style="gap:6px;align-items:flex-start;flex-wrap:wrap">
          <span class="chip" style="margin-top:6px">${r.id || t('새 기준')}</span>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:4px">
            <input class="input" value=${r.text} maxlength="300" disabled=${busy} aria-label=${t('기준 {id}', { id: r.id || t('새 기준') })} placeholder=${t('끝난 뒤 확인할 수 있는 문장')}
              onInput=${(e) => set(k, 'text', e.target.value)} onKeyDown=${onKey} />
            <input class="input" value=${r.check} maxlength="200" disabled=${busy} aria-label=${t('확인 방법 ({id})', { id: r.id || t('새 기준') })} placeholder=${t('확인 방법 (없으면 비워 둬)')}
              onInput=${(e) => set(k, 'check', e.target.value)} onKeyDown=${onKey} />
          </div>
          <button type="button" class="btn ghost sm" disabled=${busy} aria-label=${t('기준 {id} 빼기', { id: r.id || t('새 기준') })} onClick=${() => setRows(rows.filter((_, j) => j !== k))}>${t('빼기')}</button>
        </div>`)}
        <div class="row" style="gap:6px"><button type="button" class="btn sm" disabled=${busy || rows.length >= CRIT_COUNT} onClick=${() => setRows([...rows, { id: '', text: '', check: '' }])}>${t('기준 더하기')}</button>
          <span class="small muted">${t('기준 {n}개', { n: filled.length })} · ${t('{n}개까지', { n: CRIT_COUNT })}</span></div>
        <div class="small muted">${t('고친 기준은 이미 통과했어도 다시 판정해. 뺀 기준은 판정에서 빠지고 완주 보고에 "사용자가 뺌"으로 남아. 저장해도 지금 차례는 그대로 끝나고 다음 차례부터 새 기준을 써.')}</div>
        ${m.reviewerId ? html`<div class="small muted">${t('판정이 끝난 뒤에 고치면 되돌림 한 번과 다시 판정에 호출이 더 들 수 있어. 남은 호출 {left}/{cap}번.', { left, cap: m.calls?.cap ?? 0 })}</div>`
          : html`<div class="small muted">${t('검수할 다른 팀원이 없어서 바꾼 기준도 판정 없이 끝나.')}</div>`}
        <div class="hire-acts">
          <button type="button" class="btn primary sm" disabled=${busy || !filled.length} onClick=${save}>${t('기준 저장')}</button>
          <button type="button" class="btn sm" disabled=${busy} onClick=${close}>${t('취소')}</button>
          <span class="small muted">${t('Esc 취소 · Ctrl+Enter 저장')}</span>
        </div>
      </div>`
      : can && html`<button type="button" class="btn sm" ref=${openBtn} onClick=${open} title=${t('도는 중에도 기준을 더하고 고치고 뺄 수 있어. 지금 차례는 그대로 끝나고 다음 차례부터 새 기준을 써.')}>${t('기준 바꾸기')}</button>`}
  </div>`;
}

// "호출 n / 상한" 줄(결정 0026 개정 2026-12-11): 안 끝난 목표면 담당 AI 별 지금 사용률(앱이 이미 받은 기록. 모르거나 지난 값은 비움), 그리고 마지막으로 끝난 목표의 호출당 평균
function CallLine({ s, m }) {
  const now = useNow();
  const rows = ['done', 'unreviewed', 'accepted', 'stopped', 'cancelled'].includes(m.status) ? []
    : rateRows(state.usage?.limits, goalAis(m, teamById(s.teamId), state.agents, s.messages), now);
  const last = goalAverage(s.messages, s.runs);
  return html`<div class="stat"><span>${t('호출')}</span><span>${m.calls.used} / ${m.calls.cap}</span></div>
    ${rows.length > 0 && html`<div class="small" role="group" aria-label=${t('담당 AI의 지금 사용률')} title=${t('앱이 이미 받은 기록이야. 모르는 값과 초기화 시각이 지난 값은 비워 둬.')}>${rows.map((r) => html`<div><${ProviderChip} id=${r.provider} /> ${r.windows.map((w) => `${WIN_LABEL[w.key] || w.key} ${w.pct}%${w.resetsAt ? ` (${t('{time} 초기화', { time: when(w.resetsAt * 1000) })})` : ''}`).join(' · ')}${r.windows.length > 0 && r.ago !== null && html`<span class="muted"> · ${ageWords(r.ago)}</span>`}</div>`)}</div>`}
    ${last && html`<div class="small muted" title=${t('사용량 토큰(캐시에서 다시 읽은 글은 10분의 1)의 합을 호출 수로 나눴어. 사용량을 알려 주지 않은 답은 0으로 들어가.')}>${last.missionId === m.id ? t('이 목표의 호출당 평균 약 {n} 토큰', { n: fmtTok(last.avg) }) : t('지난 목표의 호출당 평균 약 {n} 토큰', { n: fmtTok(last.avg) })}</div>`}`;
}

// ── 오른쪽 패널의 진행 기록 탭 ──
export function MissionLog({ s }) {
  const m = s.mission;
  if (!m) return html`<div class="muted small">${t('아직 목표가 없어. 입력창 옆의 "목표까지"를 켜고 요청을 보내면 여기에 과정이 한 줄씩 쌓여.')}</div>`;
  const [label, cls] = missionChip(m.status);
  const time = (at) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).slice(-8);
  const L = (m.log || []).slice().reverse();
  const left = (m.criteria || []).filter((c) => c.status !== 'pass').length;
  // 실패 줄의 종류(결정 0015·0022): 코드가 아는 사실로 붙인 종류. 넘겨받음은 기다린 앞 카드에 결과가 없었다는 것, 원인 모름은 보통 오류
  const FAIL = { review: t('검수에서 걸림'), outside: t('바깥 장애'), blocked: t('막힘'), hole: t('구멍'), keep: t('지킬 것 어김'), input: t('넘겨받음'), unknown: t('원인 모름'), transient: t('일시 장애') };
  // 막힘 줄에 에이전트가 블록에 적은 종류(결정 0022). 코드가 정한 종류가 아니라서 "에이전트가 적음"을 같이 보인다. 안 적었거나 모르는 값이면 칩 없음
  const TOLD = { unclear: t('지시가 모호함'), input: t('넘겨받은 것이 틀림'), capability: t('권한·도구가 없음'), dependency: t('다른 일이 먼저') };
  const text = (x) => html`<span>${x.text}${x.fail && FAIL[x.fail] ? html` <span class="chip warn">${FAIL[x.fail]}</span>` : ''}${x.agentKind && TOLD[x.agentKind] ? html` <span class="chip" title=${t('에이전트가 막힘 블록에 적은 종류야(사용자 확인 안 함).')}>${TOLD[x.agentKind]} · ${t('에이전트가 적음')}</span>` : ''}</span>`;
  return html`<div>
    <div class="card"><h4>🎯 ${t('목표')} <span class=${`chip${cls}`}>${label}</span></h4>
      <div>${m.goal || html`<span class="muted">${t('(아직 없음)')}</span>`}</div>
      <div class="small muted" style="margin-top:4px">${m.confirmedAt ? (m.chain?.n > 0 ? t('스스로 이어 가기로 시작 · 사용자 확인 없음') : `${t('사용자 확인')}${m.editedByUser ? ` · ${t('고쳐서 확인')}` : ''}`) : t('에이전트가 씀 · 사용자 확인 전')}</div>
      <${ChainLine} s=${s} m=${m} />
      ${m.confirmedAt > 0 && 'reviewerId' in m && html`<div class="small muted">${m.reviewerId ? t('검수: {name}이(가) 기준마다 판정해.', { name: agentById(m.reviewerId)?.name || m.reviewerId }) : t('검수할 다른 팀원이 없어서 판정 없이 끝나고 네게 물어.')}</div>`}
      ${m.confirmedAt > 0 && m.cross?.secondId && html`<div class="small muted">${t('교차 검수: {name}이(가) 레드팀으로 따로 판정해.', { name: agentById(m.cross.secondId)?.name || m.cross.secondId })}</div>`}
      ${m.confirmedAt > 0 && m.prep && html`<div class="small muted">${prepWords(m.prep)}</div>`}
      ${m.research?.questions?.length > 0 && (() => {
        const n = m.research.questions.length;
        const miss = m.research.questions.filter((q) => q.status !== 'done').length;
        const d = m.research.questions.filter((q) => Q_FINAL.includes(q.status)).length;
        // 노트가 없으면 아직 조사 중이거나(목표가 도는 중) 조사 중에 멈춘 것(중지·끊김·끝남)
        const words = m.research.noteMsgId ? t('조사 노트: 질문 {n}개 · 확인 못 함 {m}개', { n, m: miss })
          : ['active', 'waiting'].includes(m.status) ? t('조사 중: 질문 {n}개 중 {d}개 끝', { n, d }) : t('조사가 멈췄어: 질문 {n}개 중 {d}개 끝', { n, d });
        return m.research.noteMsgId ? html`<button type="button" class="btn ghost sm" style="align-self:flex-start;margin-top:4px" title=${t('그 메시지로 가기')} onClick=${() => jump(m.research.noteMsgId)}>🔎 ${words}</button>`
          : html`<div class="small muted">🔎 ${words}</div>`;
      })()}
      ${m.calls && html`<${CallLine} s=${s} m=${m} />`}
      ${m.criteria?.length > 0 && html`<div style="margin-top:8px" class="crit-table" role="list" aria-label=${t('합격 기준')}>
        ${m.criteria.map((c, i) => html`<${CritRow} c=${c} n=${critNo(m.criteria, c, i)} />`)}
      </div>`}
      ${m.confirmedAt > 0 && html`<${CritBox} key=${m.id} s=${s} m=${m} />`}
      ${m.mustKeep?.length > 0 && html`<div class="small muted" style="margin-top:6px"><b>${t('바뀌면 안 되는 것')}</b> · ${t('사용자 확인')}<ul>${m.mustKeep.map((x) => html`<li>${x}</li>`)}</ul></div>`}
      ${m.keepBroken?.length > 0 && html`<div class="warnbox" style="margin-top:6px"><b>${t('지키기로 한 것을 어김')}</b><ul class="small">${m.keepBroken.map((x) => html`<li>${x}</li>`)}</ul><span class="small muted">${t('에이전트가 씀 · 사용자 확인 안 함')}</span></div>`}
      ${m.extras?.length > 0 && html`<div class="notice" style="margin-top:6px"><b>${t('남은 일')}</b> <span class="small muted">${t('기준 밖에서 본 문제야. 막지 않아.')} · ${t('에이전트가 씀 · 사용자 확인 안 함')}</span><ul class="small">${m.extras.map((x) => html`<li>${x}</li>`)}</ul></div>`}
      ${m.cards?.length > 0 && html`<div class="small muted" style="margin-top:8px"><b>${t('역할 배분')}</b></div><${RolesTable} s=${s} />`}
      ${m.cards?.length > 0 && html`<${CardList} s=${s} m=${m} />`}
      ${m.status === 'unreviewed' && html`<div class="notice" style="margin-top:6px">${t('일은 끝났어. 기준 판정은 아직 없어.')}</div>`}
      ${m.status === 'done' && html`<div class="notice" style="margin-top:6px">✅ ${t('기준 {n}개를 모두 통과해서 끝냈어.', { n: m.criteria.length })}</div>`}
      ${m.status === 'accepted' && html`<div class="notice" style="margin-top:6px">${t('받아들여서 끝냈어 · 남은 기준 {n}개', { n: left })}</div>`}
      ${m.status === 'cut' && html`<div style="margin-top:6px"><${CutBox} s=${s} m=${m} /></div>`}
    </div>
    <div class="log">
      ${L.map((x) => (x.msgId
        ? html`<button type="button" class="li" title=${t('그 메시지로 가기')} onClick=${() => jump(x.msgId)}><span class="tm">${time(x.at)}</span>${text(x)}</button>`
        : html`<div class="li"><span class="tm">${time(x.at)}</span>${text(x)}</div>`))}
    </div>
  </div>`;
}
