# Node-free Native BASIC lowering and build on Windows.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native','wasm','linux','check','map','lower','explain')][string]$Mode = 'native'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "BASIC source missing: $Source" }
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
[byte[]]$sourceBytes = [IO.File]::ReadAllBytes($sourcePath)
if ($sourceBytes.Length -gt 1048576) {
    if ($Mode -eq 'explain') {
        [Console]::Error.WriteLine('{"schema":"mosaic.basic-native-diagnostic.v1","code":1,"line":1,"column":1}')
    } else { [Console]::Error.WriteLine('Native BASIC source exceeds 1 MiB') }
    exit 1
}
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-basic-native-' + [Guid]::NewGuid().ToString('N'))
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
    $frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/basic_frontend.hlir'))
    $frontendBuild = Invoke-Native $compiler $frontendSource 'frontend build'
    $frontend = Join-Path $scratch 'basic-frontend.exe'
    [IO.File]::WriteAllBytes($frontend, $frontendBuild.Bytes)
    [byte[]]$request = [byte[]]::new($sourceBytes.Length + 1)
    [Array]::Copy($sourceBytes, 0, $request, 1, $sourceBytes.Length)
    $scheme = Invoke-Native $frontend $request 'BASIC to Scheme' $true
    if ($scheme.Status -ne 0) {
        if ($Mode -eq 'explain') {
            $request[0] = 2
            $diag = Invoke-Native $frontend $request 'BASIC diagnostic'
            [Console]::Error.Write([Text.Encoding]::UTF8.GetString($diag.Bytes))
        } else { [Console]::Error.WriteLine('Native BASIC refused') }
        exit 1
    }
    $request[0] = 1
    $basicMap = Invoke-Native $frontend $request 'BASIC source map'
    $schemeSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/scheme_frontend.hlir'))
    $schemeBuild = Invoke-Native $compiler $schemeSource 'Scheme frontend build'
    $schemeFrontend = Join-Path $scratch 'scheme-frontend.exe'
    [IO.File]::WriteAllBytes($schemeFrontend, $schemeBuild.Bytes)
    $lowered = Invoke-Native $schemeFrontend $scheme.Bytes 'Scheme lowering' $true
    if ($lowered.Status -ne 0) {
        if ($Mode -eq 'explain') {
            [byte[]]$diagInput = [byte[]]::new($scheme.Bytes.Length + 1)
            $diagInput[0] = 2
            [Array]::Copy($scheme.Bytes, 0, $diagInput, 1, $scheme.Bytes.Length)
            $schemeDiag = Invoke-Native $schemeFrontend $diagInput 'Scheme diagnostic'
            $detail = [Text.Encoding]::UTF8.GetString($schemeDiag.Bytes) | ConvertFrom-Json
            $basicDetail = [Text.Encoding]::UTF8.GetString($basicMap.Bytes) | ConvertFrom-Json
            $nearest = $null
            foreach ($entry in $basicDetail.entries) {
                if ($null -eq $nearest -or [int]$entry[0] -le [int]$detail.column) { $nearest = $entry }
            }
            if ($null -eq $nearest) { throw 'BASIC source map has no result statement' }
            $record = [ordered]@{schema='mosaic.basic-native-diagnostic.v1';code=11;
                line=[int]$nearest[1];column=[int]$nearest[2];schemeCode=[int]$detail.code}
            if ([int]$detail.code -in @(3, 8, 9)) {
                $targetColumn = [int]$detail.column
                foreach ($entry in $basicDetail.expressions) {
                    if ([int]$entry[0] -ne $targetColumn) { continue }
                    $offset = [int]$entry[1] - 1
                    if ($offset -lt 0 -or $offset -ge $sourceBytes.Length) { throw 'invalid BASIC expression source offset' }
                    $line = 1; $start = 0
                    for ($i = 0; $i -lt $offset; $i++) {
                        if ($sourceBytes[$i] -eq 10) { $line++; $start = $i + 1 }
                    }
                    $record.line = $line
                    $record.column = $offset - $start + 1
                    break
                }
            }
            [Console]::Error.WriteLine(($record | ConvertTo-Json -Compress))
        } else { [Console]::Error.WriteLine('Native BASIC Scheme lowering refused') }
        exit 1
    }
    [byte[]]$schemeMapInput = [byte[]]::new($scheme.Bytes.Length + 1)
    $schemeMapInput[0] = 1
    [Array]::Copy($scheme.Bytes, 0, $schemeMapInput, 1, $scheme.Bytes.Length)
    $schemeMap = Invoke-Native $schemeFrontend $schemeMapInput 'Scheme source map'
    $basicOrigins = @{}
    foreach ($entry in ([Text.Encoding]::UTF8.GetString($basicMap.Bytes) | ConvertFrom-Json).entries) {
        $basicOrigins[[string]$entry[0]] = @($entry[1], $entry[2])
    }
    $encoded = [Text.StringBuilder]::new()
    [void]$encoded.Append('{"schema":"mosaic.basic-native-map.v1","entries":[')
    $first = $true
    foreach ($entry in ([Text.Encoding]::UTF8.GetString($schemeMap.Bytes) | ConvertFrom-Json).entries) {
        $origin = $basicOrigins[[string]$entry[2]]
        if (-not $origin) { throw 'BASIC-to-Scheme map does not cover a generated statement' }
        if (-not $first) { [void]$encoded.Append(',') }
        [void]$encoded.AppendFormat('[{0},{1},{2}]', $entry[0], $origin[0], $origin[1])
        $first = $false
    }
    [void]$encoded.Append("]}`n")
    [byte[]]$mapBytes = [Text.Encoding]::UTF8.GetBytes($encoded.ToString())
    if ($Mode -eq 'map') { [Console]::Write($encoded.ToString()); return }
    if ($Mode -eq 'lower') {
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        [IO.File]::WriteAllBytes($outputPath, $lowered.Bytes)
        Write-Output "Native BASIC lowered: $outputPath"
        return
    }
    if ($Mode -eq 'check') { Write-Output "Native BASIC accepted: $sourcePath"; return }
    if ($Mode -eq 'explain') { Write-Output 'Native BASIC accepted'; return }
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
    [IO.File]::WriteAllBytes($outputPath + '.map.json', $mapBytes)
    Write-Output "Native BASIC built: $outputPath"
} finally {
    $scratchFull = [IO.Path]::GetFullPath($scratch)
    if ($scratchFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $scratchFull)) { Remove-Item -LiteralPath $scratchFull -Recurse -Force }
}
