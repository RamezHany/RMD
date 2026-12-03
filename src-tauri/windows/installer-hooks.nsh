; Extra VersionInfo keys for the NSIS installer / uninstaller.
; Do not set ProductName, FileDescription, LegalCopyright, FileVersion, or
; ProductVersion here — Tauri's installer.nsi already defines them and a second
; VIAddVersionKey aborts makensis ("already defined").
; Docs: https://v2.tauri.app/distribute/windows-installer/#extending-the-installer
VIAddVersionKey "CompanyName" "Ramez Hany (Syncode)"
VIAddVersionKey "OriginalFilename" "RMD-setup.exe"
VIAddVersionKey "InternalName" "RMD"
VIAddVersionKey "Comments" "Offline Markdown editor and viewer. No AI, no telemetry."
VIAddVersionKey "LegalTrademarks" "RMD is a trademark of Ramez Hany (Syncode)."

; Per-user file association: ProgId, Open With entry, and Default Apps capability.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCR ".md" "" "RMD.Markdown"
  WriteRegStr HKCR ".markdown" "" "RMD.Markdown"
  WriteRegStr HKCR "RMD.Markdown" "" "Markdown Document"
  WriteRegStr HKCR "RMD.Markdown\DefaultIcon" "" "$INSTDIR\rmd.exe,0"
  WriteRegStr HKCR "RMD.Markdown\shell\open\command" "" '"$INSTDIR\rmd.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe" "" "RMD Markdown editor"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\shell\open\command" "" '"$INSTDIR\rmd.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\SupportedTypes" ".md" ""
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\SupportedTypes" ".markdown" ""
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities" "ApplicationName" "RMD"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities" "ApplicationDescription" "RMD is a fast, private Markdown editor and viewer."
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities\FileAssociations" ".md" "RMD.Markdown"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities\FileAssociations" ".markdown" "RMD.Markdown"
  WriteRegStr HKCU "Software\RegisteredApplications" "RMD" "Software\Classes\Applications\rmd.exe\Capabilities"
!macroend

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ReadRegStr $0 HKCR ".md" ""
  StrCmp $0 "RMD.Markdown" 0 rmd_skip_md
    DeleteRegValue HKCR ".md" ""
  rmd_skip_md:
  ReadRegStr $0 HKCR ".markdown" ""
  StrCmp $0 "RMD.Markdown" 0 rmd_skip_markdown
    DeleteRegValue HKCR ".markdown" ""
  rmd_skip_markdown:
  DeleteRegKey HKCR "RMD.Markdown"
  DeleteRegKey HKCU "Software\Classes\Applications\rmd.exe"
  DeleteRegValue HKCU "Software\RegisteredApplications" "RMD"
!macroend
