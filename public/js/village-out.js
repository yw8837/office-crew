// 마을 밖에 두기(결정 0048): 설정의 villageOut(에이전트 id 목록)을 읽고 바꾼다. 우클릭 메뉴·에이전트 편집·마을 구석 목록이 같이 쓴다
import { state, changed, toast } from './state.js';
import { put } from './api.js';
import { t } from './i18n/index.js';

export const isOut = (id) => (state.settings.villageOut || []).includes(id);

export async function setOut(id, on) {
  const cur = state.settings.villageOut || [];
  const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
  try {
    state.settings = await put('/api/settings', { villageOut: next });
    changed();
  } catch (e) { toast(t('마을 밖 설정을 바꾸지 못했어: {msg}', { msg: e.message }), 'error'); }
}
