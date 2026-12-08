// 테스트용 가짜 codex: exec --json 이벤트 형식(실측) 흉내
import fs from 'node:fs';

const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', async () => {
  // pw: 받은 환경의 PLAYWRIGHT_MCP_* 이름(결정 0034, 값은 적지 않는다)
  // doctor 는 작업 폴더(cwd)도 적는다(앱이 계정 폴더에서 돌리는지 시험이 본다)
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ cli: 'codex', args, prompt: input.slice(0, 5000), key: (process.env.CODEX_API_KEY || '').slice(-4), pw: Object.keys(process.env).filter((k) => /^PLAYWRIGHT_MCP_/i.test(k)), ...(args[0] === 'doctor' ? { cwd: process.cwd() } : {}) })}\n`);
  // codex doctor --json: Codex 0.172.0 소스의 보고서 모양(checks 가 확인 id 로 묶이고, config.load 의 details 에 "model provider").
  // 제공자 id 는 진짜처럼 이 계정 폴더(CODEX_HOME)의 config.toml 의 model_provider 줄에서, 없으면 내장 openai.
  // 그 설정에 "# DOCTORFAIL" 줄이 있으면 보고서 대신 오류 글만 내고 실패한다(설정 읽기 실패 흉내. 앱이 다음 탐지에서 다시 읽는지 보려고)
  if (args[0] === 'doctor') {
    let cfg = '';
    try { cfg = fs.readFileSync(`${process.env.CODEX_HOME}/config.toml`, 'utf8'); } catch { /* 설정 없음 */ }
    if (/^# DOCTORFAIL$/m.test(cfg)) { process.stderr.write('Error loading config.toml: fake failure\n'); process.exit(1); }
    const provider = cfg.match(/^model_provider\s*=\s*"([^"]*)"/m)?.[1] ?? 'openai';
    const check = (id, details) => ({ id, category: id.split('.')[0], status: 'ok', summary: '', details, remediation: null, durationMs: 1 });
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), overallStatus: 'ok', codexVersion: '0.0.0-fake', checks: { 'config.load': check('config.load', { model: '<default>', 'model provider': provider }), 'network.env': check('network.env', {}) } }, null, 2)}\n`);
    process.exit(0);
  }
  const resume = args[0] === 'exec' && args[1] === 'resume' ? args[2] : null;
  out({ type: 'thread.started', thread_id: resume || `codex-thread-${process.pid}` });
  out({ type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'skipping MCP tool hook in plugin.json: MCP invocation is not available yet' } });
  out({ type: 'turn.started' });
  // 한도 초과 흉내(실측 문구 형식). 이어받은 요청([이어받기])에는 정상 응답
  if (input.includes('CODEXQUOTA') && !input.includes('[이어받기]')) {
    out({ type: 'turn.failed', error: { message: "You've hit your usage limit. Upgrade to Pro or try again later." } });
    process.exit(1);
  }
  // 헛도는 CLI 흉내: 출력은 계속 나오는데 같은 경고(LOOPNOW)나 같은 계획(LOOPTOOL)만 되풀이한다. LOOPFEW 는 9번만 경고하고 정상으로 끝난다
  const warn = 'Heads up: Long threads and multiple compactions can cause the model to be less accurate.';
  const loops = input.includes('LOOPNOW') || input.includes('LOOPTOOL') ? 400 : input.includes('LOOPFEW') ? 9 : 0;
  for (let k = 0; k < loops; k++) {
    if (!input.includes('LOOPTOOL')) out({ type: 'item.completed', item: { id: `warn_${k}`, type: 'error', message: warn } });
    if (!input.includes('LOOPFEW')) out({ type: 'item.completed', item: { id: `todo_${k}`, type: 'todo_list', items: [{ text: '기존 상태 확인', completed: false }, { text: '초안 작성', completed: false }] } });
    out({ type: 'item.completed', item: { id: `msg_${k}`, type: 'agent_message', text: '먼저 기존 상태를 확인하겠습니다. ' } });
    await new Promise((r) => setTimeout(r, 10));
  }
  // BROWSE: -c mcp_servers.<이름>.args 로 브라우저 MCP(--output-dir 이 든 것)를 받았으면 페이지 열기 → 화면 찍기 흉내(결정 0029).
  // 찍기가 끝나기 전에 그 출력 폴더에 작은 PNG 를 쓴다. 결과 모양(result.content)은 MCP 의 도구 결과 형식을 따른 짐작이다(실제 Codex 출력은 확인 못 함)
  const mcpArgs = args.filter((a, i) => args[i - 1] === '-c' && /^mcp_servers\.[^.]+\.args=/.test(a)).map((a) => ({ key: a.split('.')[1], list: JSON.parse(a.slice(a.indexOf('=') + 1)) }));
  const browser = mcpArgs.find((x) => x.list.includes('--output-dir'));
  if (input.includes('BROWSE') && browser) {
    const dir = browser.list[browser.list.indexOf('--output-dir') + 1];
    const page = '### Page\n- Page URL: https://example.com/\n- Page Title: Example Domain';
    const call = (id, tool, args2, status, result) => ({ id, type: 'mcp_tool_call', server: browser.key, tool, arguments: args2, status, ...(result ? { result } : {}) });
    out({ type: 'item.started', item: call('mcp_1', 'browser_navigate', { url: 'https://example.com/' }, 'in_progress') });
    out({ type: 'item.completed', item: call('mcp_1', 'browser_navigate', { url: 'https://example.com/' }, 'completed', { content: [{ type: 'text', text: `### Ran Playwright code\nawait page.goto('https://example.com/');\n${page}` }] }) });
    out({ type: 'item.started', item: call('mcp_2', 'browser_take_screenshot', {}, 'in_progress') });
    await new Promise((r) => setTimeout(r, 20));
    fs.mkdirSync(dir, { recursive: true });
    const shot = `page-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    fs.writeFileSync(`${dir}/${shot}`, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    out({ type: 'item.completed', item: call('mcp_2', 'browser_take_screenshot', {}, 'completed', { content: [{ type: 'text', text: `### Result\nTook the viewport screenshot and saved it as ${shot}\n${page}` }] }) });
  }
  // 교차 검수(결정 0032): 목표 줄에 CODEXREVIEW 가 있는 기준 판정 차례("[기준 판정 — ")면 프롬프트의 일회용 값과 기준 id 로 판정 블록을 쓴다(모두 통과).
  // 목표 줄에 REDFAILEV(REDFAILEV1 이면 1회차만)도 있고 레드팀 차례면 c1 불합격(확인할 수 있는 근거). 신호어가 없으면 예전처럼 보통 답(다른 시험의 이어받은 판정이 그대로 깨지게)
  const goalLine = input.match(/^목표: (.*)$/m)?.[1] || '';
  if (input.includes('[기준 판정 — ') && goalLine.includes('CODEXREVIEW')) {
    const nonce = [...input.matchAll(/"nonce":"([0-9a-f]{16})"/g)].at(-1)?.[1] || '';
    const ids = [...input.matchAll(/^- (c\d+): /gm)].map((x) => x[1]);
    const round = Number(input.match(/\[기준 판정 — (\d+)번째 검수\]/)?.[1] || 1);
    const red = input.includes('레드팀 검수자') && (goalLine.includes('REDFAILEV1') ? round === 1 : goalLine.includes('REDFAILEV'));
    const results = ids.map((id) => (red && id === 'c1' ? { id, verdict: 'fail', evidence: '가짜 codex: src/app.js:3 에서 깨짐' } : { id, verdict: 'pass', evidence: `가짜 codex 확인: ${id}` }));
    out({ type: 'item.completed', item: { id: 'item_r', type: 'agent_message', text: `판정했어.\n\n\`\`\`oc-review\n${JSON.stringify({ nonce, results })}\n\`\`\`` } });
    out({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 7, reasoning_output_tokens: 0 } });
    process.exit(0);
  }
  // CODEXWEB: 웹 검색을 한 번 쓴다(exec --json 의 web_search 항목 흉내. 받은 인자와 상관없이 신호어로만. 결정 0017 개정의 "웹을 읽지 못한 답" 표시를 보려고).
  // 확장 검색 도구(Lite 모델)처럼 시작 항목은 빈 질의·other, 성공한 완료 항목엔 결과 목록이 있다(목록 항목의 모양은 짐작. 앱은 목록인지만 본다).
  // CODEXWEBFAIL 은 검색 주소 호출이 실패한 모양(결과 없이 완료, 실행은 계속)
  if (input.includes('CODEXWEB')) {
    const fail = input.includes('CODEXWEBFAIL');
    out({ type: 'item.started', item: { id: 'ws_1', type: 'web_search', query: '', action: { type: 'other' } } });
    out({ type: 'item.completed', item: { id: 'ws_1', type: 'web_search', query: '가짜 검색어', action: { type: 'search', query: '가짜 검색어' }, ...(fail ? {} : { results: [{ url: 'https://example.com/', title: 'Example Domain' }] }) } });
  }
  // CODEXMANY: 그 뒤에 서로 다른 명령 310개(메시지의 도구 블록이 300개를 넘어 앞쪽 블록이 잘리는 모양)
  if (input.includes('CODEXMANY')) for (let k = 0; k < 310; k++) out({ type: 'item.completed', item: { id: `many_${k}`, type: 'command_execution', command: `echo ${k}`, aggregated_output: `${k}\n`, exit_code: 0, status: 'completed' } });
  out({ type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' } });
  if (input.includes('HANGNOW')) await new Promise((r) => setTimeout(r, 120000)); // 출력 없이 멈춘 CLI 흉내
  await new Promise((r) => setTimeout(r, input.includes('SLOW') ? 1500 : 30));
  out({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: 'ls', aggregated_output: 'a.txt\n', exit_code: 0, status: 'completed' } });
  out({ type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: '정리 결과: 파란색' } });
  out({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 7, reasoning_output_tokens: 0 } });
  process.exit(0);
});
