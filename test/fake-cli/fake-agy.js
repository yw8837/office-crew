// 테스트용 가짜 안티그래비티 CLI(agy): `agy usage --json` 만 흉내 낸다(실제 AI 호출·로그인 파일 읽기 없음)
// 출력 모양은 실제 agy 의 로그인된 상태 출력(2026-12-14)을 줄인 것이다. 환경변수로 다른 경우를 흉내 낸다:
//   FAKE_AGY_MODE=ok(기본)      Gemini 묶음은 쓴 기록, Claude·GPT 묶음은 쓰지 않음(초기화 시각 1970-01-01)
//   FAKE_AGY_MODE=cg-used       Claude·GPT 묶음도 쓴 기록
//   FAKE_AGY_MODE=login         로그인 안 됨 오류(표준 오류, 종료 코드 1). 실제 문구는 보지 못해서 지어낸 문구
//   FAKE_AGY_MODE=unknown-cmd   usage 명령을 모르는 옛 버전(종료 코드 1)
//   FAKE_AGY_MODE=apikey        API 키 로그인이라 이 명령을 쓸 수 없음(종료 코드 1)
//   FAKE_AGY_MODE=garbage       JSON 이 아닌 출력(종료 코드 0)
// 부를 때마다 FAKE_LOG 에 { cli: 'agy', args } 를 남긴다
import fs from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ cli: 'agy', args })}\n`);
const mode = process.env.FAKE_AGY_MODE || 'ok';

if (args[0] !== 'usage') { process.stderr.write(`fake agy: ${args.join(' ')} 은 흉내 내지 않아\n`); process.exit(2); }

const bucket = (id, name, window, fraction, reset) => ({ id, name, description: name, window, remaining_fraction: fraction, reset_time: reset });
const EPOCH = '1970-01-01T00:00:00Z';
const okJson = (cgUsed) => ({
  conversation_id: '', status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t99%\t2026-12-14T20:17:47Z\n',
  duration_seconds: 0, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0 },
  command: {
    name: 'usage',
    data: {
      description: 'Quota usage',
      groups: [
        { name: 'Gemini Models', description: 'Models within this group: Gemini', buckets: [
          bucket('gemini-weekly', 'Weekly Limit Remaining', 'weekly', 0.992328941822052, '2026-12-14T20:17:47Z'),
          bucket('gemini-5h', 'Five Hour Limit Remaining', 'five_hour', 1, '2026-12-14T08:01:18Z'),
        ] },
        { name: 'Claude and GPT models', description: 'Models within this group: Claude, GPT', buckets: cgUsed ? [
          bucket('claude-gpt-weekly', 'Weekly Limit Remaining', 'weekly', 0.5, '2026-12-18T00:00:00Z'),
          bucket('claude-gpt-5h', 'Five Hour Limit Remaining', 'five_hour', 0.25, '2026-12-14T10:00:00Z'),
        ] : [
          bucket('claude-gpt-weekly', 'Weekly Limit Remaining', 'weekly', 1, EPOCH),
          bucket('claude-gpt-5h', 'Five Hour Limit Remaining', 'five_hour', 1, EPOCH),
        ] },
      ],
    },
  },
});

if (mode === 'ok' || mode === 'cg-used') { process.stdout.write(`${JSON.stringify(okJson(mode === 'cg-used'))}\n`); process.exit(0); }
if (mode === 'login') { process.stderr.write('Error: not logged in. Run `agy` to sign in with your Google account.\n'); process.exit(1); }
if (mode === 'unknown-cmd') { process.stderr.write('Error: unknown command "usage" for "agy"\nRun \'agy --help\' for usage.\n'); process.exit(1); }
if (mode === 'apikey') { process.stderr.write('Error: the usage command is not available when signed in with a Gemini API key.\n'); process.exit(1); }
if (mode === 'garbage') { process.stdout.write('%%% not json %%%\n'); process.exit(0); }
process.stderr.write(`fake agy: 모르는 FAKE_AGY_MODE ${mode}\n`);
process.exit(3);
