@echo off
rem Copyright (C) 2026 yw8837 and Office Crew contributors
rem SPDX-License-Identifier: AGPL-3.0-only
chcp 65001 >nul
title 오피스 크루
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 이상이 필요해. https://nodejs.org 에서 설치한 뒤 다시 실행해줘.
  pause
  exit /b 1
)
node bin\office-crew.js %*
rem 오류로 끝났으면 창을 멈춰 메시지를 보이게 한다. 두 번째 Ctrl+C 로 일부러 끈 것(130)은 멈추지 않는다
if errorlevel 1 if not "%errorlevel%"=="130" pause
