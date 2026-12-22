#ifndef AppVersion
  #define AppVersion "4.6.3"
#endif

#ifdef Classic
  #define ProductTitle "LENLU DLP Classic"
#else
  #define ProductTitle "LENLU DLP"
#endif

[Setup]
#ifdef Classic
AppId={{D8429C2A-236C-46EE-80C1-4134431EC902}
LicenseFile=..\desktop\terms.txt
#else
AppId={{8F4C2A1E-7B9D-4E3A-9C1F-5D2B8E4A6C01}
#endif
AppName={#ProductTitle}
AppVersion={#AppVersion}
AppVerName={#ProductTitle} {#AppVersion}
VersionInfoProductName={#ProductTitle}
VersionInfoProductVersion={#AppVersion}.0
VersionInfoProductTextVersion={#AppVersion}
AppPublisher=Lenlu Groups
AppPublisherURL=https://lenlu.me
AppSupportURL=https://ogd.lenlu.me/dlp
AppUpdatesURL=https://ogd.lenlu.me/dlp
DefaultDirName={autopf}\{#ProductTitle}
DefaultGroupName={#ProductTitle}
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
Name: "{group}\{#ProductTitle}"; Filename: "{app}\Lenlu-DLP.exe"; IconFilename: "{app}\app_icon.ico"
Name: "{group}\{cm:UninstallProgram,{#ProductTitle}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#ProductTitle}"; Filename: "{app}\Lenlu-DLP.exe"; IconFilename: "{app}\app_icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\Lenlu-DLP.exe"; Description: "{cm:LaunchProgram,{#ProductTitle}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Lenlu-DLP.exe"; Flags: nowait; Check: ShouldRestart

[Code]
function ShouldRestart: Boolean;
begin
  Result := ExpandConstant('{param:LENLURESTART|0}') = '1';
end;
