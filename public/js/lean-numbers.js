// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 절약 프로필이 앞 단계 결과를 줄일 때 쓰는 글자 수(결정 0026). 서버(server/savings.js prevTail)와 설정 화면(views/settings.js)이 같은 값을 쓴다(fork-hash.js 처럼 화면과 서버가 같이 읽는 모듈)
export const PREV_TAIL = 1500; // 줄인 결과가 싣는 총 글자 수
export const PREV_HEAD = 300; // 그 가운데 앞부분 글자 수(끝은 PREV_TAIL - PREV_HEAD)
