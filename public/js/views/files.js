// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 폴더 파일 보기(결정 0051): 세션 오른쪽 패널의 "파일" 탭. 그 세션의 작업 폴더를 트리로 보고, 파일을 누르면 아래에 미리보기(읽기 전용).
// 마크다운은 앱의 안전한 마크다운(markdown.js)으로, 코드·글은 그대로, 그림은 img 로만(svg 도 img 라 스크립트가 돌지 않는다).
// 비밀로 보이는 파일은 내용을 보여 주지 않고, 바이너리는 "미리보기 없음". 폴더는 누를 때 읽는다(.git·node_modules 는 "접어 둠" 표시)
import { useEffect, useState } from 'preact/hooks';
import { html, Icon } from '../ui.js';
import { get, fileUrl } from '../api.js';
import { renderMarkdown } from '../markdown.js';
const MD_MAX = 64 * 1024; // 이보다 긴 마크다운은 그리지 않고 글 그대로(서버도 같은 상한으로 text 로 준다, 결정 0051)
import { t } from '../i18n/index.js';

const kb = (n = 0) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
const q = (p) => encodeURIComponent(p);
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

export function FilesTab({ s }) {
  const [dirs, setDirs] = useState({}); // 경로 → { items, more } | { error }
  const [open, setOpen] = useState({}); // 펼친 폴더
  const [root, setRoot] = useState(null); // 맨 위 응답(최근 바꾼 파일, 폴더 없음)
  const [sel, setSel] = useState('');
  const [pv, setPv] = useState(null); // 미리보기 | { error } | { loading }
  const [n, setN] = useState(0); // 새로고침
  const load = async (p) => {
    try {
      const r = await get(`/api/sessions/${s.id}/files?path=${q(p)}`);
      if (!p) setRoot(r);
      setDirs((d) => ({ ...d, [p]: r }));
    } catch (e) { setDirs((d) => ({ ...d, [p]: { error: e.message } })); }
  };
  useEffect(() => { setDirs({}); setRoot(null); setSel(''); setPv(null); setOpen({}); load(''); }, [s.id]);
  useEffect(() => { if (n) { setDirs({}); load(''); for (const p of Object.keys(open)) if (open[p]) load(p); } }, [n]);
  const toggle = (p) => { const on = !open[p]; setOpen((o) => ({ ...o, [p]: on })); if (on && !dirs[p]) load(p); };
  const pick = async (p) => {
    setSel(p);
    setPv({ loading: true, path: p });
    try { setPv(await get(`/api/sessions/${s.id}/files/preview?path=${q(p)}`)); } catch (e) { setPv({ error: e.message, path: p }); }
  };

  const rows = (p, depth) => {
    const d = dirs[p];
    if (!d) return html`<div class="ftree-note muted small" style=${`padding-left:${depth * 14 + 8}px`}>${t('읽는 중…')}</div>`;
    if (d.error) return html`<div class="ftree-note small err" style=${`padding-left:${depth * 14 + 8}px`}>${d.error}</div>`;
    return html`${d.items.map((it) => {
      const fp = join(p, it.name);
      const pad = `padding-left:${depth * 14 + 6}px`;
      if (it.outside) return html`<div class="ftree-row off" style=${pad} title=${t('작업 폴더 밖을 가리키는 링크라 열 수 없어.')}><${Icon} name="folder" size=${14} /><span class="ftree-nm">${it.name}</span><span class="ftree-tag">${t('밖 링크')}</span></div>`;
      if (it.dir) {
        return html`<button type="button" class="ftree-row" style=${pad} aria-expanded=${open[fp] ? 'true' : 'false'} onClick=${() => toggle(fp)}>
          <${Icon} name=${open[fp] ? 'down' : 'folder'} size=${14} /><span class="ftree-nm">${it.name}</span>${it.folded && html`<span class="ftree-tag">${t('접어 둠')}</span>`}
        </button>${open[fp] && rows(fp, depth + 1)}`;
      }
      return html`<button type="button" class=${`ftree-row${sel === fp ? ' on' : ''}`} style=${pad} aria-pressed=${sel === fp ? 'true' : 'false'} onClick=${() => pick(fp)}>
        <${Icon} name=${it.secret ? 'alert' : /\.(png|jpe?g|gif|webp|svg)$/i.test(it.name) ? 'image' : 'file'} size=${14} /><span class="ftree-nm">${it.name}</span>
        ${it.secret ? html`<span class="ftree-tag">${t('비밀')}</span>` : html`<span class="ftree-sz">${kb(it.size)}</span>`}
      </button>`;
    })}${(d.more > 0 || d.over) && html`<div class="ftree-note muted small" style=${`padding-left:${depth * 14 + 8}px`}>${(d.over ? t('…그 밖에 {n}개 이상(목록 상한)', { n: d.more }) : t('…그 밖에 {n}개(목록 상한)', { n: d.more }))}</div>`}`;
  };

  const recent = root?.recent;
  return html`<div class="files-tab">
    <div class="files-head">
      <span class="small muted files-cwd" title=${s.cwd || s.cwdResolved || ''}>${t('작업 폴더(읽기 전용)')}</span>
      <button type="button" class="icon-btn" title=${t('새로고침')} aria-label=${t('새로고침')} onClick=${() => setN((x) => x + 1)}><${Icon} name="refresh" size=${15} /></button>
    </div>
    ${recent?.list?.length > 0 && html`<div class="card files-recent"><h4>${t('최근 에이전트가 바꾼 파일')}</h4>
      <div class="small muted">${t('마지막 목표 보고에서 git 이 알려 준 목록이야.')}</div>
      ${recent.list.map((x) => (x.open
        ? html`<button type="button" class=${`ftree-row${sel === x.path ? ' on' : ''}`} onClick=${() => pick(x.path)}><${Icon} name="file" size=${14} /><span class="ftree-nm">${x.path}</span></button>`
        : html`<div class="ftree-row off" title=${t('지금은 작업 폴더에서 열 수 없어(지워졌거나 다른 폴더 기준 경로).')}><${Icon} name="file" size=${14} /><span class="ftree-nm">${x.path}</span></div>`))}
      ${recent.more > 0 && html`<div class="small muted">${t('…그 밖에 {n}개', { n: recent.more })}</div>`}
    </div>`}
    ${root?.missing ? html`<div class="muted small">${t('작업 폴더가 아직 없어. 에이전트가 처음 일할 때 만들어져.')}</div>`
      : html`<div class="ftree" role="group" aria-label=${t('작업 폴더 파일')}>${rows('', 0)}${dirs['']?.items?.length === 0 && html`<div class="muted small">${t('빈 폴더야.')}</div>`}</div>`}
    ${pv && html`<${Preview} sid=${s.id} pv=${pv} />`}
  </div>`;
}

function Preview({ sid, pv }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [pv.path]);
  const head = html`<div class="files-pv-head"><b class="ftree-nm" title=${pv.path}>${pv.path}</b>${pv.size !== undefined && html`<span class="small muted">${kb(pv.size)}</span>`}</div>`;
  let body;
  if (pv.loading) body = html`<div class="muted small">${t('읽는 중…')}</div>`;
  else if (pv.error) body = html`<div class="small err">${pv.error}</div>`;
  else if (pv.kind === 'secret') body = html`<div class="small muted">${t('비밀값이 든 파일로 보여서 내용을 보여 주지 않아. 필요하면 탐색기에서 직접 열어.')}</div>`;
  else if (pv.kind === 'binary') body = html`<div class="small muted">${t('미리보기 없음(글이나 그림이 아닌 파일).')}</div>`;
  else if (pv.kind === 'empty') body = html`<div class="small muted">${t('빈 파일이야.')}</div>`;
  else if (pv.kind === 'image') {
    body = pv.tooBig ? html`<div class="small muted">${t('그림이 너무 커서 미리 보지 않아.')}</div>`
      : broken ? html`<div class="small muted">${t('그림을 읽지 못했어.')}</div>`
        : html`<img class="files-img" src=${fileUrl(sid, pv.path)} alt=${pv.name} onError=${() => setBroken(true)} />`;
  } else if (pv.kind === 'markdown' && (pv.text || '').length <= MD_MAX) body = html`<div class="md files-md" dangerouslySetInnerHTML=${{ __html: renderMarkdown(pv.text || '') }}></div>`;
  else body = html`<pre class="files-code">${pv.text || ''}</pre>`;
  return html`<div class="card files-pv" aria-live="polite">${head}
    ${pv.truncated && html`<div class="small muted">${t('파일이 커서 앞부분({n})만 보여 줘.', { n: kb(new TextEncoder().encode(pv.text || '').length) })}</div>`}
    ${body}
  </div>`;
}
