// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 마을 밖에 두기(결정 0048): 설정의 villageOut(에이전트 id 목록)을 읽고 바꾼다. 우클릭 메뉴·에이전트 편집·마을 구석 목록이 같이 쓴다
import { state, changed, toast } from './state.js';
import { get, post } from './api.js';
import { t } from './i18n/index.js';

// 손으로 고쳐 목록이 아니게 된 값은 빈 목록으로 본다(문자열이면 부분 일치가 나지 않게)
const outList = () => (Array.isArray(state.settings.villageOut) ? state.settings.villageOut : []);
export const isOut = (id) => outList().includes(id);

// 화면 상태를 먼저 바꾸고(연달아 바꿔도 앞의 것이 사라지지 않게) 서버에는 한 명만 더하거나 뺀다. 바뀐 목록은 settings 이벤트로 온다.
// 실패하면 서버의 지금 설정으로 되돌린다. 성공하면 true
export async function setOut(id, on) {
  const cur = outList();
  state.settings = { ...state.settings, villageOut: on ? [...cur.filter((x) => x !== id), id] : cur.filter((x) => x !== id) };
  changed();
  try {
    await post('/api/village-out', { id, out: !!on });
    return true;
  } catch (e) {
    toast(t('마을 밖 설정을 바꾸지 못했어: {msg}', { msg: e.message }), 'error');
    try { state.settings = await get('/api/settings'); changed(); } catch { /* 연결이 끊겼으면 다음 settings 이벤트에 맞춰진다 */ }
    return false;
  }
}
