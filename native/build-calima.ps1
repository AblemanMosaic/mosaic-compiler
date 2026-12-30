# Node-free pipeline for the admitted Native Calima slice on Windows.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native', 'wasm', 'linux', 'check', 'lower', 'exprmap', 'exprspans', 'inspect', 'inspect-spans', 'explain')][string]$Mode = 'native',
    [switch]$CheckedProfile
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "Calima source missing: $Source" }
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-calima-native-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $scratch)

. (Join-Path $PSScriptRoot 'compiler-stage.ps1')

try {
    # Keep just the first excess byte for size diagnostics. The composer
    # consumes this same snapshot even if the file changes after dispatch.
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($sourcePath))
    try { [byte[]]$sourceBytes = $reader.ReadBytes(65537) }
    finally { $reader.Dispose() }
    if ($sourceBytes.Length -and ($sourceBytes[0] -le 8 -or $sourceBytes[0] -in 11,12 -or $sourceBytes[0] -in (14..30))) {
        if ($Mode -eq 'explain') {
            [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":2,"line":1,"column":1}')
            exit 1
        }
        throw 'Calima source starts with a reserved control byte'
    }
    $functionHeaders = [regex]::Matches([Text.Encoding]::UTF8.GetString($sourceBytes), '(?m)^function ')
    if ($sourceBytes.Length -gt 65536) {
        if ($Mode -eq 'explain') {
            [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":1,"line":1,"column":1}')
            exit 1
        }
        if ($functionHeaders.Count -gt 1) { throw 'multi-function Calima slice exceeds 65536 source bytes' }
        throw 'single-function Calima slice exceeds 65536 source bytes'
    }
    if ($functionHeaders.Count -gt 1) {
        & (Join-Path $PSScriptRoot 'build-calima-multi.ps1') -Source $sourcePath -Output $Output -Mode $Mode -Snapshot $sourceBytes
        exit $LASTEXITCODE
    }
    $frontend = Join-Path $scratch 'calima-native.exe'
    [byte[]]$frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_pilot.hlir'))
    $frontendBuild = Invoke-MosaicCompilerStage -Executable $compiler -InputBytes $frontendSource -Stage 'frontend build'
    [IO.File]::WriteAllBytes($frontend, $frontendBuild.Bytes)
    [byte[]]$request = $sourceBytes
    if ($CheckedProfile) { $request = [byte[]]@(8) + $sourceBytes }
    $lowering = Invoke-MosaicCompilerStage -Executable $frontend -InputBytes $request -Stage 'Calima lowering' -AllowRefusal ($Mode -eq 'explain' -or $CheckedProfile)
    if ($CheckedProfile -and $lowering.Status -eq 14) {
        if ($Mode -eq 'explain') {
            $request[0] = 11
            $record = Invoke-MosaicCompilerStage $frontend $request 'Profile step limit location'
            [Console]::Error.Write([Text.Encoding]::ASCII.GetString($record.Bytes))
            exit 1
        }
        throw 'Checked-integer profile exceeds 100000 worst-case steps'
    }
    if ($Mode -ne 'explain' -and $lowering.Status -ne 0) { throw "Calima lowering refused (exit $($lowering.Status))" }
    if ($Mode -eq 'explain') {
        if ($lowering.Status -eq 0) { Write-Output 'Native Calima accepted'; exit 0 }
        $typed = Invoke-MosaicCompilerStage $frontend ([byte[]]@(12) + $sourceBytes) 'Calima type location' $true
        if ($typed.Status -eq 0) {
            [Console]::Error.Write([Text.Encoding]::ASCII.GetString($typed.Bytes))
            exit 1
        }
        $diagnosticSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_diagnostic.hlir'))
        $diagnosticBuild = Invoke-MosaicCompilerStage -Executable $compiler -InputBytes $diagnosticSource -Stage 'diagnostic build'
        $diagnostic = Join-Path $scratch 'calima-diagnostic.exe'
        [IO.File]::WriteAllBytes($diagnostic, $diagnosticBuild.Bytes)
        $linesSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_diagnostic_lines.hlir'))
        $linesBuild = Invoke-MosaicCompilerStage -Executable $compiler -InputBytes $linesSource -Stage 'diagnostic line normalizer build'
        $lines = Join-Path $scratch 'calima-diagnostic-lines.exe'
        [IO.File]::WriteAllBytes($lines, $linesBuild.Bytes)
        $normalized = Invoke-MosaicCompilerStage -Executable $lines -InputBytes $sourceBytes -Stage 'diagnostic line normalization'
        $result = Invoke-MosaicCompilerStage -Executable $diagnostic -InputBytes $normalized.Bytes -Stage 'Calima diagnostic'
        [Console]::Error.Write([Text.Encoding]::UTF8.GetString($result.Bytes))
        exit 1
    }
    [byte[]]$lowered = $lowering.Bytes
    if ($Mode -eq 'lower') {
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        [IO.File]::WriteAllBytes($outputPath, $lowered)
        Write-Output "Native Calima lowered: $outputPath"
        exit 0
    }
    $inspecting = $Mode -in 'inspect','inspect-spans'
    if ($inspecting -or $Mode -in 'exprmap','exprspans') {
        [byte[]]$expressionInput = [byte[]]::new($sourceBytes.Length + 1)
        $expressionInput[0] = if ($Mode -in 'exprspans','inspect-spans') { 3 } else { 2 }
        [Array]::Copy($sourceBytes, 0, $expressionInput, 1, $sourceBytes.Length)
        $expressionMap = Invoke-MosaicCompilerStage -Executable $frontend -InputBytes $expressionInput -Stage 'Calima expression map'
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        if (-not $inspecting) {
            [IO.File]::WriteAllBytes($outputPath, $expressionMap.Bytes)
            Write-Output "Native Calima expression map: $outputPath"
            exit 0
        }
    }
    [byte[]]$mapInput = [byte[]]::new($sourceBytes.Length + 1)
    $mapInput[0] = 1
    [Array]::Copy($sourceBytes, 0, $mapInput, 1, $sourceBytes.Length)
    $mapping = Invoke-MosaicCompilerStage -Executable $frontend -InputBytes $mapInput -Stage 'Calima source map'
    [byte[]]$map = $mapping.Bytes
    if ($inspecting) {
        [IO.File]::WriteAllBytes($outputPath, $lowered)
        [IO.File]::WriteAllBytes($outputPath + '.expr.csv', $expressionMap.Bytes)
        [IO.File]::WriteAllBytes($outputPath + '.map.json', $map)
        exit 0
    }
    if ($Mode -ne 'check') {
        [byte[]]$inputBytes = $lowered
        if ($Mode -eq 'wasm') {
            [byte[]]$header = [Text.Encoding]::ASCII.GetBytes('(target wasm)' + [char]10)
            [byte[]]$inputBytes = [byte[]]::new($header.Length + $lowered.Length)
            [Array]::Copy($header, 0, $inputBytes, 0, $header.Length)
            [Array]::Copy($lowered, 0, $inputBytes, $header.Length, $lowered.Length)
        }
        $writer = $compiler
        if ($Mode -eq 'linux') {
            $crossSource = [IO.File]::ReadAllBytes((Join-Path $root 'source/growable-compiler-v1.hlir'))
            $cross = Invoke-MosaicCompilerStage -Executable $compiler -InputBytes $crossSource -Stage 'Linux writer build'
            $writer = Join-Path $scratch 'linux-writer.exe'
            [IO.File]::WriteAllBytes($writer, $cross.Bytes)
        }
        $built = Invoke-MosaicCompilerStage -Executable $writer -InputBytes $inputBytes -Stage 'program build'
        [byte[]]$program = $built.Bytes
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        [IO.File]::WriteAllBytes($outputPath, $program)
    }
    [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
    [IO.File]::WriteAllBytes($outputPath + '.map.json', $map)
    if ($Mode -eq 'check') { Write-Output "Native Calima accepted: $sourcePath" }
    else { Write-Output "Native Calima built: $outputPath" }
} finally {
    $scratchFull = [IO.Path]::GetFullPath($scratch)
    if ($scratchFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $scratchFull)) {
        Remove-Item -LiteralPath $scratchFull -Recurse -Force
    }
}
exit 0
