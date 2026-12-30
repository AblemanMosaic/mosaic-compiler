# Node-free Native COBOL lowering and build on Windows.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native','wasm','linux','check','explain','map','lower')][string]$Mode = 'native'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "COBOL source missing: $Source" }
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
[byte[]]$sourceBytes = [IO.File]::ReadAllBytes($sourcePath)
if ($sourceBytes.Length -gt 1048576) {
    [Console]::Error.WriteLine('{"schema":"mosaic.cobol-native-refusal.v1","code":1,"line":1,"column":1}')
    exit 1
}
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-cobol-native-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $scratch)
function Invoke-Native([string]$Executable, [byte[]]$InputBytes, [string]$Stage, [bool]$AllowRefusal = $false) {
    $stem = Join-Path $scratch ([Guid]::NewGuid().ToString('N'))
    $inputPath = $stem + '.in'
    $outputPath = $stem + '.out'
    $errorPath = $stem + '.err'
    [IO.File]::WriteAllBytes($inputPath, $InputBytes)
    $commandLine = '"{0}" < "{1}" > "{2}" 2> "{3}"' -f $Executable, $inputPath, $outputPath, $errorPath
    & $env:ComSpec /d /s /c $commandLine
    $status = $LASTEXITCODE
    if ($status -ne 0 -and -not $AllowRefusal) { throw "$Stage refused (exit $status)" }
    [byte[]]$bytes = if (Test-Path -LiteralPath $outputPath -PathType Leaf) {
        [IO.File]::ReadAllBytes($outputPath)
    } else { [byte[]]::new(0) }
    if ($status -eq 0 -and $bytes.Length -eq 0) { throw "$Stage produced empty output" }
    return [pscustomobject]@{Status=$status; Bytes=$bytes}
}
try {
    $frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/cobol_frontend.hlir'))
    $frontendBuild = Invoke-Native $compiler $frontendSource 'frontend build'
    $frontend = Join-Path $scratch 'cobol-frontend.exe'
    [IO.File]::WriteAllBytes($frontend, $frontendBuild.Bytes)
    [byte[]]$request = [byte[]]::new($sourceBytes.Length + 1)
    [Array]::Copy($sourceBytes, 0, $request, 1, $sourceBytes.Length)
    $lowered = Invoke-Native $frontend $request 'COBOL lowering' $true
    if ($lowered.Status -ne 0) {
        $request[0] = 2
        $diagnostic = Invoke-Native $frontend $request 'COBOL diagnostic'
        [Console]::Error.Write([Text.Encoding]::UTF8.GetString($diagnostic.Bytes))
        exit 1
    }
    if ($Mode -eq 'explain') { Write-Output 'Native accepted'; return }
    if ($Mode -eq 'lower') {
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        [IO.File]::WriteAllBytes($outputPath, $lowered.Bytes)
        Write-Output "Native COBOL lowered: $outputPath"
        return
    }
    $request[0] = 1
    $map = Invoke-Native $frontend $request 'COBOL source map'
    if ($Mode -eq 'map') { [Console]::Write([Text.Encoding]::UTF8.GetString($map.Bytes)); return }
    if ($Mode -eq 'check') { Write-Output "Native COBOL accepted: $sourcePath"; return }
    [byte[]]$inputBytes = $lowered.Bytes
    if ($Mode -eq 'wasm') {
        [byte[]]$header = [Text.Encoding]::ASCII.GetBytes('(target wasm)' + [char]10)
        [byte[]]$inputBytes = [byte[]]::new($header.Length + $lowered.Bytes.Length)
        [Array]::Copy($header, 0, $inputBytes, 0, $header.Length)
        [Array]::Copy($lowered.Bytes, 0, $inputBytes, $header.Length, $lowered.Bytes.Length)
    }
    $writer = $compiler
    if ($Mode -eq 'linux') {
        $crossSource = [IO.File]::ReadAllBytes((Join-Path $root 'source/growable-compiler-v1.hlir'))
        $cross = Invoke-Native $compiler $crossSource 'Linux writer build'
        $writer = Join-Path $scratch 'linux-writer.exe'
        [IO.File]::WriteAllBytes($writer, $cross.Bytes)
    }
    $program = Invoke-Native $writer $inputBytes 'program build'
    [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
    [IO.File]::WriteAllBytes($outputPath, $program.Bytes)
    [IO.File]::WriteAllBytes($outputPath + '.map.json', $map.Bytes)
    Write-Output "Native COBOL built: $outputPath"
} finally {
    $scratchFull = [IO.Path]::GetFullPath($scratch)
    if ($scratchFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $scratchFull)) { Remove-Item -LiteralPath $scratchFull -Recurse -Force }
}
