#ifndef AppVersion
  #define AppVersion "4.0.0"
#endif

[Setup]
AppId={{8F4C2A1E-7B9D-4E3A-9C1F-5D2B8E4A6C01}
AppName=LENLU DLP
AppVersion={#AppVersion}
AppVerName=LENLU DLP {#AppVersion}
AppPublisher=LENLU
AppPublisherURL=https://github.com/lenluarun/lenlu-dlp
AppSupportURL=https://github.com/lenluarun/lenlu-dlp/releases
AppUpdatesURL=https://github.com/lenluarun/lenlu-dlp/releases
DefaultDirName={autopf}\LENLU DLP
DefaultGroupName=LENLU DLP
AllowNoIcons=yes
PrivilegesRequired=lowest
OutputDir=.
OutputBaseFilename=LENLU_DLP_Setup_{#AppVersion}
SetupIconFile=..\landing\assets\icons\app_icon.ico
UninstallDisplayIcon={app}\main_app.exe
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\dist\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\LENLU DLP"; Filename: "{app}\main_app.exe"; IconFilename: "{app}\landing\assets\icons\app_icon.ico"
Name: "{group}\{cm:UninstallProgram,LENLU DLP}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\LENLU DLP"; Filename: "{app}\main_app.exe"; IconFilename: "{app}\landing\assets\icons\app_icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\main_app.exe"; Description: "{cm:LaunchProgram,LENLU DLP}"; Flags: nowait postinstall skipifsilent
