# Run in a fresh PowerShell process. Optionally pass -CompareWith 1d2443b to replay the defaults.
param([string]$CompareWith)

$ErrorActionPreference = 'Stop'
$temp = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))
$env:XDG_CONFIG_HOME = $temp.FullName
$config = New-Item -ItemType Directory -Path (Join-Path $env:XDG_CONFIG_HOME 'acemusic')
# Keep both versions away from the real executable, even if the lookup changes.
$launcher = Join-Path $temp.FullName 'start-windows.ps1'
Copy-Item "$PSScriptRoot/../start-windows.ps1" $launcher
function Get-ItemPropertyValue { return 1 }
function Join-Path($Path, $ChildPath) {
    if ($ChildPath -eq 'app\bin\acemusic.exe') { return 'Invoke-TestAce' }
    Microsoft.PowerShell.Management\Join-Path $Path $ChildPath
}
function Invoke-TestAce {
    $global:LASTEXITCODE = 0
    if ($args[0] -eq 'hardware') {
        return (@{ recommended = $plan } | ConvertTo-Json -Compress)
    }
    $global:command = $args -join ' '
}
function Check-Launch($tier, $mode, $expected, [switch]$Prepare, [switch]$LowMemory,
                      $cap = $null, $lowVram = $null, $autoConfig = $null, $drafter = $null,
                      $allocator = $null, $cudaAllocator = $null) {
    $global:command = ''
    $env:ACEMUSIC_LOW_VRAM = $lowVram
    $env:ACEMUSIC_AUTO_CONFIG = $autoConfig
    $env:ACEMUSIC_AUDIO_VRAM_GIB = $cap
    $env:PYTORCH_ALLOC_CONF = $allocator
    $env:PYTORCH_CUDA_ALLOC_CONF = $cudaAllocator
    $plan = @{ runtime = 'vllm'; tier = "$tier GB"; staged = $false; low_vram = $true; precision = 'int4' }
    if ($tier -eq 16) {
        $plan.precision = 'int8'
        $plan.low_vram = $false
    }
    @{ models = $temp.FullName; launch = @{ mode = $mode }; music_drafter_target = $drafter } | ConvertTo-Json |
        Set-Content -Path (Join-Path $config.FullName 'settings.json') -Encoding UTF8
    if ($LowMemory) {
        & $launcher -Prepare:$Prepare -LowMemory
    } else {
        & $launcher -Prepare:$Prepare
    }
    if ($LASTEXITCODE -ne 0 -or $global:command -ne $expected) {
        throw "$tier GB, $mode expected [$expected], got [$global:command]"
    }
    if ($expected -eq 'serve --staged') {
        if (!$cap) { $cap = '6.5' }
        if (!$allocator -and !$cudaAllocator) { $cudaAllocator = 'expandable_segments:True' }
    }
    if ($env:PYTORCH_ALLOC_CONF -ne $allocator -or $env:PYTORCH_CUDA_ALLOC_CONF -ne $cudaAllocator) {
        throw 'Unexpected allocator setting'
    }
    if ($env:ACEMUSIC_AUDIO_VRAM_GIB -ne $cap) { throw 'Unexpected audio memory cap' }
}

function Check-Defaults($launcher) {
    Check-Launch 8 auto 'serve'
    Check-Launch 8 auto 'serve' -cap '5' -allocator 'expandable_segments:False'
    Check-Launch 8 auto '' -Prepare
    Check-Launch 8 manual 'serve'
    Check-Launch 8 off 'serve'
    Check-Launch 10 auto 'serve'
    Check-Launch 16 auto $fast
    Check-Launch 16 auto $fast -lowVram '0'
    Check-Launch 16 auto 'serve' -lowVram '1'
    Check-Launch 16 auto 'serve' -autoConfig '0'
    Check-Launch 16 auto 'serve' -drafter 'custom'
    Check-Launch 16 auto 'download --precision int4' -Prepare -lowVram '0'
}

try {
    $model = New-Item -ItemType Directory -Path (Join-Path $temp.FullName 'lm-int4')
    foreach ($file in 'config.json', 'model.safetensors') {
        New-Item -ItemType File -Path (Join-Path $model.FullName $file) | Out-Null
    }
    $fast = "serve --backend pytorch --lm-backend nanovllm --target $($model.FullName)"
    if ($CompareWith) {
        $baseline = Join-Path $temp.FullName 'baseline.ps1'
        git -C "$PSScriptRoot/.." show "${CompareWith}:start-windows.ps1" | Set-Content -Path $baseline -Encoding UTF8
        if ($LASTEXITCODE -ne 0) { throw 'Could not read the comparison script' }
        Check-Defaults $baseline
    }
    Check-Defaults $launcher
    Check-Launch 8 auto 'serve --staged' -LowMemory
    Check-Launch 8 auto 'serve --staged' -LowMemory -cap '5' -allocator 'expandable_segments:False'
    Check-Launch 8 auto 'serve --staged' -LowMemory -cudaAllocator 'expandable_segments:False'
    Check-Launch 8 auto '' -LowMemory -Prepare
    Check-Launch 8 manual 'serve' -LowMemory
    Check-Launch 8 off 'serve' -LowMemory
    Check-Launch 8 auto 'serve' -LowMemory -drafter 'custom'
    Check-Launch 8 auto 'serve' -LowMemory -lowVram '0'
    Check-Launch 8 auto 'serve' -LowMemory -lowVram '1'
    Check-Launch 8 auto 'serve' -LowMemory -autoConfig '0'
    Check-Launch 10 auto 'serve' -LowMemory
    Check-Launch 16 auto $fast -LowMemory
    Write-Host 'Windows launch checks passed.'
} finally {
    Remove-Item -LiteralPath $temp.FullName -Recurse -Force
}
