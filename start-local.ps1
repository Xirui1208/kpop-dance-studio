param([switch]$Stop, [switch]$NoWindow)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$candidates = @($env:KPOP_SAM3D_PROJECT, (Join-Path $repo 'extractor'), $repo, (Split-Path $repo), (Split-Path (Split-Path $repo)))
$project = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ '.venv/Scripts/python.exe')) -and (Test-Path -LiteralPath (Join-Path $_ 'motion_extractor')) } | Select-Object -First 1
if (-not $project) { throw 'SAM3D environment not found. Set KPOP_SAM3D_PROJECT to the extraction project folder.' }
$env:KPOP_SAM3D_PROJECT = $project
$env:PYTHONUTF8 = '1'
$data = Join-Path $repo 'local-data'
New-Item -ItemType Directory -Path $data -Force | Out-Null
$python = Join-Path $project '.venv/Scripts/python.exe'
$entry = Join-Path $repo 'server/local_app.py'
if ($Stop) {
    & $python $entry --stop
    if ($LASTEXITCODE -ne 0) { throw 'Cannot stop now. Wait for active extraction jobs, then retry.' }
    exit
}
$arguments = '"' + $entry + '"'
if ($NoWindow) { $arguments += ' --no-window' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput (Join-Path $data "launch-$stamp.log") -RedirectStandardError (Join-Path $data "launch-$stamp.error.log") | Out-Null
$ready = $false
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    $state = Join-Path $data 'service.json'
    if (Test-Path -LiteralPath $state) {
        try {
            $info = Get-Content -LiteralPath $state -Raw | ConvertFrom-Json
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$($info.port)/api/health" -TimeoutSec 2
            if ($health.instance -eq $info.instance) { $ready = $true; Write-Host "Local app ready: http://127.0.0.1:$($info.port)/"; break }
        } catch { }
    }
}
if (-not $ready) { throw "Startup failed. See $data/launch-$stamp.error.log" }
