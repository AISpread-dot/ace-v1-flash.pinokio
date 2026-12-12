param([switch]$Prepare, [switch]$LowMemory)

$ErrorActionPreference = 'Stop'
$ace = Join-Path $PSScriptRoot 'app\bin\acemusic.exe'
$policy = Get-ItemPropertyValue 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' LongPathsEnabled -ErrorAction SilentlyContinue
if (!$Prepare -and $policy -ne 1) {
    # vLLM imports and its ahead-of-time compiler cache can both exceed MAX_PATH.
    $setup = & $ace setup --quiet --json
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $python = ($setup | ConvertFrom-Json).python
    $venv = Split-Path (Split-Path $python)
    $revision = Split-Path -Leaf (Split-Path $venv)
    $link = Join-Path $PSScriptRoot ('app\py-' + $revision.Substring(0, 12))
    if (!(Test-Path -LiteralPath $link)) {
        New-Item -ItemType Junction -Path $link -Target $venv | Out-Null
    }
    $env:ACEMUSIC_PYTHON = Join-Path $link 'Scripts\python.exe'
    $env:PYTHONNOUSERSITE = '1'
    $env:VLLM_USE_AOT_COMPILE = '0'
}

# Triton ships a compiler and can use it when the MSVC environment is incomplete.
if ($env:VCINSTALLDIR -and !$env:VCToolsVersion) {
    Remove-Item Env:VCINSTALLDIR
}
# Keep manual settings and custom drafters in control of the launch.
function Get-AutoLaunch {
    $settingsFile = Join-Path $env:XDG_CONFIG_HOME 'acemusic\settings.json'
    if (!(Test-Path -LiteralPath $settingsFile) -or $env:ACEMUSIC_AUTO_CONFIG -eq '0' -or
        $env:ACEMUSIC_LOW_VRAM -eq '1') { return }
    $settings = Get-Content -LiteralPath $settingsFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (!$settings.models -or $settings.music_drafter_target -or
        $settings.launch.mode -in @('manual', 'off')) { return }
    $plan = (& $ace hardware --json | ConvertFrom-Json).recommended
    if ($LowMemory -and !$Prepare -and !$env:ACEMUSIC_LOW_VRAM -and
        $plan.runtime -eq 'vllm' -and $plan.tier -eq '8 GB' -and
        $plan.low_vram -eq $true -and $plan.staged -eq $false) {
        return @{ Staged = $true }
    }
    if ($plan.runtime -eq 'vllm' -and $plan.precision -eq 'int8' -and
        $plan.low_vram -eq $false -and $plan.staged -eq $false) {
        return @{ Models = $settings.models }
    }
}
$launch = Get-AutoLaunch
$models = $launch.Models
if ($Prepare) {
    if ($models) {
        & $ace download --precision int4
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    exit 0
}

# Existing installs may only have the original INT8 checkpoint.
$target = $null
if ($models) {
    foreach ($name in @('lm-int4', 'lm-int8')) {
        $folder = Join-Path $models $name
        if ((Test-Path -LiteralPath (Join-Path $folder 'model.safetensors')) -and
            (Test-Path -LiteralPath (Join-Path $folder 'config.json'))) {
            $target = $folder
            break
        }
    }
}
if ($launch.Staged) {
    # With the LM unloaded, audio can use more than the concurrent plan's 3.5 GiB.
    if (!$env:ACEMUSIC_AUDIO_VRAM_GIB) { $env:ACEMUSIC_AUDIO_VRAM_GIB = '6.5' }
    if (!$env:PYTORCH_ALLOC_CONF -and !$env:PYTORCH_CUDA_ALLOC_CONF) {
        $env:PYTORCH_CUDA_ALLOC_CONF = 'expandable_segments:True'
    }
    Write-Host '8 GB GPU: unloading the language model before rendering audio.'
    & $ace serve --staged
} elseif ($target) {
    & $ace serve --backend pytorch --lm-backend nanovllm --target $target
} else {
    & $ace serve
}
exit $LASTEXITCODE
