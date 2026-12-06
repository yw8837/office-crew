// 프롬프트·방 과제에 넣는 바깥·에이전트 글(결정 0035·0038): JSON 문자열로 감싸 글 하나가 한 줄이 되게 한다(줄바꿈·따옴표는 이스케이프돼서
// 꼬리표 줄이나 끝 표식을 새 줄로 만들지 못한다). JSON.stringify 가 그대로 두는 줄 나눔 글자(U+2028·U+2029·U+0085·U+001C~001E)도 이스케이프한다
const BREAKS = /[\u2028\u2029\u0085\u001c-\u001e]/g;
const esc = (s) => s.replace(BREAKS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const quote = (s) => esc(JSON.stringify(String(s ?? '')));
// 값 하나(객체)를 JSON 한 줄로(목표의 바깥 보고처럼 여러 칸을 한 줄에. 결정 0038)
export const jsonLine = (v) => esc(JSON.stringify(v));
