# Flip cutover flags after PARITY.md is fully checked. See docs/CUTOVER.md.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Content -Path (Join-Path $root "docs\cutover.flag") -Value "next`n" -NoNewline
$web = Join-Path $root "PCue-web\cutover.json"
$json = Get-Content $web -Raw | ConvertFrom-Json
$json.track = "next"
($json | ConvertTo-Json -Depth 5) + "`n" | Set-Content $web -NoNewline
Write-Host "cutover.flag + PCue-web/cutover.json → next"
Write-Host "Next: commit, tag v*, confirm desktop-release uploads the installer asset named in cutover.json.nextAsset"
