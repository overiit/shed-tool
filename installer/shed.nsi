Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 128
SetDatablockOptimize on
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
!include "Sections.nsh"

!ifdef SMOKE
  !define REGKEY "Software\${SMOKE}\Uninstall"
  !define ENVKEY "Software\${SMOKE}\Environment"
  !define TARGET "${TESTDIR}\bin"
  !define LINK "${TESTDIR}\Shed.lnk"
  !define MUTEX "${SMOKE}"
!else
  !define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Shed"
  !define ENVKEY "Environment"
  !define TARGET "$LOCALAPPDATA\Shed\bin"
  !define LINK "$SMPROGRAMS\Shed.lnk"
  !define MUTEX "overiit.Shed.Setup"
!endif

Name "Shed"
Caption "Shed ${VERSION} Setup"
OutFile "${OUTPUT}"
InstallDir "${TARGET}"
BrandingText "Shed ${VERSION}"
VIProductVersion "${FILEVERSION}"
VIAddVersionKey "ProductName" "Shed"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "Shed Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright ${PUBLISHER}"
VIAddVersionKey "OriginalFilename" "Shed-Setup-x64.exe"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Shed ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Set up Shed for your Windows account. This includes the desktop app, command line, agent, sync server and runner.$\r$\n$\r$\nClose Shed and stop active services before updating. Your projects and settings will be kept.$\r$\n$\r$\nInstallation folder$\r$\n$INSTDIR"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\shed-desktop.exe"
!define MUI_FINISHPAGE_TEXT "Shed is ready. Open a new terminal to use the command line. Install Git for local repositories and sign in to your preferred agent in AI accounts."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Action
Var PathOption
Var Params
Var NotifyFailure

!macro StopWith CODE TEXT
  ${If} $NotifyFailure == "yes"
    MessageBox MB_OK|MB_ICONSTOP "${TEXT}"
  ${Else}
    MessageBox MB_OK|MB_ICONSTOP "${TEXT}" /SD IDOK
  ${EndIf}
  SetErrorLevel ${CODE}
  Quit
!macroend

!macro Begin
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${TARGET}"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\${MUTEX}") p .r0 ?e'
  Pop $1
  ${If} $0 == 0
  ${OrIf} $1 == 183
    !insertmacro StopWith 1618 "Another Shed setup is running. Please wait for it to finish."
  ${EndIf}
!macroend

!macro Maintain
  SetOutPath "$PLUGINSDIR"
  File "/oname=maintenance.exe" "${HELPER}"
  retry:
  ClearErrors
  ExecWait '"$PLUGINSDIR\maintenance.exe" "$Action" "$INSTDIR" "${REGKEY}" "${ENVKEY}" "${VERSION}" "${PUBLISHER}" "$PathOption"' $0
  ${If} ${Errors}
    !insertmacro StopWith 1603 "Could not start Shed maintenance. Check your Windows security settings."
  ${ElseIf} $0 == 32
    ${If} $Action == "update"
      !insertmacro StopWith 32 "Shed files are in use. Close the desktop, stop any active Shed services and commands, then try again."
    ${Else}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Shed files are in use. Close the desktop and stop any active Shed services and commands, then choose Retry." /SD IDCANCEL IDRETRY retry
      SetErrorLevel 32
      Quit
    ${EndIf}
  ${ElseIf} $0 == 1638
    !insertmacro StopWith 1638 "A newer version of Shed is installed. Download the latest setup."
  ${ElseIf} $0 != 0
    !insertmacro StopWith $0 "Shed setup failed (Windows error $0). Check free space and permissions for $INSTDIR."
  ${EndIf}
  !ifndef SMOKE
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=2000
  !endif
!macroend

Section "Shed desktop and tools" Main
  SectionIn RO
  !ifndef SMOKE
    ReadRegStr $0 HKLM "Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
      ${If} $0 == ""
      ${OrIf} $0 == "0.0.0.0"
        DetailPrint "Installing Microsoft Edge WebView2 Runtime"
        SetOutPath "$PLUGINSDIR"
        File "/oname=WebView2Setup.exe" "${WEBVIEW}"
        ClearErrors
        ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $1
        ${If} ${Errors}
        ${OrIf} $1 != 0
          !insertmacro StopWith 1603 "Microsoft WebView2 is required. Check your internet connection or install the WebView2 Runtime, then retry."
        ${EndIf}
      ${EndIf}
    ${EndIf}
  !endif
  SetOutPath "$PLUGINSDIR\payload"
  File "${PACKAGE}\shed-desktop.exe"
  File "${PACKAGE}\shed.exe"
  File "${PACKAGE}\shed-agent.exe"
  File "${PACKAGE}\shed-runner.exe"
  File "${PACKAGE}\shed-sync.exe"
  WriteUninstaller "$PLUGINSDIR\payload\Uninstall.exe"
SectionEnd

Section "Add Shed to my PATH" Path
SectionEnd

Section -Finish
  ${If} $PathOption == ""
    ${If} ${SectionIsSelected} ${Path}
      StrCpy $PathOption "add"
    ${Else}
      StrCpy $PathOption "remove"
    ${EndIf}
  ${EndIf}
  !insertmacro Maintain
  SetOutPath "$INSTDIR"
  CreateShortcut "${LINK}" "$INSTDIR\shed-desktop.exe"
  ${If} $Action == "update"
    ClearErrors
    Exec '"$INSTDIR\shed-desktop.exe"'
    ${If} ${Errors}
      !insertmacro StopWith 2 "Shed was updated, but it could not start automatically. Open Shed from the Start menu."
    ${EndIf}
  ${EndIf}
  SetErrorLevel 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${Main} "Install the desktop and all four command line tools together."
  !insertmacro MUI_DESCRIPTION_TEXT ${Path} "Use shed, shed-sync and shed-runner from any new terminal."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  ${IfNot} ${RunningX64}
    !insertmacro StopWith 1633 "Shed needs 64-bit Windows."
  ${EndIf}
  !insertmacro Begin
  StrCpy $Action "install"
  ClearErrors
  ReadRegDWORD $0 HKCU "${REGKEY}" "PathEnabled"
  ${IfNot} ${Errors}
  ${AndIf} $0 == 0
    !insertmacro UnselectSection ${Path}
  ${EndIf}
  ${GetParameters} $Params
  ClearErrors
  ${GetOptions} $Params "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $Action "update"
    StrCpy $PathOption "keep"
    ${IfNot} ${Silent}
      StrCpy $NotifyFailure "yes"
    ${EndIf}
    SetSilent silent
  ${EndIf}
  ClearErrors
  ${GetOptions} $Params "/NOPATH" $0
  ${IfNot} ${Errors}
    StrCpy $PathOption "remove"
    !insertmacro UnselectSection ${Path}
    !insertmacro SetSectionFlag ${Path} ${SF_RO}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro Begin
FunctionEnd

Section "Uninstall"
  StrCpy $Action "remove"
  StrCpy $PathOption "remove"
  !insertmacro Maintain
  Delete "${LINK}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  SetErrorLevel 0
SectionEnd
