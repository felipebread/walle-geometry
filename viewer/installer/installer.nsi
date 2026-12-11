; WALL-E Level Viewer: the Windows installer.
;
; Built by `npm run installer` (desktop/installer.ts), never by hand: that step checks the packaged program against
; the release list first, writes the file lists this script includes, and passes these defines:
;   APP_NAME, VERSION, VERSION4 (four numbers), PROGRAM_DIR (the packaged program), PROGRAM_KB (its size),
;   LISTS_DIR (install-files.nsh, uninstall-files.nsh), OUT_FILE, ICON (release/icon.ico, the program's icon).
;
; The install is per user, without administrator rights, into %LOCALAPPDATA%\Programs\WALL-E Level Viewer by
; default: the packaged viewer writes the levels it extracts beside itself (levelData), so its folder must be
; writable. The uninstaller removes exactly the installed files and asks before deleting the extracted levels and
; the viewer's settings. Python is not installed here; the person installs it, and the installer only says so
; when it cannot find it.
;
; NSIS's own licence goes into the program's licenses folder beside the others (its uninstaller is NSIS code). It is
; taken from the NSIS that builds the installer, so it is not in the program folder the release check reads.

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define EXE_NAME "${APP_NAME}.exe"
!define UNINSTALL_EXE "Uninstall.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}"
!define LEVEL_DIR "levelData"                         ; desktop/setup.ts LEVEL_FOLDER_NAME
!define SETTINGS_DIR "$APPDATA\walle-level-viewer"   ; Electron's user data folder, named after package.json "name"

Name "${APP_NAME} ${VERSION}"
OutFile "${OUT_FILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
BrandingText "${APP_NAME} ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${APP_NAME} ${VERSION} Setup"
VIAddVersionKey "CompanyName" "walle-geometry"
VIAddVersionKey "LegalCopyright" "Public domain (the Unlicense); contains no game data"

Var DesktopShortcutBefore

; ----------------------------------------------------------------------------- pages
!define MUI_ABORTWARNING
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${APP_NAME} ${VERSION} for your Windows account. It does not need administrator rights.$\r$\n$\r$\nThe viewer shows the levels of your own copy of WALL-E (PC, and the PSP version if you have it). It needs Python 3.8 or newer to extract them; install Python yourself from python.org.$\r$\n$\r$\nClick Next to continue."
!insertmacro MUI_PAGE_WELCOME

!define MUI_LICENSEPAGE_TEXT_TOP "${APP_NAME} is in the public domain."
!define MUI_LICENSEPAGE_TEXT_BOTTOM "The licences of Electron, Chromium, NSIS and three.js are in the licenses folder of the installed program."
!define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
!insertmacro MUI_PAGE_LICENSE "${PROGRAM_DIR}\LICENSE.txt"

!define MUI_DIRECTORYPAGE_TEXT_TOP "The viewer saves the levels it extracts in this folder too (in ${LEVEL_DIR}), so pick a folder you can write to without administrator rights."
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckFolder
!insertmacro MUI_PAGE_DIRECTORY

!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE_NAME}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP_NAME}"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; ----------------------------------------------------------------------------- shared
; Waits until the viewer is closed: a running program's .exe cannot be opened for writing.
!macro WAIT_UNTIL_CLOSED UN
Function ${UN}WaitUntilClosed
  ${If} ${FileExists} "$INSTDIR\${EXE_NAME}"
    retry:
    ClearErrors
    FileOpen $0 "$INSTDIR\${EXE_NAME}" a
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${APP_NAME} is running. Close it, then click Retry." /SD IDCANCEL IDRETRY retry
      Abort
    ${EndIf}
    FileClose $0
  ${EndIf}
FunctionEnd
!macroend
!insertmacro WAIT_UNTIL_CLOSED ""
!insertmacro WAIT_UNTIL_CLOSED "un."

; ----------------------------------------------------------------------------- install
; The folder page's check: a test file is made in the folder and removed again. GetTempFileName makes a file under a
; new name that no file has yet (Windows creates it only then), so no file of the person's is opened or deleted. A
; folder this check made is removed again (when still empty), so going back or cancelling leaves nothing behind.
Function CheckFolder
  StrCpy $1 0
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    StrCpy $1 1
  ${EndIf}
  ClearErrors
  CreateDirectory "$INSTDIR"
  ClearErrors
  GetTempFileName $0 "$INSTDIR"
  ${If} ${Errors}
  ${OrIf} $0 == ""
    ${If} $1 == 1
      RMDir "$INSTDIR"
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$INSTDIR cannot be written to without administrator rights.$\r$\n$\r$\nThe viewer saves the levels it extracts beside itself, so pick a folder of your own, such as the one suggested."
    Abort
  ${EndIf}
  Delete "$0"
  ${If} $1 == 1
    RMDir "$INSTDIR"
  ${EndIf}
FunctionEnd

Function CreateDesktopShortcut
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${EXE_NAME}"
FunctionEnd

; Runs one way of starting Python (as the viewer tries them, desktop/setup.ts) and sets $R0 to 1 when it is 3.8 or newer.
!macro TRY_PYTHON COMMAND LABEL
  ${If} $R0 != 1
    nsExec::ExecToStack '${COMMAND} -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)"'
    Pop $0 ; exit code, or "error" when it could not start
    Pop $1 ; output
    ${If} $0 == 0
      StrCpy $R0 1
      DetailPrint "Python 3.8 or newer found (${LABEL})"
    ${EndIf}
  ${EndIf}
!macroend

Function CheckPython
  StrCpy $R0 0
  !insertmacro TRY_PYTHON '"py" -3' "py -3"
  !insertmacro TRY_PYTHON '"python"' "python"
  !insertmacro TRY_PYTHON '"python3"' "python3"
  ${If} $R0 != 1
    DetailPrint "Python 3.8 or newer was not found"
    MessageBox MB_OK|MB_ICONINFORMATION "Python 3.8 or newer was not found.$\r$\n$\r$\nThe viewer needs it to extract the levels from your game. Install it from python.org (tick $\"Add python.exe to PATH$\"), then start the viewer." /SD IDOK
  ${EndIf}
FunctionEnd

Section "Install"
  SetShellVarContext current
  Call WaitUntilClosed

  ; An earlier install in this folder: its own uninstaller removes its files first, silently, which keeps the
  ; extracted levels and the settings. Both files must be there, so another program's uninstaller is never run.
  StrCpy $DesktopShortcutBefore 0
  ${If} ${FileExists} "$DESKTOP\${APP_NAME}.lnk"
    StrCpy $DesktopShortcutBefore 1
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${UNINSTALL_EXE}"
  ${AndIf} ${FileExists} "$INSTDIR\${EXE_NAME}"
    DetailPrint "Removing the files of the version installed before"
    ExecWait '"$INSTDIR\${UNINSTALL_EXE}" /S _?=$INSTDIR' $0
    Delete "$INSTDIR\${UNINSTALL_EXE}"
  ${EndIf}

  !include "${LISTS_DIR}\install-files.nsh"
  SetOutPath "$INSTDIR\licenses"
  File "/oname=NSIS-COPYING.txt" "${NSISDIR}\COPYING"
  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\${UNINSTALL_EXE}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${EXE_NAME}"
  ${If} $DesktopShortcutBefore == 1
    Call CreateDesktopShortcut
  ${EndIf}

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "walle-geometry"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${EXE_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALL_EXE}"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALL_EXE}" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${PROGRAM_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1

  Call CheckPython
SectionEnd

; ----------------------------------------------------------------------------- uninstall
Section "Uninstall"
  SetShellVarContext current
  Call un.WaitUntilClosed

  ; Python writes this folder when the extractor is run by hand (the viewer runs it without). It holds nothing but
  ; compiled copies of the extractor, and it would keep the folders above it from being removed.
  RMDir /r "$INSTDIR\resources\extractor\walle_geo\__pycache__"
  Delete "$INSTDIR\licenses\NSIS-COPYING.txt" ; before the list, which then removes the empty licenses folder
  !include "${LISTS_DIR}\uninstall-files.nsh"
  Delete "$INSTDIR\${UNINSTALL_EXE}"
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"

  ; The person's own data: only on a yes (a silent uninstall, as an upgrade runs it, keeps both).
  ${If} ${FileExists} "$INSTDIR\${LEVEL_DIR}\*.*"
  ${OrIf} ${FileExists} "${SETTINGS_DIR}\*.*"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete the levels you extracted and the viewer's settings (camera bookmarks, keys, folders)?$\r$\n$\r$\nLevels: $INSTDIR\${LEVEL_DIR}$\r$\nSettings: ${SETTINGS_DIR}$\r$\n$\r$\nChoose No to keep them for a later install. The levels can always be extracted again from the game." /SD IDNO IDNO keep
    RMDir /r "$INSTDIR\${LEVEL_DIR}"
    RMDir /r "${SETTINGS_DIR}"
    keep:
  ${EndIf}

  RMDir "$INSTDIR" ; only when nothing else is left in it
SectionEnd
