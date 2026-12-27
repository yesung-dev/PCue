# Downloads the official mpv Windows build into src-tauri/sidecars (bundled with the app).
# Keep $Version in sync with THIRD_PARTY_NOTICES.md.
param([string]$Version = "0.42.0")
$ErrorActionPreference = "Stop"

$notice = Join-Path $PSScriptRoot "..\..\..\THIRD_PARTY_NOTICES.md"
if (-not (Test-Path $notice)) { throw "THIRD_PARTY_NOTICES.md not found" }
if ((Get-Content $notice -Raw) -notmatch [regex]::Escape("mpv $Version")) {
  throw "THIRD_PARTY_NOTICES.md does not mention mpv $Version"
}

$dest = Join-Path $PSScriptRoot "..\src-tauri\sidecars"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
if (Test-Path (Join-Path $dest "mpv.exe")) {
  Write-Host "mpv already present in $dest"
  exit 0
}

$url = "https://github.com/mpv-player/mpv/releases/download/v$Version/mpv-v$Version-x86_64-pc-windows-msvc.zip"
$zip = Join-Path $env:TEMP "mpv-$Version.zip"
$tmp = Join-Path $env:TEMP "mpv-$Version"
Write-Host "Downloading $url"
Invoke-WebRequest -Uri $url -OutFile $zip
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Expand-Archive -Path $zip -DestinationPath $tmp

foreach ($name in "mpv.exe", "vulkan-1.dll") {
  $file = Get-ChildItem -Path $tmp -Recurse -Filter $name | Select-Object -First 1
  if (-not $file) { throw "$name not found in archive" }
  Copy-Item $file.FullName $dest -Force
}
Write-Host "mpv $Version -> $dest"
