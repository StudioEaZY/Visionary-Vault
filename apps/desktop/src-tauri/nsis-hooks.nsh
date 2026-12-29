; Visionary Vault NSIS uninstall hooks.
; A normal uninstall removes only the per-vault mass-deletion review tasks.
; Vault folders, app data, snapshots and backups are intentionally left untouched.

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::ExecToLog `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-ScheduledTask -TaskName 'VisionaryVault-MassDeletionSweep-*' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$$false -ErrorAction SilentlyContinue"`
  Pop $0
!macroend
