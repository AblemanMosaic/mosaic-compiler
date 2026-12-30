# Node-free checked-integer Rust expression pilot through Native Calima.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native','wasm','linux','check','lower','calima','explain')][string]$Mode = 'native'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "Rust source missing: $Source" }
. (Join-Path $PSScriptRoot 'profile-source-bound.ps1')
$sourceBytes = Read-NativeProfileFile $Source 'Rust' $Mode
if ($null -eq $sourceBytes) { exit 1 }
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('mosaic-rust-native-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $scratch)
function Invoke-Native([string]$Executable, [byte[]]$Bytes, [string]$Stage) {
    $inputPath = Join-Path $scratch ([Guid]::NewGuid().ToString('N') + '.in')
    $outputPath = Join-Path $scratch ([Guid]::NewGuid().ToString('N') + '.out')
    $errorPath = Join-Path $scratch ([Guid]::NewGuid().ToString('N') + '.err')
    [IO.File]::WriteAllBytes($inputPath, $Bytes)
    $commandLine = '"{0}" < "{1}" > "{2}" 2> "{3}"' -f $Executable, $inputPath, $outputPath, $errorPath
    & $env:ComSpec /d /s /c $commandLine
    $status = $LASTEXITCODE
    if ($status -ne 0) { throw "$Stage refused (exit $status)" }
    [byte[]]$result = [IO.File]::ReadAllBytes($outputPath)
    if ($result.Length -eq 0) { throw "$Stage produced empty output" }
    return $result
}
try {
    $frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/rust_profile_frontend.hlir'))
    $frontendBuild = Invoke-Native $compiler $frontendSource 'Rust frontend build'
    $frontend = Join-Path $scratch 'rust-frontend.exe'
    [IO.File]::WriteAllBytes($frontend, $frontendBuild)
    try { $calimaBytes = Invoke-Native $frontend $sourceBytes 'Rust expression lowering' }
    catch {
        if ($Mode -ne 'explain' -or $_.Exception.Message -ne 'Rust expression lowering refused (exit 13)') { throw }
        $diagnosticSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/rust_profile_diagnostic.hlir'))
        $diagnosticBuild = Invoke-Native $compiler $diagnosticSource 'Rust diagnostic build'
        $diagnostic = Join-Path $scratch 'rust-diagnostic.exe'
        [IO.File]::WriteAllBytes($diagnostic, $diagnosticBuild)
        $recordText = [Text.Encoding]::ASCII.GetString((Invoke-Native $diagnostic $sourceBytes 'Rust diagnostic run'))
        $record = $recordText | ConvertFrom-Json
        if ($record.schema -ne 'mosaic.profile-native-diagnostic.v1' -or
            $record.language -ne 'Rust' -or $record.code -ne 13 -or
            $record.stage -ne 'Rust' -or $record.line -lt 1 -or
            $record.column -lt 1) { throw 'Rust diagnostic malformed' }
        [Console]::Error.Write($recordText)
        exit 1
    }
    $calima = Join-Path $scratch 'program.calima'
    [IO.File]::WriteAllBytes($calima, $calimaBytes)
    if ($Mode -eq 'explain') {
        $calimaOut = Join-Path $scratch 'calima-explain.out'
        $calimaErr = Join-Path $scratch 'calima-explain.err'
        $calimaScript = Join-Path $root 'native/build-calima.ps1'
        $commandLine = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{0}" -Source "{1}" -Output "{2}" -Mode explain -CheckedProfile > "{3}" 2> "{4}"' -f $calimaScript, $calima, $Output, $calimaOut, $calimaErr
        & $env:ComSpec /d /s /c $commandLine
        if ($LASTEXITCODE -eq 0) { Write-Output 'Native Rust accepted'; return }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'native/profile-origin.ps1') -Language Rust -Source $Source -Calima $calima -Diagnostic $calimaErr
        exit $LASTEXITCODE
    }
    if ($Mode -eq 'calima') {
        $outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($outputPath))
        [IO.File]::WriteAllBytes($outputPath, $calimaBytes)
        return
    }
    & (Join-Path $root 'native/build-calima.ps1') `
      -Source $calima -Output $Output -Mode $Mode -CheckedProfile
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
