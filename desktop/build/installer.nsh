; Copyright (C) 2026 yw8837 and Office Crew contributors
; SPDX-License-Identifier: AGPL-3.0-only
; Office Crew installer (decision 0055): always install for the current user only.
; Skips the "all users" choice, so the installer never asks for administrator rights.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
