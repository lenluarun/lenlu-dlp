#ifndef AppVersion
  #define AppVersion "4.6.1"
#endif

[Setup]
AppId={{8F4C2A1E-7B9D-4E3A-9C1F-5D2B8E4A6C01}
AppName=LENLU DLP
AppVersion={#AppVersion}
AppVerName=LENLU DLP {#AppVersion}
AppPublisher=Lenlu Groups
AppPublisherURL=https://lenlu.me
AppSupportURL=https://ogd.lenlu.me/dlp
AppUpdatesURL=https://ogd.lenlu.me/dlp
DefaultDirName={autopf}\LENLU DLP
DefaultGroupName=LENLU DLP
AllowNoIcons=yes
PrivilegesRequired=lowest
OutputDir=.
OutputBaseFilename=Lenlu-DLP-{#AppVersion}-Windows-x64
SetupIconFile=..\landing\assets\icons\app_icon.ico
UninstallDisplayIcon={app}\Lenlu-DLP.exe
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
Source: "..\landing\assets\icons\app_icon.ico"; DestDir: "{app}"
Source: "..\dist\Lenlu-DLP.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\resources\*"; DestDir: "{app}\resources"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\LENLU DLP"; Filename: "{app}\Lenlu-DLP.exe"; IconFilename: "{app}\app_icon.ico"
Name: "{group}\{cm:UninstallProgram,LENLU DLP}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\LENLU DLP"; Filename: "{app}\Lenlu-DLP.exe"; IconFilename: "{app}\app_icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\Lenlu-DLP.exe"; Description: "{cm:LaunchProgram,LENLU DLP}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Lenlu-DLP.exe"; Flags: nowait; Check: ShouldRestart

[Code]
function ShouldRestart: Boolean;
begin
  Result := ExpandConstant('{param:LENLURESTART|0}') = '1';
end;
