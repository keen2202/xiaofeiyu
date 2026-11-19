# TTY helper: plan and confirm pruning all failed backup points (preserving all verified points).
# Run this in a REAL interactive terminal window (Windows Terminal or PowerShell console), NOT inside DSH chat.
# Every --confirm step shows a one-time challenge phrase; type it yourself. Do not let any agent answer it.
param(
  [string]$DataDir = 'C:\Users\22338\.dsh\dsh-bili-unified',
  [int]$KeepFailed = 0
)

$ErrorActionPreference = 'Stop'
Set-Location 'D:\Workespace\xiaofeiyu'

Write-Host '=== [0/4] ensure remote backup destination is mounted and reachable ==='
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.dsh-probe\setup-remote-backup.ps1'
if ($LASTEXITCODE -ne 0) { throw 'setup-remote-backup failed; fix the remote mount before continuing' }

Write-Host ''
Write-Host "=== [1/4] compute fresh failed-only prune plan (--keep-failed $KeepFailed) ==="
$planJson = node cli.mjs backup prune --dry --keep-failed $KeepFailed --failed-only --data-dir $DataDir
if ($LASTEXITCODE -ne 0) { throw 'backup prune --dry failed' }
$plan = $planJson | ConvertFrom-Json
$deleteCount = @($plan.delete).Count
Write-Host ("planId = " + $plan.planId)
Write-Host ("keep (verified) = " + @($plan.keep).Count)
Write-Host ("keepFailed = " + @($plan.keepFailed).Count)
Write-Host ("delete (failed) = " + $deleteCount)

if ($deleteCount -eq 0) {
  Write-Host 'No failed backup points to prune.'
  exit 0
}

Write-Host ''
Write-Host '=== [2/4] execute prune plan (TTY challenge) ==='
node cli.mjs backup prune --plan $plan.planId --confirm --data-dir $DataDir
if ($LASTEXITCODE -ne 0) { throw 'backup prune --confirm failed' }

Write-Host ''
Write-Host '=== [3/4] verify backup status ==='
$statusJson = node cli.mjs backup status --data-dir $DataDir
$statusJson
$status = $statusJson | ConvertFrom-Json
Write-Host ''
Write-Host '=== [4/4] concise result ==='
Write-Host ("points.verified = " + $status.service.points.verified)
Write-Host ("points.failed = " + $status.service.points.failed)
Write-Host ("points.invalid = " + $status.service.points.invalid)
Write-Host ("points.total = " + $status.service.points.total)
