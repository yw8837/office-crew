// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 폰 비서(결정 0059): 피클·뮤즈처럼 폰에 있는 AI 비서를 팀원으로 쓴다. 앱이 비서를 직접 부르지 않는다.
// 앱은 사용자의 노션 표(오피스 크루 부탁함)에 부탁을 적고, 비서가 자기 앱에서 그 표를 보고 답을 적으면 읽어 온다(server/assistant-desk.js).
// direct: 사용자가 그 에이전트를 직접 골랐을 때만 돈다. 자동 라우팅·한도 이어받기·층 표·팀 초안·회의·목표 진행자에는 들어가지 않는다
import { makeHandle } from './util.js';
import { tr } from '../i18n.js';

export const ASSISTANT = 'assistant';
// 이 에이전트가 폰 비서로 도는가(자동 라우팅으로 바꾼 에이전트는 아니다)
export const isAssistant = (a) => !!a && a.routing !== 'auto' && a.provider === ASSISTANT;

// 고를 수 있는 비서. 그 밖의 비서는 이름을 직접 적는다(모델 칸)
export const KNOWN = () => ({ pickle: tr('피클'), muse: tr('뮤즈'), dots: tr('챗GPT 닷츠') });
// 적은 이름 다듬기: 노션의 선택 칸 이름에는 쉼표를 못 쓴다
export const cleanName = (s) => [...String(s ?? '').replace(/[\s,，]+/g, ' ').trim()].slice(0, 40).join('').trim();

export default {
  id: ASSISTANT, get label() { return tr('폰 비서 (노션)'); }, get sub() { return tr('피클·뮤즈 같은 폰의 AI 비서에게 노션 표로 부탁하고 답을 받아'); }, kind: 'desk', color: '#db2777',
  efforts: [],
  // tools: 비서는 자기 앱의 도구(예약·메일 등)를 쓴다. 앱이 잠글 수 없으니 저절로 시작한 우체통 일(결정 0058)을 맡지 못한다
  caps: { images: false, steer: false, resume: false, tools: true, connectors: false, permissions: false, quiet: true, direct: true },
  login: null,

  async detect(settings, { desk = null } = {}) {
    const on = !!desk?.connected();
    return { installed: true, version: '', loggedIn: on, account: '', note: on ? '' : tr('더 보기 → 우체통에서 노션을 연결하면 쓸 수 있어.') };
  },

  async models(settings, { desk = null } = {}) {
    return Object.entries(desk?.labels() || KNOWN()).map(([id, label]) => ({ id, label }));
  },

  run({ desk, ...ask }, emit) {
    if (desk) return desk.ask(ask, emit);
    const h = makeHandle();
    h.resolve({ text: '', error: tr('노션 우체통이 연결돼 있지 않아.') });
    return { done: h.done, stop() {} };
  },
};
