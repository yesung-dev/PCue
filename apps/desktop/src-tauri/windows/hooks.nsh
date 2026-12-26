; Explorer verbs and Open with. Does not change the default player.
; Runtime registration in shell.rs refreshes the same HKCU keys on launch.

!macro PCUE_WRITE_VERB ROOT
  WriteRegStr HKCU "${ROOT}\PCue.Add" "" "PCue에 추가"
  WriteRegStr HKCU "${ROOT}\PCue.Add" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${ROOT}\PCue.Add" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${ROOT}\PCue.Add\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --add "%1"'
!macroend

!macro PCUE_WRITE_EXT EXT
  WriteRegStr HKCU "Software\Classes\.${EXT}\OpenWithProgids" "PCue.Media" ""
  !insertmacro PCUE_WRITE_VERB "Software\Classes\SystemFileAssociations\.${EXT}\shell"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".${EXT}" ""
  WriteRegStr HKCU "Software\PCue\Capabilities\FileAssociations" ".${EXT}" "PCue.Media"
!macroend

!macro PCUE_DELETE_EXT EXT
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\PCue.Add"
  DeleteRegValue HKCU "Software\Classes\.${EXT}\OpenWithProgids" "PCue.Media"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\PCue.Media" "" "PCue"
  WriteRegStr HKCU "Software\Classes\PCue.Media\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "Software\Classes\PCue.Media\shell\open" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\PCue.Media\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --add "%1"'

  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "PCue"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --add "%1"'

  WriteRegStr HKCU "Software\RegisteredApplications" "PCue" "Software\PCue\Capabilities"
  WriteRegStr HKCU "Software\PCue\Capabilities" "ApplicationName" "PCue"
  WriteRegStr HKCU "Software\PCue\Capabilities" "ApplicationDescription" "현장용 음원·영상 재생기"

  !insertmacro PCUE_WRITE_VERB "Software\Classes\Directory\shell"

  !insertmacro PCUE_WRITE_EXT "mp3"
  !insertmacro PCUE_WRITE_EXT "wav"
  !insertmacro PCUE_WRITE_EXT "flac"
  !insertmacro PCUE_WRITE_EXT "m4a"
  !insertmacro PCUE_WRITE_EXT "aac"
  !insertmacro PCUE_WRITE_EXT "ogg"
  !insertmacro PCUE_WRITE_EXT "wma"
  !insertmacro PCUE_WRITE_EXT "mp4"
  !insertmacro PCUE_WRITE_EXT "mkv"
  !insertmacro PCUE_WRITE_EXT "mov"
  !insertmacro PCUE_WRITE_EXT "avi"
  !insertmacro PCUE_WRITE_EXT "wmv"
  !insertmacro PCUE_WRITE_EXT "webm"
  !insertmacro PCUE_WRITE_EXT "m4v"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\PCue.Media"
  DeleteRegKey HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\PCue.Add"
  DeleteRegKey HKCU "Software\PCue\Capabilities"
  DeleteRegValue HKCU "Software\RegisteredApplications" "PCue"

  !insertmacro PCUE_DELETE_EXT "mp3"
  !insertmacro PCUE_DELETE_EXT "wav"
  !insertmacro PCUE_DELETE_EXT "flac"
  !insertmacro PCUE_DELETE_EXT "m4a"
  !insertmacro PCUE_DELETE_EXT "aac"
  !insertmacro PCUE_DELETE_EXT "ogg"
  !insertmacro PCUE_DELETE_EXT "wma"
  !insertmacro PCUE_DELETE_EXT "mp4"
  !insertmacro PCUE_DELETE_EXT "mkv"
  !insertmacro PCUE_DELETE_EXT "mov"
  !insertmacro PCUE_DELETE_EXT "avi"
  !insertmacro PCUE_DELETE_EXT "wmv"
  !insertmacro PCUE_DELETE_EXT "webm"
  !insertmacro PCUE_DELETE_EXT "m4v"
!macroend
