; Registers the browser so Windows offers it in "Default apps".
!macro customInstall
  WriteRegStr SHCTX "Software\Classes\SessionBrowserURL" "" "Session Browser URL"
  WriteRegStr SHCTX "Software\Classes\SessionBrowserURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser" "" "Session Browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser\Capabilities" "ApplicationName" "Session Browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser\Capabilities" "ApplicationDescription" "Session Browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser\Capabilities\URLAssociations" "http" "SessionBrowserURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\SessionBrowser\Capabilities\URLAssociations" "https" "SessionBrowserURL"
  WriteRegStr SHCTX "Software\RegisteredApplications" "SessionBrowser" "Software\Clients\StartMenuInternet\SessionBrowser\Capabilities"
!macroend
!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\SessionBrowserURL"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\SessionBrowser"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "SessionBrowser"
!macroend
