# Node-free checked-integer Python profile pilot through Native Calima.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native','wasm','linux','check','lower','calima','explain')][string]$Mode = 'native'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "Python source missing: $Source" }
. (Join-Path $PSScriptRoot 'profile-source-bound.ps1')
$sourceBytes = Read-NativeProfileFile $Source 'Python' $Mode
if ($null -eq $sourceBytes) { exit 1 }
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('mosaic-python-native-' + [Guid]::NewGuid().ToString('N'))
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
    $frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/python_profile_frontend.hlir'))
    $frontendBuild = Invoke-Native $compiler $frontendSource 'Python frontend build'
    $frontend = Join-Path $scratch 'python-frontend.exe'
    [IO.File]::WriteAllBytes($frontend, $frontendBuild)
    if ($Mode -eq 'explain') {
        try { $calimaBytes = Invoke-Native $frontend $sourceBytes 'Python profile lowering' }
        catch {
            if ($_.Exception.Message -ne 'Python profile lowering refused (exit 13)') { throw }
            $diagnosticSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/python_profile_diagnostic.hlir'))
            $diagnosticBuild = Invoke-Native $compiler $diagnosticSource 'Python diagnostic build'
            $diagnostic = Join-Path $scratch 'python-diagnostic.exe'
            [IO.File]::WriteAllBytes($diagnostic, $diagnosticBuild)
            $recordText = [Text.Encoding]::ASCII.GetString((Invoke-Native $diagnostic $sourceBytes 'Python diagnostic run'))
            $record = $recordText | ConvertFrom-Json
            if ($record.schema -ne 'mosaic.profile-native-diagnostic.v1' -or
                $record.language -ne 'Python' -or $record.code -ne 13 -or
                $record.stage -ne 'Python' -or $record.line -lt 1 -or
                $record.column -lt 1) { throw 'Python diagnostic malformed' }
            [Console]::Error.Write($recordText)
            exit 1
        }
        $calima = Join-Path $scratch 'program.calima'
        [IO.File]::WriteAllBytes($calima, $calimaBytes)
        $calimaOut = Join-Path $scratch 'calima-explain.out'
        $calimaErr = Join-Path $scratch 'calima-explain.err'
        $calimaScript = Join-Path $root 'native/build-calima.ps1'
        $commandLine = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{0}" -Source "{1}" -Output "{2}" -Mode explain -CheckedProfile > "{3}" 2> "{4}"' -f $calimaScript, $calima, $Output, $calimaOut, $calimaErr
        & $env:ComSpec /d /s /c $commandLine
        if ($LASTEXITCODE -eq 0) { Write-Output 'Native Python accepted'; return }
        & (Join-Path $PSScriptRoot 'profile-origin.ps1') -Language Python -Source $Source -Calima $calima -Diagnostic $calimaErr
        exit $LASTEXITCODE
    }
    $calimaBytes = Invoke-Native $frontend $sourceBytes 'Python profile lowering'
    $calima = Join-Path $scratch 'program.calima'
    [IO.File]::WriteAllBytes($calima, $calimaBytes)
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
