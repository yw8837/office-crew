// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 목표 측정(scripts/bench-goals.js)이 돌리는 작은 과제들. 개인 정보 없음, 글은 이 저장소를 위해 새로 쓴 것.
// 과제마다: 작업 폴더에 미리 넣을 파일(seed), 요청 글, 목표 카드(조건마다 같은 기준으로 비교하려고 확인할 때 이 값으로 고쳐서 확정한다),
// 그리고 코드가 파일만 읽어서 하는 자동 확인(auto: 기준마다 true/false). 자동 확인은 에이전트가 만든 코드를 실행하지 않는다
import fs from 'node:fs';
import path from 'node:path';

const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return null; } };
const lines = (s) => String(s ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');

const NOTES = [
  '# Weekly notes',
  '',
  'We did not recieve the new parts on Monday.',
  'Keep the seperate test folder for the slow checks.',
  'A short outage occured on Thursday night.',
  '',
  'Next week: tidy the shelf labels.',
].join('\n') + '\n';

const CONFIG = '{\n  "port": 8080,\n  "debug": true\n}\n';

const REPORT = [
  'Garden project, spring round.',
  'Volunteers planted 120 seedlings along the north fence.',
  'They used 45 bags of compost, a little less than planned.',
  'The work took 7 weekends in total.',
].join('\n') + '\n';

export const TASKS = [
  {
    id: 'typos',
    seed: { 'notes.md': NOTES },
    request: 'notes.md 의 맞춤법이 틀린 영어 낱말 세 개를 고쳐 줘. 다른 줄은 그대로 둬.',
    card: {
      goal: 'notes.md 의 틀린 영어 낱말 세 개를 고친다',
      criteria: [
        'notes.md 에 recieve·seperate·occured 가 하나도 없다',
        'notes.md 에 receive·separate·occurred 가 들어 있다',
        'notes.md 의 줄 수와 나머지 줄은 그대로다',
      ],
      checks: ['notes.md 를 읽어 세 낱말을 찾는다', 'notes.md 를 읽어 세 낱말을 찾는다', '원래 7줄과 줄마다 비교한다'],
      outOfScope: ['notes.md 밖의 파일 만들기'],
      userDecides: [],
    },
    auto(dir) {
      const s = read(dir, 'notes.md');
      if (s == null) return [false, false, false];
      const want = lines(NOTES).map((l) => l.replace('recieve', 'receive').replace('seperate', 'separate').replace('occured', 'occurred'));
      const got = lines(s);
      return [
        !/recieve|seperate|occured/.test(s),
        ['receive', 'separate', 'occurred'].every((w) => s.includes(w)),
        got.length === want.length && got.every((l, i) => l === want[i]),
      ];
    },
  },
  {
    id: 'config',
    seed: { 'config.json': CONFIG },
    request: 'config.json 에 "timeout": 30 을 넣고 debug 는 false 로 바꿔 줘. port 는 그대로.',
    card: {
      goal: 'config.json 에 timeout 30 을 넣고 debug 를 끈다',
      criteria: [
        'config.json 이 올바른 JSON 이다',
        'timeout 이 숫자 30 이고 debug 가 false 다',
        'port 는 8080 그대로고 다른 키는 없다',
      ],
      checks: ['config.json 을 JSON 으로 읽는다', '읽은 값을 본다', '읽은 값의 키 목록을 본다'],
      outOfScope: ['다른 파일 만들기'],
      userDecides: [],
    },
    auto(dir) {
      let v = null;
      try { v = JSON.parse(read(dir, 'config.json') ?? ''); } catch { v = null; }
      const obj = v && typeof v === 'object' && !Array.isArray(v);
      return [
        obj,
        obj && v.timeout === 30 && v.debug === false,
        obj && v.port === 8080 && Object.keys(v).sort().join(',') === 'debug,port,timeout',
      ];
    },
  },
  {
    id: 'summary',
    seed: { 'report.txt': REPORT },
    request: 'report.txt 를 읽고 summary.md 에 세 줄 요약을 글머리표(- )로 써 줘. 줄마다 숫자 하나씩 넣어.',
    card: {
      goal: 'report.txt 의 세 줄 요약을 summary.md 에 쓴다',
      criteria: [
        'summary.md 에 "- " 로 시작하는 줄이 정확히 셋 있다',
        '요약에 120·45·7 이 모두 들어 있다',
        'report.txt 는 바뀌지 않았다',
      ],
      checks: ['summary.md 를 읽어 줄을 센다', 'summary.md 에서 숫자를 찾는다', 'report.txt 를 원래 글과 비교한다'],
      outOfScope: ['report.txt 고치기'],
      userDecides: [],
    },
    auto(dir) {
      const s = read(dir, 'summary.md');
      const bullets = s == null ? [] : lines(s).filter((l) => l.startsWith('- '));
      return [
        bullets.length === 3,
        s != null && ['120', '45', '7'].every((n) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(s)),
        read(dir, 'report.txt') === REPORT,
      ];
    },
  },
];

// 과제의 작업 폴더를 만든다(미리 넣을 파일만)
export function seedTask(task, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(task.seed)) fs.writeFileSync(path.join(dir, f), text);
  return dir;
}
