param([string]$Video = 'example.mp4', [string]$Output = 'output/example_sam3d_new', [switch]$NoPreview,
      [ValidateSet(1,2,4)][int]$BatchSize = 4, [ValidateSet("strict","single")][string]$TrackingMode = "single")
$ErrorActionPreference = 'Stop'
$samArguments = @('-m','motion_extractor',$Video,'--backend','sam3d','--output',$Output,'--sam-batch-size',"$BatchSize", "--tracking-mode", $TrackingMode)
if ($NoPreview) { $samArguments += '--no-preview' }
& "$PSScriptRoot/.venv/Scripts/python.exe" @samArguments
if ($LASTEXITCODE -ne 0) { throw 'SAM 3D Body extraction failed; see the error above.' }
