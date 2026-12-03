; Version information for the NSIS installer and the uninstaller it generates.
; Tauri already sets FileVersion/ProductVersion from tauri.conf.json.
VIAddVersionKey "CompanyName" "Ramez Hany (Syncode)"
VIAddVersionKey "FileDescription" "RMD Markdown editor and viewer installer"
VIAddVersionKey "OriginalFilename" "RMD-setup.exe"
VIAddVersionKey "InternalName" "RMD"
VIAddVersionKey "Comments" "Offline Markdown editor and viewer. No AI, no telemetry."
VIAddVersionKey "LegalTrademarks" "RMD is a trademark of Ramez Hany (Syncode)."
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Ramez Hany (Syncode). Licensed under Apache-2.0."

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
