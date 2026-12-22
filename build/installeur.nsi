; Installeur Windows, pour l'utilisateur courant : aucun mot de passe d'administrateur demandé.
Unicode true
!include MUI2.nsh
Name "LimeDisk"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\LimeDisk"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "LimeDisk ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "LimeDisk"
VIAddVersionKey "FileDescription" "Installation de LimeDisk"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "sebus066"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\LimeDisk.exe"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LimeDisk"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

Section
  ; Une version ouverte garde ses fichiers verrouillés.
  retry:
  ClearErrors
  IfFileExists "$INSTDIR\LimeDisk.exe" 0 free
  Delete "$INSTDIR\LimeDisk.exe"
  IfErrors 0 free
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "LimeDisk est ouvert. Ferme-le, puis réessaie." /SD IDCANCEL IDRETRY retry
  Abort
  free:
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${SRC}/*"
  WriteUninstaller "$INSTDIR\Desinstaller.exe"
  CreateShortcut "$SMPROGRAMS\LimeDisk.lnk" "$INSTDIR\LimeDisk.exe"
  CreateShortcut "$DESKTOP\LimeDisk.lnk" "$INSTDIR\LimeDisk.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "LimeDisk"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "sebus066"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\LimeDisk.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Desinstaller.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Desinstaller.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ; Seul le dossier créé par l'installeur est retiré.
  IfFileExists "$INSTDIR\LimeDisk.exe" 0 done
  RMDir /r "$INSTDIR"
  done:
  Delete "$SMPROGRAMS\LimeDisk.lnk"
  Delete "$DESKTOP\LimeDisk.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
