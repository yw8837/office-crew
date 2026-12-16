// 일 카드 난이도(결정 0052): 진행자가 카드에 적은 난이도(level)를 코드가 다시 보고 적용할 난이도를 정한다.
// 서버(server/mission.js 가 다시 내보낸다. 자동 라우팅의 시작 단계)와 화면(계획 카드의 난이도 이름표)이 같은 규칙을 쓴다. DOM 도 번역도 없다

export const CARD_LEVELS = ['easy', 'normal', 'hard'];

// 쉬운 카드로 보지 않는 민감한 곳(제목·끝 기준·건드리면 안 되는 것·맡을 파일을 합친 글에서 대소문자 무시로 찾는다)
// lock 은 잠금 파일만(package-lock.json·pnpm-lock.yaml·yarn.lock·bun.lockb. block·clock 은 아니다),
// auth 는 author 낱말(author·authors·authored·authoring)만 빼고 다 본다(authorization·authorize·oauth 는 민감)
const SENSITIVE = /auth(?!or(?:s|ed|ing)?\b)|login|password|secret|token|credential|permission|security|migration|schema|payment|billing|api[ _-]?key|session|cookie|crypt|\.github\/workflows|\.npmrc|\.env|package\.json|-lock\.(?:json|ya?ml)|\.lockb?\b|tsconfig|권한|인증|로그인|비밀|보안|마이그레이션|스키마|결제/i;

// card → { asked: 진행자가 적은 난이도(없거나 이상하면 normal), level: 적용 난이도, why: 낮춰 적용한 까닭 코드(없으면 '') }.
// easy 는 아래를 모두 채울 때만 인정하고, 하나라도 어기면 normal 로 낮춘다(처음 어긴 까닭 하나):
// files 1~2개('files') · done 이 있음('done') · needs 1개 이하('needs') · 확인 카드가 아님('kind') · 민감한 곳이 아님('sensitive'). hard·normal 은 그대로
export function levelOf(card) {
  const c = card && typeof card === 'object' ? card : {};
  const raw = String(c.level ?? '').trim().toLowerCase();
  const asked = CARD_LEVELS.includes(raw) ? raw : 'normal';
  if (asked !== 'easy') return { asked, level: asked, why: '' };
  const files = Array.isArray(c.files) ? c.files.filter((f) => String(f ?? '').trim()) : [];
  const needs = Array.isArray(c.needs) ? c.needs : [];
  const text = [c.title, c.done, c.not, ...files].map((x) => String(x ?? '')).join('\n');
  const why = files.length < 1 || files.length > 2 ? 'files'
    : !String(c.done ?? '').trim() ? 'done'
      : needs.length > 1 ? 'needs'
        : c.kind === 'check' ? 'kind'
          : SENSITIVE.test(text) ? 'sensitive' : '';
  return why ? { asked, level: 'normal', why } : { asked, level: 'easy', why: '' };
}
