# Check a supplied Windows Mosaic compiler against its own Tessera source without Node.
param([string]$Compiler)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Compiler) { $Compiler = Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $Compiler -PathType Leaf)) { throw "native compiler missing: $Compiler" }
$compilerPath = (Resolve-Path -LiteralPath $Compiler).Path
$sourcePath = Join-Path $root 'source/win64-growable-compiler-v1.hlir'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-fixedpoint-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $scratch)
function Get-Sha256([string]$File) {
    $stream = [IO.File]::OpenRead($File)
    $digest = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $digest.Dispose(); $stream.Dispose() }
}
try {
    $rebuilt = Join-Path $scratch 'rebuilt.exe'
    $diagnostic = Join-Path $scratch 'diagnostic.bin'
    $commandLine = '"{0}" < "{1}" > "{2}" 2> "{3}"' -f $compilerPath, $sourcePath, $rebuilt, $diagnostic
    & $env:ComSpec /d /s /c $commandLine
    if ($LASTEXITCODE -ne 0) { throw 'native compiler refused its source' }
    if (-not (Test-Path -LiteralPath $rebuilt -PathType Leaf) -or
        (Get-Item -LiteralPath $rebuilt).Length -eq 0) { throw 'native compiler emitted empty output' }
    $originalHash = Get-Sha256 $compilerPath
    $rebuiltHash = Get-Sha256 $rebuilt
    if ($originalHash -ne $rebuiltHash -or
        (Get-Item -LiteralPath $compilerPath).Length -ne (Get-Item -LiteralPath $rebuilt).Length) {
        throw 'native fixed point differs'
    }
    Write-Output "Native fixed point PASS win32 $originalHash"
} finally {
    $scratchFull = [IO.Path]::GetFullPath($scratch)
    if ($scratchFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $scratchFull)) { Remove-Item -LiteralPath $scratchFull -Recurse -Force }
}
