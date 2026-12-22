// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 한국어 괄호 조사 고르기(public/js/i18n/josa.js): 들어갈 말의 끝소리로 이/가·을/를·은/는·과/와·(으)로를 고른다
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixJosa, finalSound } from '../public/js/i18n/josa.js';
import { t, setLang } from '../public/js/i18n/index.js';

const fill = (s, v) => fixJosa(s, v).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

test('받침 있는 말과 없는 말', () => {
  assert.equal(fill('{name}이(가) 출근했어', { name: '개발팀' }), '개발팀이 출근했어');
  assert.equal(fill('{name}이(가) 출근했어', { name: '빌더' }), '빌더가 출근했어');
  assert.equal(fill('{x}을(를) 닫았어', { x: '카드' }), '카드를 닫았어');
  assert.equal(fill('{x}은(는) 없어', { x: '목표' }), '목표는 없어');
  assert.equal(fill('{x}과(와) 같이', { x: '팀장' }), '팀장과 같이');
});

test('(으)로: ㄹ 받침과 받침 없음은 "로", 나머지 받침은 "으로"', () => {
  assert.equal(fill('{to}(으)로', { to: '서울' }), '서울로');
  assert.equal(fill('{to}(으)로', { to: '빌드' }), '빌드로');
  assert.equal(fill('{to}(으)로', { to: '검색' }), '검색으로');
});

test('숫자·영어 끝소리, 따옴표·괄호를 건너 본다', () => {
  assert.equal(fill('과제 #{no}을(를)', { no: 3 }), '과제 #3을');
  assert.equal(fill('과제 #{no}을(를)', { no: 2 }), '과제 #2를');
  assert.equal(fill('"{t}"을(를) 보냈어', { t: '요약' }), '"요약"을 보냈어');
  assert.equal(fill('{id}({name})이(가) 끝났어', { id: 'k1', name: 'Claude' }), 'k1(Claude)이(가) 끝났어');
  assert.equal(fill('{name}이(가)', { name: 'team' }), 'team이');
});

test('끝소리를 모르면 괄호 꼴을 그대로 두고, 조사 앞 빈칸은 붙인다', () => {
  assert.equal(fill('{x}이(가) 왜', { x: '…' }), '…이(가) 왜');
  assert.equal(fill('{x} 은(는) 없어', { x: '팀' }), '팀은 없어');
  assert.equal(fill('{x}이(가)', {}), '이(가)'); // 값이 없는 자리는 손대지 않는다
  assert.equal(finalSound(''), null);
});

test('t(): 한국어 화면은 조사를 고르고, 다른 언어 사전 문장은 그대로', () => {
  setLang('ko');
  assert.equal(t('{name}이(가) 출근했어', { name: '기본 팀' }), '기본 팀이 출근했어');
  setLang('en');
  assert.equal(t('{name}이(가) 출근했어', { name: 'Default team' }), 'Default team is at work');
  setLang('ko');
});

test('영어·약어·괄호 덧말: 확실한 끝만 고르고 모르면 빈칸까지 괄호 꼴 그대로(기대값을 직접 적는다)', () => {
  const cases = [
    ['Claude', 'Claude가', 'Claude로'], ['Codex', 'Codex가', 'Codex로'], ['Gemini', 'Gemini가', 'Gemini로'],
    ['GPT', 'GPT가', 'GPT로'], ['PR', 'PR이', 'PR로'], ['LLM', 'LLM이', 'LLM으로'],
    ['Sonnet', 'Sonnet이', 'Sonnet으로'], ['Grok', 'Grok이', 'Grok으로'], ['local', 'local이', 'local로'],
    ['Fable', 'Fable이', 'Fable로'], ['report.json', 'report.json이', 'report.json으로'],
    ['개발팀(Codex)', '개발팀(Codex)이', '개발팀(Codex)으로'],
    ['Slack', 'Slack이(가)', 'Slack(으)로'], ['test', 'test이(가)', 'test(으)로'],
  ];
  for (const [w, ig, ro] of cases) {
    assert.equal(fill('{w}이(가)', { w }), ig, w);
    assert.equal(fill('{w}(으)로', { w }), ro, w);
  }
  assert.equal(fill('{x} 은(는)', { x: '%' }), '% 은(는)', '모르는 끝이면 빈칸도 남긴다');
  assert.equal(fill('{id}({name})이(가)', { id: '빌더', name: 'Claude' }), '빌더(Claude)이(가)', '괄호 안 자리는 고르지 않는다');
});
