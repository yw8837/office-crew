// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 윈도우 트레이 아이콘(bin/tray.js): 진짜 PowerShell 은 띄우지 않고 가짜 spawn 으로 넘기는 값과 메뉴 신호 처리를 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { startTray, encodeScript, powershellPath, TRAY_SCRIPT } from '../bin/tray.js';
import { waitFor } from './helpers.js';

function fakeSpawn() {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => { child.killed = true; };
    calls.push({ cmd, args, opts, child });
    return child;
  };
  return { spawn, calls };
}

test('트레이: 윈도우가 아니면 아무것도 띄우지 않는다', () => {
  const f = fakeSpawn();
  for (const platform of ['linux', 'darwin']) assert.equal(startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform, spawn: f.spawn }), null);
  assert.equal(f.calls.length, 0);
});

test('트레이: 숨은 PowerShell 에 인코딩한 스크립트를 넘기고, 메뉴 글은 환경 변수(base64 JSON)로만 넘긴다', () => {
  const f = fakeSpawn();
  const labels = { tip: "오피스 크루 '시험\"$(x)", open: '열기', quit: '오피스 크루 끄기' };
  startTray({ labels, platform: 'win32', spawn: f.spawn, parentPid: 4242 });
  assert.equal(f.calls.length, 1);
  const { cmd, args, opts } = f.calls[0];
  // 이름만 주면 현재 폴더부터 찾을 수 있으니 윈도우 폴더의 절대 경로로 띄운다
  assert.equal(cmd, powershellPath());
  assert.match(cmd, /^[A-Za-z]:\\.*\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(opts.stdio, ['pipe', 'pipe', 'pipe']);
  for (const a of ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden']) assert.ok(args.includes(a), a);
  assert.equal(args[args.indexOf('-EncodedCommand') + 1], encodeScript(TRAY_SCRIPT));
  assert.equal(Buffer.from(encodeScript(TRAY_SCRIPT), 'base64').toString('utf16le'), TRAY_SCRIPT);
  // 글은 스크립트에 끼워 넣지 않는다: 따옴표·$( ) 가 있어도 스크립트는 그대로
  assert.ok(!TRAY_SCRIPT.includes('시험'));
  assert.deepEqual(JSON.parse(Buffer.from(opts.env.OFFICE_CREW_TRAY_LABELS, 'base64').toString('utf8')), labels);
  assert.equal(opts.env.OFFICE_CREW_TRAY_PARENT, '4242');
  assert.equal(opts.windowsHide, true);
  // 스크립트는 exit 줄·입력 닫힘이나 부모(처음에 잡은 핸들)가 끝나면 아이콘을 치우고 나간다
  assert.match(TRAY_SCRIPT, /GetProcessById\(\$parentId\)/);
  assert.match(TRAY_SCRIPT, /\$read\.IsCompleted -or \$parent\.HasExited/);
  assert.match(TRAY_SCRIPT, /OpenStandardInput\(\)/);
  assert.match(TRAY_SCRIPT, /\$icon\.Dispose\(\)/);
  // 오류는 읽을 수 있는 한 줄 글로
  assert.match(TRAY_SCRIPT, /trap \{ \[Console\]::Error\.WriteLine/);
  assert.match(TRAY_SCRIPT, /SetUnhandledExceptionMode/);
});

test('트레이: 표준 출력의 open·quit 줄이 열기·끄기를 부르고, 다른 줄은 무시한다', async () => {
  const f = fakeSpawn();
  const got = [];
  startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: f.spawn, onOpen: () => got.push('open'), onQuit: () => got.push('quit') });
  const { child } = f.calls[0];
  child.stdout.write('ready\r\nopen\r\nsomething\nquit\n');
  await waitFor(() => got.length === 2);
  assert.deepEqual(got, ['open', 'quit']);
});

test('트레이: 띄우기 실패·비정상 종료는 onError 로만 알리고 던지지 않는다', async () => {
  const errors = [];
  const throwing = () => { throw new Error('없음'); };
  assert.equal(startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: throwing, onError: (e) => errors.push(e.message) }), null);
  const f = fakeSpawn();
  startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: f.spawn, onError: (e) => errors.push(e.message) });
  const { child } = f.calls[0];
  child.stderr.write('Add-Type 실패\n');
  await waitFor(() => child.stderr.readableLength === 0);
  child.emit('exit', 1);
  child.emit('error', new Error('ENOENT'));
  assert.deepEqual(errors, ['없음', 'Add-Type 실패', 'ENOENT']);
});

test('트레이: PowerShell 경로는 SystemRoot 기준 절대 경로, 없으면 C:\\Windows', () => {
  assert.equal(powershellPath({ SystemRoot: 'C:\\WINNT' }), 'C:\\WINNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(powershellPath({}), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

test('트레이: close() 는 표준 입력에 exit 를 보내고 PowerShell 이 끝나면 풀린다. 끄는 중엔 열기·오류를 무시한다', async () => {
  const f = fakeSpawn();
  const got = [];
  const errors = [];
  const tray = startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: f.spawn, onOpen: () => got.push('open'), onError: (e) => errors.push(e.message), closeTimeout: 5_000 });
  const { child } = f.calls[0];
  assert.equal(tray.child, child);
  let written = '';
  child.stdin.on('data', (d) => { written += d; });
  let done = false;
  const closing = tray.close().then(() => { done = true; });
  await waitFor(() => written === 'exit\n', { what: 'exit 줄' });
  assert.equal(child.stdin.writableEnded, true);
  child.stdout.write('open\n');
  assert.equal(done, false);
  child.emit('exit', 1);
  await closing;
  assert.equal(child.killed, false);
  assert.deepEqual(got, []);
  assert.deepEqual(errors, []);
  // 이미 끝났으면 바로 풀린다
  await tray.close();
});

test('트레이: PowerShell 이 끝나지 않으면 close() 는 정한 시간이 지나 풀리고 프로세스를 끝낸다', async () => {
  const f = fakeSpawn();
  const tray = startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: f.spawn, closeTimeout: 30 });
  const { child } = f.calls[0];
  await tray.close();
  assert.equal(child.killed, true);
});

test('트레이: 표준 오류의 여러 바이트 글자가 조각 사이에서 잘려도 오류 글이 그대로 읽힌다', async () => {
  const f = fakeSpawn();
  const errors = [];
  startTray({ labels: { tip: 'a', open: 'b', quit: 'c' }, platform: 'win32', spawn: f.spawn, onError: (e) => errors.push(e.message) });
  const { child } = f.calls[0];
  const buf = Buffer.from('앞줄\r\n형식이 잘못된 JSON 입니다\r\n', 'utf8');
  const cut = buf.indexOf(Buffer.from('형', 'utf8')) + 1; // 한 글자(3바이트) 가운데서 자른다
  child.stderr.write(buf.subarray(0, cut));
  child.stderr.write(buf.subarray(cut));
  await waitFor(() => child.stderr.readableLength === 0);
  child.emit('exit', 1);
  assert.deepEqual(errors, ['앞줄 형식이 잘못된 JSON 입니다']);
});
