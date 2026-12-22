// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 저장공간: 데이터 폴더 용량 보기 + 확인 후 정리(안 쓰는 첨부, 주인 없는 작업 폴더, 오래된 세션)
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './i18n.js';
import { importedImageIds } from './handoff.js';

async function dirSize(dir) {
  let bytes = 0, count = 0;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return { bytes, count }; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = await dirSize(p); bytes += r.bytes; count += r.count; }
    else { try { bytes += (await fs.promises.stat(p)).size; count++; } catch { /* 사라짐 */ } }
  }
  return { bytes, count };
}

// 세션 파일 안에서 참조되는 첨부 id 모으기(본문을 메모리에 올리지 않고 문자열 검색)
async function referencedUploads(dirs) {
  const ids = new Set();
  for (const f of await fs.promises.readdir(dirs.sessions)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    try {
      const text = await fs.promises.readFile(path.join(dirs.sessions, f), 'utf8');
      for (const m of text.matchAll(/"id":"(up-[a-z0-9]+)"/g)) ids.add(m[1]);
    } catch { /* 깨진 파일 무시 */ }
  }
  // 불러온 대화 원문(handoff/<세션>/import.jsonl)이 쓰는 이미지: 화면에 안 실린 앞 대화의 이미지도 지우지 않게.
  // 불러올 때 적어 둔 그림 id 목록(images.json)만 읽고, 목록이 없는 예전 폴더만 원문 파일을 훑는다
  let names = [];
  try { names = dirs.handoff ? await fs.promises.readdir(dirs.handoff) : []; } catch { /* 없음 */ }
  for (const n of names) {
    const list = importedImageIds(path.join(dirs.handoff, n));
    if (list) { for (const id of list) ids.add(id); continue; }
    try {
      const text = await fs.promises.readFile(path.join(dirs.handoff, n, 'import.jsonl'), 'utf8');
      for (const m of text.matchAll(/"id":"(up-[a-z0-9]+)"/g)) ids.add(m[1]);
    } catch { /* 원문 파일 없음 */ }
  }
  return ids;
}

async function unusedUploads(dirs) {
  const used = await referencedUploads(dirs);
  const out = [];
  for (const f of await fs.promises.readdir(dirs.uploads)) {
    if (!f.endsWith('.json')) continue;
    const id = f.slice(0, -5);
    if (used.has(id)) continue;
    let meta = {};
    try { meta = JSON.parse(await fs.promises.readFile(path.join(dirs.uploads, f), 'utf8')); } catch { /* 메타 깨짐 */ }
    const file = path.join(dirs.uploads, path.basename(String(meta.path || '')));
    let size = 0;
    try { size = (await fs.promises.stat(file)).size; } catch { /* 원본 없음 */ }
    // 방금 올리고 아직 안 보낸 첨부는 남긴다(1시간)
    if (Date.now() - (meta.createdAt || 0) < 3600_000) continue;
    out.push({ id, files: [path.join(dirs.uploads, f), file], bytes: size });
  }
  return out;
}

async function orphanWorkspaces(dirs, store) {
  const out = [];
  let names = [];
  try { names = await fs.promises.readdir(dirs.workspaces); } catch { return out; }
  for (const n of names) {
    if (store.hasSession(n)) continue;
    const p = path.join(dirs.workspaces, n);
    out.push({ id: n, dir: p, bytes: (await dirSize(p)).bytes });
  }
  return out;
}

function oldSessions(store, days) {
  const cut = Date.now() - days * 86400_000;
  return store.listSessions().filter((m) => !m.pinned && !m.running && m.updatedAt < cut);
}

export async function storageReport(dirs, store) {
  const [sessions, uploads, workspaces, tmp, handoff] = await Promise.all([dirSize(dirs.sessions), dirSize(dirs.uploads), dirSize(dirs.workspaces), dirSize(dirs.tmp), dirSize(dirs.handoff)]);
  const unused = await unusedUploads(dirs);
  const orphans = await orphanWorkspaces(dirs, store);
  return {
    home: dirs.home,
    total: sessions.bytes + uploads.bytes + workspaces.bytes + tmp.bytes + handoff.bytes,
    handoff, // 다른 AI에게 건네려고 적어 둔 대화(세션을 지우면 같이 지워진다)
    sessions: { ...sessions, count: store.listSessions().length, old90: oldSessions(store, 90).length },
    uploads: { ...uploads, count: Math.round(uploads.count / 2), unused: { count: unused.length, bytes: unused.reduce((a, x) => a + x.bytes, 0) } },
    workspaces: { ...workspaces, orphan: { count: orphans.length, bytes: orphans.reduce((a, x) => a + x.bytes, 0) } },
    tmp,
    memory: { rss: process.memoryUsage().rss, heap: process.memoryUsage().heapUsed, cachedSessions: store.sessions.size },
  };
}

// drop(id): 세션을 지우기 전에 부른다(그 세션 목표가 방에 낸 열린 과제 취소, 결정 0038). 없으면 부르지 않는다
export async function cleanup(dirs, store, { target, days = 90, drop = null }) {
  let freed = 0, removed = 0;
  if (target === 'uploads-unused') {
    for (const u of await unusedUploads(dirs)) { for (const f of u.files) fs.rmSync(f, { force: true }); freed += u.bytes; removed++; }
  } else if (target === 'workspaces-orphan') {
    for (const w of await orphanWorkspaces(dirs, store)) { fs.rmSync(w.dir, { recursive: true, force: true }); freed += w.bytes; removed++; }
  } else if (target === 'sessions-older') {
    const d = Math.max(1, Number(days) || 90);
    for (const m of oldSessions(store, d)) {
      try { freed += fs.statSync(path.join(dirs.sessions, `${m.id}.json`)).size; } catch { /* 없음 */ }
      try { drop?.(m.id); } catch { /* 취소하지 못해도 지우기는 그대로 */ }
      store.deleteSession(m.id);
      removed++;
    }
  } else if (target === 'tmp') {
    for (const f of fs.readdirSync(dirs.tmp)) { freed += (await dirSize(path.join(dirs.tmp, f))).bytes; fs.rmSync(path.join(dirs.tmp, f), { recursive: true, force: true }); removed++; }
  } else throw new Error(tr('모르는 정리 대상'));
  return { freed, removed };
}
