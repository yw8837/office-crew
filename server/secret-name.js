// 비밀값 이름 판별(설정 화면의 가리기와 불러온 대화의 도구 입력 가리기가 같이 쓴다)
import os from 'node:os';
import path from 'node:path';
// 비밀값 이름 판별: 이름을 단어로 나눠(GH_TOKEN·apiKey·X-Api-Key, 붙여 쓴 PGPASSWORD 는 한 단어) 단어마다 본다
// - 긴 단어는 붙여 써도 잡는다(PGPASSWORD·ACCESSTOKEN·SECRETKEY·PASSPHRASE·CLIENT_SECRETS)
// - 짧은 단어는 단어가 정확히 맞을 때만(API_KEY·GH_PAT·DB_PASS. AUTHOR·KEYBOARD_LAYOUT·SESSION_DIR 은 일반 값)
// - 토큰 "개수" 설정(MAX_TOKENS·CLAUDE_CODE_MAX_OUTPUT_TOKENS·CONTEXT_TOKENS·X-Max-Tokens·TOKEN_LIMIT)과 TOKENIZER·SECRETARY 는
//   그 단어만 일반 값으로 보고 나머지 단어로 계속 판별한다(TOKENIZER_API_KEY·MAX_TOKENS_SECRET 은 가림)
//   · 복수 TOKENS: 앞 3단어 안에 MAX·MIN 이 있거나(AIDER_MAX_CHAT_HISTORY_TOKENS) 바로 앞에 개수 단어가 이어지면(CONTEXT_TOKENS) 개수 설정.
//     단 앞 3단어에 BOT·API·ACCESS 같은 단어가 있으면 비밀값(MAX_BOT_TOKENS), SESSION·NEW·WINDOW 만으로는 개수로 안 봄(SESSION_TOKENS)
//   · 단수 TOKEN: 이름 전체가 MAX·MIN 과 개수 단어뿐일 때만(MAX_TOKEN·MAX_OUTPUT_TOKEN. MAX_BOT_TOKEN·HBO_MAX_TOKEN 은 비밀값)
// - 짧은 단어 끝의 숫자는 떼고 본다(API_KEY2·PASS1·BEARER2·MAX_TOKENS2). AUTH0 같은 이름은 그대로(AUTH0_DOMAIN 은 일반 값)
// - PIN 은 마지막 단어이거나 PIN_CODE 일 때만(PIN_MEMORY 는 일반 값)
// - AUTH·COOKIE 가 든 이름은 비밀값으로 보되, 이름 끝 단어가 설정을 뜻하면 일반 값
//   (BASIC_AUTH·DOCKER_AUTH_CONFIG·Set-Cookie 는 비밀값, SSH_AUTH_SOCK·AUTH_GITHUB_ID·COOKIE_DOMAIN 은 일반 값)
// - TIKTOKEN(토크나이저 라이브러리) 설정은 일반 값
const SECRET_PARTS = ['password', 'passwd', 'passphrase', 'secret', 'token', 'credential', 'apikey', 'privatekey', 'accesskey', 'authkey'];
const SECRET_WORDS = new Set(['key', 'keys', 'pat', 'pass', 'pwd', 'auth', 'authorization', 'bearer', 'cookie', 'cookies']);
const NUMBERED = new Set(['key', 'keys', 'pat', 'pass', 'pwd', 'pin', 'bearer', 'cookie', 'cookies', 'authorization', 'token', 'tokens']);
const PLAIN_TAIL = new Set(['trust', 'sock', 'socket', 'domain', 'domains', 'name', 'secure', 'samesite', 'httponly', 'path', 'url', 'urls', 'uri', 'host', 'hosts',
  'enabled', 'enable', 'disabled', 'disable', 'active', 'required', 'type', 'method', 'methods', 'provider', 'version', 'mode', 'user', 'username', 'id', 'issuer',
  'email', 'timeout', 'ttl', 'age', 'expiry', 'expires', 'expire', 'duration', 'scope', 'scopes', 'audience', 'realm', 'endpoint', 'callback', 'redirect', 'server',
  'port', 'level', 'strategy', 'flow', 'dir', 'file', 'role', 'roles', 'group', 'groups', 'form', 'dn', 'providers', 'driver', 'default', 'attempts', 'creation',
  'database', 'db', 'hook', 'once', 'logging', 'preflight', 'routes', 'route', 'protect', 'site',
  // 설정을 뜻하는 끝 단어(비밀값일 수 있는 account·request·headers·session·config·ident·salt·hash·json 은 넣지 않는다)
  'login', 'up', 'menu', 'icon', 'label', 'list', 'claim', 'ids', 'organizations', 'whitelist', 'allowlist', 'strict', 'insecure', 'sync', 'pkce',
  'regex', 'format', 'guard', 'model', 'time', 'registration', 'metadata', 'endpoints', 'schedule', 'only', 'partitioned', 'masked', 'persistent',
  'minimal', 'prefix', 'timestamp', 'limit']);
const COUNT_WORDS = new Set(['max', 'min', 'n', 'num', 'new', 'context', 'window', 'session', 'thinking', 'reasoning', 'output', 'input', 'completion', 'prompt', 'response', 'budget', 'total', 'reserved', 'limit', 'map', 'chunk', 'size', 'overlap']);
const WEAK_COUNT = new Set(['new', 'window', 'session']);
const SECRETISH = new Set(['bot', 'api', 'access', 'auth', 'oauth', 'refresh', 'user', 'id', 'client', 'app', 'bearer', 'personal', 'service']);
const COUNT_AFTER = new Set(['limit', 'limits', 'count', 'budget', 'per', 'length']);
const isCountTokens = (ws, i) => {
  const near = ws.slice(Math.max(0, i - 3), i);
  if (near.some((x) => SECRETISH.has(x))) return false;
  if (near.includes('max') || near.includes('min')) return true;
  const run = [];
  for (let j = i - 1; j >= 0 && COUNT_WORDS.has(ws[j]); j--) run.push(ws[j]);
  return run.some((x) => !WEAK_COUNT.has(x));
};
export const isSecretName = (name) => {
  const ws = String(name).split(/[_\-.\s]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean).map((w) => {
    const l = w.toLowerCase();
    const bare = l.replace(/\d+$/, '');
    return NUMBERED.has(bare) ? bare : l;
  });
  return ws.some((w, i) => {
    if (/^(?:de)?tokeniz|^tiktoken|^secretar(?:y|ies|iat)$|^(?:max|min)(?:output|input|new|completion|context|thinking)?tokens?$/.test(w)) return false;
    if (w === 'tokens' || w === 'token') {
      const run = []; // 단수 TOKEN 바로 앞에 이어진 개수 단어(최대 3개)
      for (let j = i - 1; j >= 0 && run.length < 3 && COUNT_WORDS.has(ws[j]); j--) run.push(ws[j]);
      const count = w === 'tokens' ? isCountTokens(ws, i) : run.length === i && (run.includes('max') || run.includes('min'));
      if (count || COUNT_AFTER.has(ws[i + 1])) return false;
    }
    if (w === 'pin') return i === ws.length - 1 || ['code', 'number'].includes(ws[i + 1]);
    if (w === 'auth' || w === 'cookie' || w === 'cookies') return i === ws.length - 1 || !PLAIN_TAIL.has(ws.at(-1));
    return SECRET_WORDS.has(w) || SECRET_PARTS.some((p) => w.includes(p));
  });
};

// ── 비밀 파일 이름 규칙(한곳에서 정하고 같이 쓴다) ──
// 읽기 전용 안티그래비티 실행의 파일 이름 목록(providers/acp.js, 결정 0033)과 작업 폴더 파일 보기(files.js, 결정 0051)가 같은 규칙을 쓴다.
// 비밀 폴더: 이름도 안의 것도 비밀로 본다
export const SECRET_DIR = /^(?:secrets?|keys?|credentials|certs?|private)$/i;
// 비밀 파일: 개인 키(공개 키 .pub 는 아님)·인증서·키 저장소, CLI 로그인 파일 이름(아래 LOGIN_FILES 의 이름), 토큰·서비스 계정 JSON, secret(s) 파일,
// *.env·*.env.*·*.env-*, terraform 상태 파일, 점으로 시작하는 인증·설정 파일(.credentials.json·.token·.envrc·.netrc·.npmrc·.pypirc·.git-credentials·.htpasswd·.pgpass·.yarnrc.yml).
// 이름 규칙이라 이름이 다른 비밀 파일은 빠져나갈 수 있다. 맥 Keynote 의 .key 도 함께 잡힌다
export const SECRET_FILE = /^id_(?:rsa|dsa|ecdsa|ed25519)(?![\w.-]*\.pub$)(?:[._-][\w.-]*)?$|^(?:auth|credentials|oauth_creds|google_accounts|token)\.json$|^(?:client_secret|service-account)[\w.-]*\.json$|^secrets?(?:\.[\w.-]+)?$|^(?:credentials|_netrc)$|\.(?:pem|key|p12|p8|pfx|jks|keystore|ppk|kdbx|gpg|asc|tfstate(?:\.backup)?)$|\.env(?:[.-][\w.-]+)?$|^\.(?:credentials\.json|token|envrc|netrc|npmrc|pypirc|git-credentials|htpasswd|pgpass|yarnrc\.yml)$/i;
// CLI 로그인 파일(사용자 홈 아래 CLI 설정 폴더 기준. 앞이 '' 면 어느 폴더든): Claude Code 의 읽기 거부 설정(providers/claude.js)과 파일 보기가 같이 쓴다
export const LOGIN_FILES = Object.freeze(['.credentials.json', '.codex/auth.json', '.hermes/auth.json', '.gemini/oauth_creds.json', '.gemini/google_accounts.json']);
// 앱 데이터 폴더 안의 비밀(API 키가 든 설정, 접속 토큰, 추가 Codex 계정의 로그인, 진짜 브라우저 프로필, 방 폴더)
export const APP_SECRET_FILES = Object.freeze(['settings.json', '.token', 'accounts/*/auth.json', 'browser-profile/**', 'rooms/**']);
// 이름 하나가 비밀 파일인가: 규칙 SECRET_FILE, 또는 로그인 파일·앱 비밀 파일의 이름(글롭이 아닌 것)
const NAMED = new Set([...LOGIN_FILES, ...APP_SECRET_FILES].filter((p) => !p.includes('*')).map((p) => p.split('/').pop().toLowerCase()));
export const isSecretFile = (name) => { const n = String(name || ''); return SECRET_FILE.test(n) || NAMED.has(n.toLowerCase()); };
// CLI 설정 폴더(로그인 파일·대화 기록이 있는 곳): CLAUDE_CONFIG_DIR·CODEX_HOME 을 바꿨으면 그쪽도
export const cliHomes = (home = os.homedir()) => [...new Set([process.env.CLAUDE_CONFIG_DIR, path.join(home, '.claude'), process.env.CODEX_HOME, path.join(home, '.codex'),
  path.join(home, '.gemini'), path.join(home, '.hermes')].filter(Boolean))];
