# Re-establish the independent backup destination:
#   Windows -> SMB (WSL Samba) -> SSHFS -> Tencent Cloud host /srv/dsh-bili-backups
# Safe to re-run. Run as the normal Windows user (no admin required).
$ErrorActionPreference = 'Continue'
$env:WSL_UTF8 = '1'
$wslKey = '/home/keen2206/.ssh/win1.pem'

function WslOut([string]$cmd) {
  $out = & wsl.exe -e bash -lc $cmd 2>$null
  return (($out | Out-String).Trim())
}

Write-Host '[1/4] WSL distro + sshfs mount ...'
$mounted = WslOut 'mountpoint -q /home/keen2206/dsh-bili-backups && echo MOUNTED || echo MISSING'
if ($mounted -notmatch 'MOUNTED') {
  # Clean up any broken FUSE mount ("Transport endpoint is not connected") or hung sshfs first
  & wsl.exe -u keen2206 -e bash -lc "fusermount3 -uz /home/keen2206/dsh-bili-backups 2>/dev/null || fusermount -uz /home/keen2206/dsh-bili-backups 2>/dev/null || true; pkill -u keen2206 -f 'sshfs ubuntu@42.193.20.17' 2>/dev/null || true; mkdir -p /home/keen2206/dsh-bili-backups" 2>$null | Out-Null

  # Pre-check SSH connectivity so TUN/VPN hijack or network timeout is reported clearly without breaking the FUSE mountpoint
  $sshCheck = & wsl.exe -u keen2206 -e bash -lc "ssh -o BatchMode=yes -o ConnectTimeout=8 -o ConnectionAttempts=1 -o StrictHostKeyChecking=accept-new -i $wslKey ubuntu@42.193.20.17 'echo SSH_OK' 2>&1"
  $sshCheckText = ($sshCheck | Where-Object { $_ -notmatch '^wsl:\s' }) -join "`n"
  if ($sshCheckText -notmatch 'SSH_OK') {
    Write-Host "  [ERROR] SSH connection to ubuntu@42.193.20.17:22 failed:" -ForegroundColor Red
    Write-Host "  $sshCheckText" -ForegroundColor Yellow
    Write-Host "  Hint: If a TUN VPN/proxy (e.g. jilianyun) is active on Windows, add 42.193.20.17 to its Direct/Bypass list or disable TUN mode." -ForegroundColor Cyan
    throw 'sshfs mount failed (SSH unreachable)'
  }

  $sshfsErr = & wsl.exe -u keen2206 -e bash -lc "sshfs ubuntu@42.193.20.17:/srv/dsh-bili-backups /home/keen2206/dsh-bili-backups -o IdentityFile=$wslKey -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o ConnectionAttempts=1 -o reconnect -o ServerAliveInterval=15 -o allow_other 2>&1"
  $mounted = WslOut 'mountpoint -q /home/keen2206/dsh-bili-backups && echo MOUNTED || echo MISSING'
  if ($mounted -notmatch 'MOUNTED') {
    $errText = ($sshfsErr | Where-Object { $_ -notmatch '^wsl:\s' }) -join "`n"
    if ($errText) { Write-Host "  [ERROR] sshfs stderr: $errText" -ForegroundColor Red }
    throw 'sshfs mount failed'
  }
}
Write-Host '  sshfs mount ok'

Write-Host '[2/4] Samba share (WSL) ...'
$sambaUp = WslOut "ss -ltn | grep -q ':445' && echo UP || echo DOWN"
if ($sambaUp -notmatch 'UP') {
  & wsl.exe -u root -e bash /mnt/d/Workespace/xiaofeiyu/.dsh-probe/setup-samba-wsl.sh 2>$null | Out-Host
}
Write-Host '  samba ok'

Write-Host '[3/4] Resolve WSL IP and map SMB share ...'
$ip = ((WslOut 'hostname -I') -split '\s+')[0]
if (-not $ip) { throw 'cannot resolve WSL IP' }
$share = "\\$ip\dsh-bili-backups"
$passFile = Join-Path $PSScriptRoot 'smb-pass.txt'
$pw = (Get-Content $passFile -Raw).Trim()
& cmd.exe /c "net use `"$share`" /delete /y" 2>$null | Out-Null
& cmd.exe /c "net use `"\\$ip\IPC$`" /delete /y" 2>$null | Out-Null
$netUseOut = & cmd.exe /c "net use `"$share`" /user:bili $pw /persistent:no 2>&1"
if (Test-Path $share) {
  Write-Host "  mapped: $share"
} else {
  if ($netUseOut) { Write-Host ("  [ERROR] net use: " + ($netUseOut -join ' ')) -ForegroundColor Red }
  throw "SMB share not reachable: $share"
}

Write-Host '[4/4] Write/read check ...'
$probe = Join-Path $share '.mount-probe.txt'
Set-Content -Path $probe -Value (Get-Date -Format o) -Encoding ascii
$value = Get-Content $probe -Raw
if (-not $value) { throw 'write/read probe failed' }
& cmd.exe /c "del `"$probe`"" 2>$null | Out-Null
Write-Host '  write/read ok'
Write-Host ''
Write-Host "BACKUP_DESTINATION=$share"
