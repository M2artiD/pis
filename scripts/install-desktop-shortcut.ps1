param(
  [string]$SourceDir = (Join-Path $PSScriptRoot '..\dist'),
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'pis-desktop'),
  [string]$ShortcutName = 'pis Desktop'
)

$ErrorActionPreference = 'Stop'

$sourceDirPath = (Resolve-Path -LiteralPath $SourceDir).Path
$source = Join-Path $sourceDirPath 'pis-desktop.exe'
$sourceInfo = Get-Item -LiteralPath $source -ErrorAction Stop
if ($sourceInfo.PSIsContainer -or $sourceInfo.Length -lt 50MB -or -not (Test-Path -LiteralPath (Join-Path $sourceDirPath 'resources'))) {
  throw "Complete Electron runtime is missing or unexpectedly small: $sourceDirPath"
}

$installRootPath = [IO.Path]::GetFullPath($InstallRoot)
New-Item -ItemType Directory -Force -Path $installRootPath | Out-Null
$target = Join-Path $installRootPath 'pis-desktop.exe'
Get-ChildItem -Force -LiteralPath $sourceDirPath | Copy-Item -Destination $installRootPath -Recurse -Force

$desktopDir = [Environment]::GetFolderPath('Desktop')
$programsDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'pis'
New-Item -ItemType Directory -Force -Path $programsDir | Out-Null
$desktopShortcut = Join-Path $desktopDir "$ShortcutName.lnk"
$startShortcut = Join-Path $programsDir "$ShortcutName.lnk"

$shell = New-Object -ComObject WScript.Shell
foreach ($shortcutPath in @($desktopShortcut, $startShortcut)) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $target
  $shortcut.WorkingDirectory = $installRootPath
  $shortcut.IconLocation = "$target,0"
  $shortcut.Description = 'pis private Pi Agent Harness desktop control plane'
  $shortcut.WindowStyle = 1
  if ($shortcutPath -eq $desktopShortcut) { $shortcut.Hotkey = 'CTRL+ALT+P' }
  $shortcut.Save()
}

$sourceHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
$targetHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
if ($sourceHash -ne $targetHash) { throw 'Installed executable hash does not match the build artifact' }

[pscustomobject]@{
  executable = $target
  desktopShortcut = $desktopShortcut
  startMenuShortcut = $startShortcut
  hotkey = 'CTRL+ALT+P'
  sha256 = $targetHash
} | ConvertTo-Json -Compress
