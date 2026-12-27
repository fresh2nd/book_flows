; Inno Setup Script — Maquetador Editorial (Windows)
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{7E8C3B2A-4D91-4B5F-9A1C-8E2D5F6A1B0C}
AppName=Maquetia
AppVersion={#AppVersion}
AppPublisher=Maquetia
DefaultDirName={localappdata}\Programs\MaquetadorEditorial
DefaultGroupName=Maquetador Editorial
PrivilegesRequired=lowest
OutputDir=..\..\dist
OutputBaseFilename=MaquetadorEditorial-Setup-v{#AppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=yes

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el Escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "..\..\dist\MaquetadorEditorial\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Maquetia"; Filename: "{app}\MaquetadorEditorial.exe"
Name: "{group}\Desinstalar Maquetia"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Maquetia"; Filename: "{app}\MaquetadorEditorial.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\MaquetadorEditorial.exe"; Description: "Abrir Maquetia"; Flags: nowait postinstall skipifsilent
