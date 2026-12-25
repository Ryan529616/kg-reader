; The installer for Windows, made by tools/pack.mjs from the same folder the zip holds. For one user, without administrator rights.
;   ISCC /DVersion=0.2.0 /DSource="…\tmp\pack\KG Reader" /DOut="…\tmp\pack" app\setup.iss
; Questions, highlights and settings are in %LOCALAPPDATA%\KG Reader, away from the program: an update never touches them, and removing the program asks first.
; Without a window: setup /VERYSILENT, and unins000.exe /VERYSILENT keeps them unless /DELETEDATA is given.
; Tests give other values for these three, so that they never touch a KG Reader that is installed.
#ifndef Id
  #define Id "{6C1D0B0E-5A57-4C0B-9E0B-2F1B7F6C4A21}"
#endif
#ifndef Link
  #define Link "KG Reader"
#endif
#ifndef Packing
  #define Packing "lzma2/max"
#endif
[Setup]
AppId={{#Id}
AppName=KG Reader
AppVersion={#Version}
AppVerName=KG Reader {#Version}
AppPublisher=Ryan529616
AppPublisherURL=https://github.com/Ryan529616/kg-reader
AppSupportURL=https://github.com/Ryan529616/kg-reader/issues
VersionInfoVersion={#Version}
DefaultDirName={autopf}\KG Reader
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DisableProgramGroupPage=yes
DisableWelcomePage=yes
DisableDirPage=auto
DisableReadyPage=yes
CloseApplications=no
UsePreviousTasks=yes
WizardStyle=modern
SetupIconFile=icon.ico
WizardSmallImageFile=icon.png
WizardImageFile=side.png
UninstallDisplayIcon={app}\KGReader.exe
UninstallDisplayName=KG Reader
OutputDir={#Out}
OutputBaseFilename=KG-Reader-{#Version}-setup
Compression={#Packing}
SolidCompression=yes
LanguageDetectionMethod=uilanguage
ShowLanguageDialog=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zh"; MessagesFile: "compiler:Default.isl,setup-zh.isl"

[CustomMessages]
en.Desktop=Put an icon on the desktop
zh.Desktop=在桌面放一個圖示
en.Start=Open KG Reader
zh.Start=打開 KG Reader
en.StillOpen=KG Reader is still open. Right-click its icon at the bottom right of the screen, choose “Quit”, and then select Retry.
zh.StillOpen=KG Reader 還開著。在螢幕右下角的圖示上按右鍵，選「結束」，再按「重試」。
en.DeleteData=Also delete your questions, highlights and settings?%n%nThey are in %1.%n%nChoose No to keep them for the next time you install KG Reader. Your PDF files are never deleted.
zh.DeleteData=問答、畫線和設定也要一起刪掉嗎？%n%n它們放在 %1。%n%n選「否」就留著，下次安裝 KG Reader 還在。你的 PDF 檔案不會被刪掉。

en.Strange=There are other files in this folder. Choose an empty folder, or one that does not exist yet.
zh.Strange=這個資料夾裡有別的檔案。請選空的資料夾，或還不存在的資料夾。

[Messages]
en.SelectTasksLabel2=Choose what else to do, and then select Install.

[Tasks]
Name: "desktop"; Description: "{cm:Desktop}"; Flags: unchecked

[Dirs]
; also taken away again when it was there, empty, before
Name: "{app}"; Flags: uninsalwaysuninstall

[InstallDelete]
; what an older version put here and this one may no longer have; only over a KG Reader that is there
Type: filesandordirs; Name: "{app}\server"; Check: Updating
Type: filesandordirs; Name: "{app}\web"; Check: Updating
Type: filesandordirs; Name: "{app}\locales"; Check: Updating
Type: filesandordirs; Name: "{app}\node_modules"; Check: Updating
Type: filesandordirs; Name: "{app}\licenses"; Check: Updating

[Files]
; the program first: with it there, the folder is known as this program's own, also when the rest was cut off
Source: "{#Source}\KGReader.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Source}\*"; Excludes: "\KGReader.exe"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#Link}"; Filename: "{app}\KGReader.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\{#Link}"; Filename: "{app}\KGReader.exe"; WorkingDir: "{app}"; Tasks: desktop

[Run]
Filename: "{app}\KGReader.exe"; Description: "{cm:Start}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\KGReader.exe"; Parameters: "--forget"; Flags: runhidden waituntilterminated; RunOnceId: "forget"

[Code]
var Update: Boolean;

function Updating: Boolean;
begin
  Result := Update;
end;

{ A program that runs cannot be opened for writing. }
function Free(const F: String): Boolean;
var S: TFileStream;
begin
  Result := not FileExists(F);
  if not Result then try
    S := TFileStream.Create(F, fmOpenReadWrite or fmShareExclusive);
    S.Free;
    Result := True;
  except
  end;
end;

{ Asks the KG Reader in this folder to end, and waits until it has. }
function Quit(const Dir: String; Silent: Boolean): Boolean;
var Exe: String; Code, I: Integer;
begin
  Exe := Dir + '\KGReader.exe';
  repeat
    Result := Free(Exe) and Free(Dir + '\runtime\node.exe');
    if not Result then begin
      Exec(Exe, '--quit', Dir, SW_HIDE, ewWaitUntilTerminated, Code);
      for I := 1 to 75 do begin
        Result := Free(Exe) and Free(Dir + '\runtime\node.exe');
        if Result then break;
        Sleep(200);
      end;
    end;
  until Result or Silent or (MsgBox(CustomMessage('StillOpen'), mbError, MB_RETRYCANCEL) <> IDRETRY);
end;

{ A folder with other things in it: an update would later delete those that have the name of a folder of the program. }
function Strange(const Dir: String): Boolean;
var F: TFindRec;
begin
  Result := False;
  if FileExists(Dir + '\KGReader.exe') or (CompareText(Dir, ExpandConstant('{autopf}\KG Reader')) = 0) then exit;
  if FindFirst(Dir + '\*', F) then try
    repeat
      Result := (F.Name <> '.') and (F.Name <> '..');
    until Result or not FindNext(F);
  finally
    FindClose(F);
  end;
end;

{ Without a window, PrepareToInstall says no instead. }
function NextButtonClick(Page: Integer): Boolean;
begin
  Result := (Page <> wpSelectDir) or WizardSilent or not Strange(WizardDirValue);
  if not Result then MsgBox(CustomMessage('Strange'), mbError, MB_OK);
end;

{ The last page before the files are copied: its button says so. }
procedure CurPageChanged(Page: Integer);
begin
  if Page = wpSelectTasks then WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if Strange(ExpandConstant('{app}')) then begin
    Result := CustomMessage('Strange');
    exit;
  end;
  Update := FileExists(ExpandConstant('{app}\KGReader.exe')) and DirExists(ExpandConstant('{app}\server'));
  if not Quit(ExpandConstant('{app}'), WizardSilent) then Result := CustomMessage('StillOpen');
end;

function InitializeUninstall: Boolean;
begin
  Result := Quit(ExpandConstant('{app}'), UninstallSilent);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var Data: String; I: Integer; Gone: Boolean;
begin
  if Step <> usPostUninstall then exit;
  Data := ExpandConstant('{localappdata}\KG Reader');
  if not DirExists(Data) then exit;
  if UninstallSilent then begin
    Gone := False;
    for I := 1 to ParamCount do if CompareText(ParamStr(I), '/DELETEDATA') = 0 then Gone := True;
  end else
    Gone := MsgBox(FmtMessage(CustomMessage('DeleteData'), [Data]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
  if Gone then DelTree(Data, True, True, True);
end;
