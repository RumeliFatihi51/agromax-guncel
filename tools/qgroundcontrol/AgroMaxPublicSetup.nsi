Unicode true
Name "AgroMax OS"
OutFile "${INSTALLER}"
InstallDir "$LOCALAPPDATA\Programs\AgroMax OS"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Page directory
Page instfiles

Section "AgroMax OS"
  SetOutPath "$INSTDIR"
  File /r "${BUNDLE}\*"
  CreateShortcut "$SMPROGRAMS\AgroMax OS.lnk" "$INSTDIR\AgroMax OS.exe"
SectionEnd
