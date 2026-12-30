# Node-free composition of bounded Calima functions.
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateSet('native','wasm','linux','check','lower','exprmap','exprspans','inspect','inspect-spans','explain')][string]$Mode = 'native',
    [byte[]]$Snapshot
)
$ErrorActionPreference = 'Stop'
$explainMode = $Mode -eq 'explain'
if ($explainMode) { $Mode = 'check' }
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
if ($null -ne $Snapshot) {
    $sourcePath = $Source
    [byte[]]$bytes = $Snapshot
} else {
    $sourcePath = (Resolve-Path -LiteralPath $Source).Path
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($sourcePath))
    try { [byte[]]$bytes = $reader.ReadBytes(65537) }
    finally { $reader.Dispose() }
}
if ($bytes.Length -gt 65536) {
    if ($explainMode) {
        [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":1,"line":1,"column":1}')
        exit 1
    }
    throw 'multi-function Calima slice exceeds 65536 source bytes'
}
function Write-UnknownLocation {
    [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":8,"line":0,"column":0}')
    exit 1
}
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-calima-multi-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($scratch)
. (Join-Path $PSScriptRoot 'compiler-stage.ps1')
function Invoke-Binary([string]$Executable, [byte[]]$InputBytes, [string]$Stage) {
    $result = Invoke-MosaicCompilerStage $Executable $InputBytes $Stage
    return ,$result.Bytes
}
function New-FrontendInput([string]$Part, [int]$MapMode, [byte[]]$Metadata, [int]$PartIndex = -1) {
    # The diagnostic normalizer uses ordinary source and signature frames.
    $signed = [int]($Metadata.Length -gt 0)
    $tag = $MapMode + 4 * $signed
    if ($PartIndex -ge 0) {
        if ($PartIndex -ne $entry) {
            $tag = if ($MapMode -eq 12) { 25 + $signed } else { 17 + $tag }
        } elseif ($MapMode -eq 0) { $tag = 27 + $signed }
    }
    [byte[]]$sourceBytes = [Text.Encoding]::UTF8.GetBytes($Part)
    if ($Metadata.Length -gt 0) {
        [byte[]]$inputBytes = [byte[]]::new($Metadata.Length + $sourceBytes.Length)
        [Array]::Copy($Metadata, 0, $inputBytes, 0, $Metadata.Length)
        $inputBytes[0] = [byte]$tag
        [Array]::Copy($sourceBytes, 0, $inputBytes, $Metadata.Length, $sourceBytes.Length)
        return ,$inputBytes
    }
    if ($tag -eq 0) { return ,$sourceBytes }
    [byte[]]$mapped = [byte[]]::new($sourceBytes.Length + 1)
    $mapped[0] = [byte]$tag
    [Array]::Copy($sourceBytes, 0, $mapped, 1, $sourceBytes.Length)
    return ,$mapped
}
try {
    $frontendSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_pilot.hlir'))
    $frontendBytes = Invoke-Binary $compiler $frontendSource 'Calima frontend build'
    $frontend = Join-Path $scratch 'frontend.exe'
    [IO.File]::WriteAllBytes($frontend, $frontendBytes)
    [byte[]]$plan = Invoke-Binary $frontend ([byte[]]@(29) + $bytes) 'Calima file index'
    $indexText = [Text.Encoding]::ASCII.GetString($plan)
    if ($indexText.StartsWith('{')) {
        if ($explainMode) {
            [Console]::Error.Write($indexText)
            exit 1
        }
        throw 'Calima function or stream declarations refused'
    }
    $rows = $indexText.TrimEnd().Split([char]10)
    $entry = [int]$rows[0]
    $count = $rows.Length - 1
    if ($count -lt 2 -or $entry -ge $count) { throw 'Invalid Calima file index' }
    $parts = @()
    $headerLines = @()
    $callMetadata = @()
    $signatures = @()
    [byte[]]$cellCounts = [byte[]]::new(1 + 8 * $count)
    $cellCounts[0] = 14
    $lowered = @()
    for ($i = 0; $i -lt $count; $i++) {
        $row = $rows[$i + 1].Split([char]32)
        $headerLines += [int]$row[1]
        $start = if ($i -eq 0) { 0 } else { [int]$row[0] }
        $end = if ($i + 1 -eq $count) { $bytes.Length } else { [int]$rows[$i + 2].Split([char]32)[0] }
        $parts += [Text.Encoding]::UTF8.GetString($bytes, $start, $end - $start)
        $calleeCount = $row.Length - 2
        $encoded = [Collections.Generic.List[byte]]::new()
        if ($calleeCount -gt 0) {
            $encoded.Add(4)
            if ($calleeCount -gt 255) {
                $encoded.Add(0)
                $encoded.Add([byte]($calleeCount -band 255))
                $encoded.Add([byte]($calleeCount -shr 8))
            } else { $encoded.Add([byte]$calleeCount) }
            for ($j = 2; $j -lt $row.Length; $j++) {
                $encoded.AddRange($signatures[[int]$row[$j]])
            }
        }
        $callMetadata += ,$encoded.ToArray()
        $inputBytes = New-FrontendInput $parts[$i] 0 $callMetadata[$i] $i
        try {
            [byte[]]$partResult = Invoke-Binary $frontend ([byte[]]@(30) + $inputBytes) "function $i"
            if ($partResult.Length -le 9) { throw 'Missing Calima signature' }
            $size = [int]$partResult[-9]
            $textSize = $partResult.Length - 9 - $size
            if ($size -lt 5 -or $size -gt 64 -or $textSize -le 0) { throw 'Invalid Calima signature' }
            $signature = [byte[]]::new($size)
            [Array]::Copy($partResult, $textSize, $signature, 0, $size)
            $signatures += ,$signature
            [Array]::Copy($partResult, ($partResult.Length - 8), $cellCounts, (1 + 8 * $i), 8)
            $lowered += [Text.Encoding]::UTF8.GetString($partResult, 0, $textSize)
        } catch {
            if ($explainMode) {
                try {
                    try {
                        $typed = New-FrontendInput $parts[$i] 12 $callMetadata[$i] $i
                        $recordBytes = Invoke-Binary $frontend $typed 'Calima type location'
                    } catch {
                        $diagnosticSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_diagnostic.hlir'))
                        $diagnosticBuild = Invoke-Binary $compiler $diagnosticSource 'Calima diagnostic build'
                        $diagnostic = Join-Path $scratch 'diagnostic.exe'
                        [IO.File]::WriteAllBytes($diagnostic, $diagnosticBuild)
                        $linesSource = [IO.File]::ReadAllBytes((Join-Path $root 'native/calima_diagnostic_lines.hlir'))
                        $linesBuild = Invoke-Binary $compiler $linesSource 'Calima diagnostic line normalizer build'
                        $lines = Join-Path $scratch 'lines.exe'
                        [IO.File]::WriteAllBytes($lines, $linesBuild)
                        $diagnosticInput = New-FrontendInput $parts[$i] 0 $callMetadata[$i]
                        $normalized = Invoke-Binary $lines $diagnosticInput 'Calima diagnostic line normalization'
                        $recordBytes = Invoke-Binary $diagnostic $normalized 'Calima diagnostic'
                    }
                    $record = [Text.Encoding]::UTF8.GetString($recordBytes)
                    $fields = [regex]::Match($record, '"code":([0-9]+),"line":([0-9]+),"column":([0-9]+)')
                    if ($record.Contains('"schema":"mosaic.calima-native-diagnostic.v1"') -and
                        $fields.Success -and [int]$fields.Groups[2].Value -gt 0) {
                        $offset = if ($i -eq 0) { 0 } else { $headerLines[$i] - 1 }
                        $globalLine = [int]$fields.Groups[2].Value + $offset
                        [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":' +
                            $fields.Groups[1].Value + ',"line":' + $globalLine +
                            ',"column":' + $fields.Groups[3].Value + '}')
                        exit 1
                    }
                } catch { }
                Write-UnknownLocation
            }
            throw
        }
    }
    [byte[]]$allowed = Invoke-Binary $frontend $cellCounts 'Calima file cell limit'
    if ($allowed.Length -ne 1 -or $allowed[0] -ne 1) {
        if ($explainMode) {
            $line = $headerLines[$entry]
            [Console]::Error.WriteLine('{"schema":"mosaic.calima-native-diagnostic.v1","code":7,"line":' + $line + ',"column":1}')
            exit 1
        }
        throw 'Calima file exceeds 4000000 cells'
    }
    $shifted = @()
    $arenaMappings = @()
    $arenaLines = [Collections.Generic.List[string]]::new()
    $arenaCount = 0
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $mapping = @{}
        $declarations = [regex]::Matches($lowered[$i], '(?m)^  \(arena (a([0-9]+)_([a-z][a-z0-9_]*)) ')
        $index = 0
        foreach ($declaration in $declarations) {
            $index++
            if ([int]$declaration.Groups[2].Value -ne $index) { throw 'Native array numbering differs' }
            $arenaCount++
            $mapping[$declaration.Groups[1].Value] = 'a' + $arenaCount + '_' + $declaration.Groups[3].Value
        }
        $transformed = $lowered[$i]
        foreach ($old in $mapping.Keys) {
            $pattern = '(?<![A-Za-z0-9_])' + [regex]::Escape($old) + '(?![A-Za-z0-9_])'
            $transformed = [regex]::Replace($transformed, $pattern, $mapping[$old])
        }
        $shifted += $transformed
        $arenaMappings += ,$mapping
        foreach ($declaration in [regex]::Matches($transformed, '(?m)^  \(arena [^\n]+')) {
            $arenaLines.Add("`n" + $declaration.Value)
        }
    }
    $section = @()
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $functionAt = $shifted[$i].IndexOf("`n  (fn c_", [StringComparison]::Ordinal)
        $wrapperAt = $shifted[$i].IndexOf("`n  (fn main ", [StringComparison]::Ordinal)
        if ($functionAt -lt 0 -or $wrapperAt -le $functionAt) { throw 'Native function section missing' }
        $section += [pscustomobject]@{ FunctionAt=$functionAt; WrapperAt=$wrapperAt }
    }
    $prefixAt = $shifted[$entry].IndexOf("`n  (arena ", [StringComparison]::Ordinal)
    if ($prefixAt -lt 0) { $prefixAt = $section[$entry].FunctionAt }
    $combined = $shifted[$entry].Substring(0, $prefixAt)
    foreach ($arenaLine in $arenaLines) { $combined += $arenaLine }
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $combined += $shifted[$i].Substring($section[$i].FunctionAt,
            $section[$i].WrapperAt - $section[$i].FunctionAt)
    }
    $combined += $shifted[$entry].Substring($section[$entry].WrapperAt)
    [byte[]]$tessera = [Text.Encoding]::UTF8.GetBytes($combined)
    if ($tessera.Length -gt 262144) {
        if ($explainMode) { Write-UnknownLocation }
        throw 'composed Tessera exceeds 262144-byte Native composer limit'
    }
    $outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
    if (-not $explainMode) {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($outputPath))
    }
    if ($Mode -eq 'lower') {
        [IO.File]::WriteAllBytes($outputPath, $tessera)
        Write-Output "Native Calima lowered: $outputPath"
        exit 0
    }
    $functionStarts = [regex]::Matches($combined, '(?m)^  \(fn c_')
    if ($functionStarts.Count -ne $parts.Count) { throw 'multi-function Calima generated section count differs' }
    $sourceLinesBefore = @()
    $sourceBytesBefore = @()
    $lineCount = 0
    $byteCount = 0
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $sourceLinesBefore += $lineCount
        $sourceBytesBefore += $byteCount
        $lineCount += $parts[$i].Split([char]10).Length - 1
        $byteCount += [Text.Encoding]::UTF8.GetByteCount($parts[$i])
    }
    $generatedLines = @()
    $generatedBytes = @()
    $originalLines = @()
    $originalBytes = @()
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $generatedLines += $combined.Substring(0, $functionStarts[$i].Index).Split([char]10).Length
        $generatedBytes += [Text.Encoding]::UTF8.GetByteCount($combined.Substring(0, $functionStarts[$i].Index))
        $singleStart = [regex]::Match($lowered[$i], '(?m)^  \(fn c_')
        if (-not $singleStart.Success) { throw 'Native function offset missing' }
        $originalLines += $lowered[$i].Substring(0, $singleStart.Index).Split([char]10).Length
        $originalBytes += [Text.Encoding]::UTF8.GetByteCount($lowered[$i].Substring(0, $singleStart.Index))
    }
    $inspecting = $Mode -in 'inspect','inspect-spans'
    if ($inspecting -or $Mode -in 'exprmap','exprspans') {
        $prefix = if ($Mode -in 'exprspans','inspect-spans') { 3 } else { 2 }
        $header = if ($prefix -eq 3) { 'MCEXPR02' } else { 'MCEXPR01' }
        $fieldCount = if ($prefix -eq 3) { 4 } else { 2 }
        $rows = [Collections.Generic.List[string]]::new()
        $rows.Add($header)
        for ($i = 0; $i -lt $parts.Count; $i++) {
            [byte[]]$metadata = $callMetadata[$i]
            [byte[]]$mapInput = New-FrontendInput $parts[$i] $prefix $metadata $i
            $mapText = [Text.Encoding]::UTF8.GetString((Invoke-Binary $frontend $mapInput 'Calima expression map'))
            $lines = $mapText.TrimEnd([char]10).Split([char]10)
            if ($lines[0] -ne $header) { throw 'Native expression map header differs' }
            foreach ($line in $lines | Select-Object -Skip 1) {
                $values = $line.Split([char]',')
                if ($values.Length -ne $fieldCount) { throw 'Native expression map row malformed' }
                $oldOffset = [int]$values[0]
                if ($oldOffset -lt $originalBytes[$i]) { throw 'Native expression offset precedes function' }
                $before = $lowered[$i].Substring($originalBytes[$i], $oldOffset - $originalBytes[$i])
                $delta = 0
                foreach ($old in $arenaMappings[$i].Keys) {
                    $pattern = '(?<![A-Za-z0-9_])' + [regex]::Escape($old) + '(?![A-Za-z0-9_])'
                    $delta += [regex]::Matches($before, $pattern).Count * ($arenaMappings[$i][$old].Length - $old.Length)
                }
                $values[0] = [string]($oldOffset + $generatedBytes[$i] - $originalBytes[$i] + $delta)
                for ($j = 1; $j -lt $fieldCount; $j++) {
                    $prefixExtra = if ($metadata.Length -gt 0) { $metadata.Length - 1 } else { 0 }
                    $values[$j] = [string]([int]$values[$j] + $sourceBytesBefore[$i] - $prefixExtra)
                }
                $rows.Add(($values -join ','))
            }
        }
        $expressions = ($rows -join "`n") + "`n"
        if (-not $inspecting) {
            [IO.File]::WriteAllText($outputPath, $expressions, [Text.UTF8Encoding]::new($false))
            Write-Output "Native Calima expression map: $outputPath"
            exit 0
        }
    }
    $lineMap = [Collections.Generic.List[object]]::new()
    for ($i = 0; $i -lt $parts.Count; $i++) {
        [byte[]]$metadata = $callMetadata[$i]
        [byte[]]$mapInput = New-FrontendInput $parts[$i] 1 $metadata $i
        $sourceMap = [Text.Encoding]::UTF8.GetString((Invoke-Binary $frontend $mapInput 'Calima source map')) | ConvertFrom-Json
        if ($sourceMap.schema -ne 'mosaic.calima-native-map.v1') { throw 'Native Calima source map schema differs' }
        foreach ($anchor in $sourceMap.lineMap) {
            $lineMap.Add([ordered]@{
                generatedLine = [int]$anchor.generatedLine + $generatedLines[$i] - $originalLines[$i]
                sourceLine = [int]$anchor.sourceLine + $sourceLinesBefore[$i]
                sourceColumn = [int]$anchor.sourceColumn
            })
        }
    }
    $mapJson = [ordered]@{schema='mosaic.calima-native-map.v1';lineMap=$lineMap} | ConvertTo-Json -Compress -Depth 5
    $mapPath = if ($explainMode) { Join-Path $scratch 'map.json' } else { $outputPath + '.map.json' }
    [IO.File]::WriteAllText($mapPath, $mapJson, [Text.UTF8Encoding]::new($false))
    if ($inspecting) {
        [IO.File]::WriteAllBytes($outputPath, $tessera)
        [IO.File]::WriteAllText($outputPath + '.expr.csv', $expressions, [Text.UTF8Encoding]::new($false))
        exit 0
    }
    if ($Mode -eq 'check') {
        if ($explainMode) { Write-Output 'Native Calima accepted' }
        else { Write-Output "Native Calima accepted: $sourcePath" }
        exit 0
    }
    [byte[]]$programSource = $tessera
    if ($Mode -eq 'wasm') {
        $header = [Text.Encoding]::ASCII.GetBytes("(target wasm)`n")
        $programSource = [byte[]]::new($header.Length + $tessera.Length)
        [Array]::Copy($header, 0, $programSource, 0, $header.Length)
        [Array]::Copy($tessera, 0, $programSource, $header.Length, $tessera.Length)
    }
    $writer = $compiler
    if ($Mode -eq 'linux') {
        $crossSource = [IO.File]::ReadAllBytes((Join-Path $root 'source/growable-compiler-v1.hlir'))
        $crossBytes = Invoke-Binary $compiler $crossSource 'Linux writer build'
        $writer = Join-Path $scratch 'linux-writer.exe'
        [IO.File]::WriteAllBytes($writer, $crossBytes)
    }
    $built = Invoke-Binary $writer $programSource 'multi-function program build'
    [IO.File]::WriteAllBytes($outputPath, $built)
    Write-Output "Native Calima built: $outputPath"
} finally {
    $resolved = [IO.Path]::GetFullPath($scratch)
    if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $resolved)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
exit 0
