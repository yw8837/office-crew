// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 폰 비서에게 맡기기(결정 0059) 시험의 앱 띄우기: 가짜 노션(메모리)을 우체통에 연결하고, 비서 노릇을 하는 데 쓰는 도우미를 돌려준다
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, addMockTeam } from './helpers.js';
import { fakeNotion, TOKEN, PAGE } from './fake-notion.js';

const apps = [];
after(async () => { for (const t of apps) { try { await t.close(); } catch { /* 윈도우 파일 잠금 */ } } });

export async function boot({ n = fakeNotion(), home = null, first = true } = {}) {
  const t = await startTestApp({ mailFetch: n.fn, home });
  apps.push(t);
  const desk = t.app.mailbox.desk;
  Object.assign(desk, { pollMs: 15, slowMs: 15 });
  const quick = () => { t.app.mailbox.start(); desk.start(); };
  if (first) {
    await addMockTeam(t.api);
    quick();
    const r = await t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE });
    assert.equal(r.status, 200, r.text);
  }
  const hire = async (model = 'pickle') => { const r = await t.api('POST', '/api/mailbox/assistants', { model }); assert.equal(r.status, 200, r.text); return r.json.agent; };
  const talk = async (agentId, text, extra = {}) => {
    const s = (await t.api('POST', '/api/sessions', { agentId, ...extra })).json;
    assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text })).status, 200);
    return s.id;
  };
  const sess = (id) => t.app.store.getSession(id);
  const reply = (id, agentId) => sess(id).messages.findLast((m) => m.role === 'agent' && (!agentId || m.agentId === agentId));
  const row = (k = 0) => t.waitFor(() => n.asks()[k], 15000, `부탁 ${k + 1}번째 줄`);
  // 끝났거나, 오류로 사용자의 결정(다시·건너뛰기·그만)을 기다린다
  const ended = (id) => t.waitFor(() => (!t.app.orch.ctx.has(id) || t.app.orch.ctx.get(id).run?.status === 'waiting') && reply(id), 15000, '실행 끝');
  const block = (id) => reply(id)?.blocks.find((b) => b.kind === 'tool');
  const shows = (id, name) => t.waitFor(() => block(id)?.name === name, 15000, name);
  return { t, n, desk, hire, talk, sess, reply, row, ended, block, shows, quick };
}
// 표의 상태 이름(한국어)
export const DOING = '하는 중', DONE = '끝', FAILED = '못 함', CANCEL = '취소';
