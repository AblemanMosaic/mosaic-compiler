# Node-free host orchestration for Tessera and the admitted Native Calima slice.
param(
    [Parameter(Mandatory=$true, Position=0)][ValidateSet('build','check','run','inspect','explain')][string]$Mode,
    [Parameter(Mandatory=$true, Position=1)][string]$Source,
    [string]$Output,
    [ValidateSet('win64','linux','wasm')][string]$Target = 'win64',
    [string]$InputFile,
    [switch]$Spans,
    [switch]$TrustedNativeExec,
    [switch]$ProfileInspect
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "source missing: $Source" }
if ($Mode -eq 'build' -and -not $Output) { throw 'build requires -Output' }
if ($Mode -ne 'build' -and $Output) { throw '-Output is only for build' }
if ($Mode -ne 'run' -and $InputFile) { throw '-InputFile is only for run' }
$language = @{'.go'='Go'; '.py'='Python'; '.rs'='Rust'; '.c'='C'; '.hs'='Haskell'}[[IO.Path]::GetExtension($Source)]
if ($Spans -and ($Mode -ne 'inspect' -or (-not $language -and -not $Source.EndsWith('.calima', [StringComparison]::OrdinalIgnoreCase)))) {
    throw '-Spans requires inspect on Calima or a checked-integer profile'
}
if ($Mode -eq 'run' -and $Target -ne 'win64') { throw 'run requires the host target win64' }
if ($InputFile -and -not (Test-Path -LiteralPath $InputFile -PathType Leaf)) { throw "input missing: $InputFile" }
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "native compiler missing: $compiler" }
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('mosaic-native-cli-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $scratch)

. (Join-Path $PSScriptRoot 'compiler-stage.ps1')
function Invoke-Binary([string]$Executable, [string]$InputPath, [string]$OutputPath, [string]$Stage) {
    $explainBuild = $Stage -eq 'program build' -and $Mode -eq 'explain'
    $result = Invoke-MosaicCompilerStage $Executable ([IO.File]::ReadAllBytes($InputPath)) $Stage $explainBuild
    if ($result.Status -ne 0) {
        $script:refusalStatus = $result.Status
        return
    }
    [IO.File]::WriteAllBytes($OutputPath, $result.Bytes)
}

try {
    $program = Join-Path $scratch 'program.bin'
    # Keep lowering and mapping on the same bytes. Include the first
    # excess byte for the frontend's normal size refusal.
    if ($Mode -eq 'inspect') {
        $extension = [IO.Path]::GetExtension($sourcePath)
        $limit = if ($language) { 4096 }
            elseif ($extension -in '.forth', '.cob', '.bas') { 1MB }
            elseif ($extension -eq '.scm') { 2MB }
            elseif ($extension -eq '.calima') { 65536 }
            else { 0 }
        if ($limit) {
            $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($sourcePath))
            try {
                $sourcePath = Join-Path $scratch ('original' + $extension)
                [IO.File]::WriteAllBytes($sourcePath, $reader.ReadBytes($limit + 1))
            } finally { $reader.Dispose() }
        }
    }
    if ($Mode -eq 'inspect' -and $language) {
        $calima = Join-Path $scratch 'profile.calima'
        $map = Join-Path $scratch 'profile.tsv'
        $options = @()
        if ($language -ne 'C') { $options += '-ProfileInspect' }
        if ($Spans) { $options += '-Spans' }
        & (Join-Path $PSScriptRoot ("build-" + $language.ToLowerInvariant() + ".ps1")) -Source $sourcePath -Output $calima -Mode calima | Out-Null
        if (-not (Test-Path -LiteralPath $calima -PathType Leaf)) { throw "Native $language lowering failed" }
        $raw = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'mosaic.ps1') inspect $calima -Target $Target @options
        if ($LASTEXITCODE -ne 0) { throw "Native $language Calima byte map failed" }
        [IO.File]::WriteAllLines($map, [string[]]@($raw))
        & (Join-Path $PSScriptRoot 'profile-origin.ps1') -Language $language -Source $sourcePath -Calima $calima -Map $map
        return
    }
    if ($sourcePath.EndsWith('.forth', [StringComparison]::OrdinalIgnoreCase) -or
        $sourcePath.EndsWith('.cob', [StringComparison]::OrdinalIgnoreCase) -or
        $sourcePath.EndsWith('.scm', [StringComparison]::OrdinalIgnoreCase) -or
        $sourcePath.EndsWith('.bas', [StringComparison]::OrdinalIgnoreCase)) {
        $profile = if ($sourcePath.EndsWith('.cob', [StringComparison]::OrdinalIgnoreCase)) { 'cobol' }
          elseif ($sourcePath.EndsWith('.scm', [StringComparison]::OrdinalIgnoreCase)) { 'scheme' }
          elseif ($sourcePath.EndsWith('.bas', [StringComparison]::OrdinalIgnoreCase)) { 'basic' } else { 'forth' }
        $forthScript = Join-Path $PSScriptRoot ("build-$profile.ps1")
        if ($Mode -eq 'inspect') {
            $lowered = Join-Path $scratch 'forth-lowered.hlir'
            & $forthScript -Source $sourcePath -Output $lowered -Mode lower | Out-Null
            $encodedMap = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $forthScript -Source $sourcePath -Output $program -Mode map
            if ($LASTEXITCODE -ne 0) { throw 'Native Forth source map failed' }
            $origin = @{}
            foreach ($match in [regex]::Matches([string]$encodedMap, '\[(\d+),(\d+),(\d+)\]')) {
                $origin[$match.Groups[1].Value] = @($match.Groups[2].Value, $match.Groups[3].Value)
            }
            $raw = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'mosaic.ps1') inspect $lowered -Target $Target
            if ($LASTEXITCODE -ne 0) { throw 'Native Forth byte map failed' }
            [Console]::WriteLine("kind`tgeneratedLine`tsourceLine`tsourceColumn`tfrom`tto")
            foreach ($row in @($raw) | Select-Object -Skip 1) {
                $fields = $row -split "`t"
                $place = $origin[$fields[2]]
                $sourceLine = if ($place) { $place[0] } else { 0 }
                $sourceColumn = if ($place) { $place[1] } else { 0 }
                [Console]::WriteLine("$($fields[0])`t$($fields[2])`t$sourceLine`t$sourceColumn`t$($fields[4])`t$($fields[5])")
            }
            return
        }
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $forthScript -Source $sourcePath -Output $program -Mode explain
            $forthStatus = $LASTEXITCODE
            if ($forthStatus -ne 0) { exit $forthStatus }
            return
        }
        $forthMode = if ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & $forthScript -Source $sourcePath -Output $program -Mode $forthMode | Out-Null
    } elseif ($sourcePath.EndsWith('.go', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-go.ps1') -Source $sourcePath -Output $program -Mode explain
            exit $LASTEXITCODE
        }
        $goMode = if ($Mode -eq 'check') { 'check' } elseif ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-go.ps1') -Source $sourcePath -Output $program -Mode $goMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.py', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-python.ps1') -Source $sourcePath -Output $program -Mode explain
            exit $LASTEXITCODE
        }
        $pythonMode = if ($Mode -eq 'check') { 'check' } elseif ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-python.ps1') -Source $sourcePath -Output $program -Mode $pythonMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.rs', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-rust.ps1') -Source $sourcePath -Output $program -Mode explain
            exit $LASTEXITCODE
        }
        $rustMode = if ($Mode -eq 'check') { 'check' } elseif ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-rust.ps1') -Source $sourcePath -Output $program -Mode $rustMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.c', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-c.ps1') -Source $sourcePath -Output $program -Mode explain
            exit $LASTEXITCODE
        }
        $cMode = if ($Mode -eq 'check') { 'check' } elseif ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-c.ps1') -Source $sourcePath -Output $program -Mode $cMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.hs', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'explain') {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-haskell.ps1') -Source $sourcePath -Output $program -Mode explain
            exit $LASTEXITCODE
        }
        $haskellMode = if ($Mode -eq 'check') { 'check' } elseif ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-haskell.ps1') -Source $sourcePath -Output $program -Mode $haskellMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.calima', [StringComparison]::OrdinalIgnoreCase)) {
        if ($Mode -eq 'inspect') {
            $calimaScript = Join-Path $PSScriptRoot 'build-calima.ps1'
            $lowered = Join-Path $scratch 'calima-lowered.hlir'
            $expressionFile = $lowered + '.expr.csv'
            $inspectMode = if ($Spans) { 'inspect-spans' } else { 'inspect' }
            & $calimaScript -Source $sourcePath -Output $lowered -Mode $inspectMode -CheckedProfile:$ProfileInspect | Out-Null
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            $origin = @{}
            $encodedMap = [IO.File]::ReadAllText($lowered + '.map.json')
            foreach ($match in [regex]::Matches($encodedMap,
                '"generatedLine":(\d+),"sourceLine":(\d+),"sourceColumn":(\d+)')) {
                $origin[$match.Groups[1].Value] = @($match.Groups[2].Value, $match.Groups[3].Value)
            }
            if ($origin.Count -eq 0) { throw 'Native Calima source map missing' }
            $expressionOrigin = @{}
            [byte[]]$calimaSource = [IO.File]::ReadAllBytes($sourcePath)
            $sourceStarts = [Collections.Generic.List[int]]::new()
            $sourceStarts.Add(0)
            for ($i = 0; $i -lt $calimaSource.Length; $i++) {
                if ($calimaSource[$i] -eq 10) { $sourceStarts.Add($i + 1) }
            }
            $expressionRows = [IO.File]::ReadAllLines($expressionFile)
            $expressionHeader = if ($Spans) { 'MCEXPR02' } else { 'MCEXPR01' }
            if ($expressionRows.Length -eq 0 -or $expressionRows[0] -ne $expressionHeader) {
                throw 'Native Calima expression map missing'
            }
            foreach ($expressionRow in $expressionRows | Select-Object -Skip 1) {
                $pair = $expressionRow.Split([char]',')
                if ($pair.Length -ne $(if ($Spans) { 4 } else { 2 })) { throw 'Native Calima expression map entry invalid' }
                $generatedOffset = [int]$pair[0]
                $sourceOffset = [int]$pair[1]
                if ($sourceOffset -lt 0 -or $sourceOffset -ge $calimaSource.Length) {
                    throw 'Native Calima expression source offset invalid'
                }
                $index = $sourceStarts.BinarySearch($sourceOffset)
                if ($index -lt 0) { $index = -$index - 2 }
                $place = @(($index + 1), ($sourceOffset - $sourceStarts[$index] + 1))
                if ($Spans) {
                    $spanStart = [int]$pair[2]
                    $spanEnd = [int]$pair[3]
                    if ($spanStart -lt 0 -or $spanStart -gt $sourceOffset -or
                        $spanEnd -le $sourceOffset -or $spanEnd -gt $calimaSource.Length) {
                        throw 'Native Calima expression span invalid'
                    }
                    $startIndex = $sourceStarts.BinarySearch($spanStart)
                    if ($startIndex -lt 0) { $startIndex = -$startIndex - 2 }
                    $endIndex = $sourceStarts.BinarySearch($spanEnd)
                    if ($endIndex -lt 0) { $endIndex = -$endIndex - 2 }
                    $place += @(($startIndex + 1), ($spanStart - $sourceStarts[$startIndex] + 1),
                        ($endIndex + 1), ($spanEnd - $sourceStarts[$endIndex] + 1))
                }
                $expressionOrigin[[string]$generatedOffset] = $place
            }
            $raw = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'mosaic.ps1') inspect $lowered -Target $Target
            if ($LASTEXITCODE -ne 0) { throw 'Native Calima byte map failed' }
            if ($Spans) {
                [Console]::WriteLine("kind`tgeneratedLine`tsourceLine`tsourceColumn`tsourceStartLine`tsourceStartColumn`tsourceEndLine`tsourceEndColumn`tfrom`tto")
            } else {
                [Console]::WriteLine("kind`tgeneratedLine`tsourceLine`tsourceColumn`tfrom`tto")
            }
            foreach ($row in @($raw) | Select-Object -Skip 1) {
                $fields = $row -split "`t"
                $place = $origin[$fields[2]]
                if ($fields[0] -eq 'expression' -and $expressionOrigin.ContainsKey($fields[1])) {
                    $place = $expressionOrigin[$fields[1]]
                }
                $sourceLine = if ($place) { $place[0] } else { 0 }
                $sourceColumn = if ($place) { $place[1] } else { 0 }
                if ($Spans) {
                    $sourceStartLine = if ($place -and $place.Length -ge 6) { $place[2] } else { 0 }
                    $sourceStartColumn = if ($place -and $place.Length -ge 6) { $place[3] } else { 0 }
                    $sourceEndLine = if ($place -and $place.Length -ge 6) { $place[4] } else { 0 }
                    $sourceEndColumn = if ($place -and $place.Length -ge 6) { $place[5] } else { 0 }
                    [Console]::WriteLine("$($fields[0])`t$($fields[2])`t$sourceLine`t$sourceColumn`t$sourceStartLine`t$sourceStartColumn`t$sourceEndLine`t$sourceEndColumn`t$($fields[4])`t$($fields[5])")
                } else {
                    [Console]::WriteLine("$($fields[0])`t$($fields[2])`t$sourceLine`t$sourceColumn`t$($fields[4])`t$($fields[5])")
                }
            }
            return
        }
        if ($Mode -eq 'explain') {
            & (Join-Path $PSScriptRoot 'build-calima.ps1') -Source $sourcePath -Output $program -Mode explain
            $calimaStatus = $LASTEXITCODE
            if ($calimaStatus -ne 0) { exit $calimaStatus }
            return
        }
        $calimaMode = if ($Target -eq 'wasm') { 'wasm' } elseif ($Target -eq 'linux') { 'linux' } else { 'native' }
        & (Join-Path $PSScriptRoot 'build-calima.ps1') -Source $sourcePath -Output $program -Mode $calimaMode | Out-Null
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } elseif ($sourcePath.EndsWith('.hlir', [StringComparison]::OrdinalIgnoreCase)) {
        [byte[]]$sourceBytes = [IO.File]::ReadAllBytes($sourcePath)
        $lowered = Join-Path $scratch 'source.hlir'
        [IO.File]::WriteAllBytes($lowered, $sourceBytes)
        if (-not $TrustedNativeExec -and $sourceBytes.Length -gt 2097168 -and
            [Text.Encoding]::ASCII.GetString($sourceBytes).Contains('native_exec')) {
            throw 'Native trust scan exceeds 2097168 bytes'
        }
        if (-not $TrustedNativeExec -and $sourceBytes.Length -le 2097168) {
            $scan = Join-Path $scratch 'trusted-binding-scan.exe'
            $scanResult = Join-Path $scratch 'trusted-binding-result.bin'
            Invoke-Binary $compiler (Join-Path $root 'native/trusted_binding_scan.hlir') $scan 'trust binding scan build'
            Invoke-Binary $scan $lowered $scanResult 'trust binding scan'
            [byte[]]$answer = [IO.File]::ReadAllBytes($scanResult)
            if ($answer.Length -eq 24) {
                $offset = [BitConverter]::ToUInt64($answer, 0)
                $line = [BitConverter]::ToUInt64($answer, 8)
                $column = [BitConverter]::ToUInt64($answer, 16)
                [Console]::Error.WriteLine("native_exec requires -TrustedNativeExec at byte $offset, line $line, column $column")
                exit 1
            }
            if ($answer.Length -ne 1 -or $answer[0] -ne 0) {
                throw 'invalid Native trust scan result'
            }
        }
        $writer = $compiler
        if ($Target -eq 'linux') {
            $writer = Join-Path $scratch 'linux-writer.exe'
            Invoke-Binary $compiler (Join-Path $root 'source/growable-compiler-v1.hlir') $writer 'cross-writer build'
        }
        if ($Target -eq 'wasm' -or $Mode -eq 'inspect') {
            $prefix = if ($Mode -eq 'inspect') {
                if ($Target -eq 'wasm') { '(target mapw2)' } else { '(target map2)' }
            } else { '(target wasm)' }
            [byte[]]$header = [Text.Encoding]::ASCII.GetBytes($prefix + [char]10)
            [byte[]]$joined = [byte[]]::new($header.Length + $sourceBytes.Length)
            [Array]::Copy($header, 0, $joined, 0, $header.Length)
            [Array]::Copy($sourceBytes, 0, $joined, $header.Length, $sourceBytes.Length)
            [IO.File]::WriteAllBytes($lowered, $joined)
        }
        Invoke-Binary $writer $lowered $program 'program build'
        if ($Mode -eq 'explain') {
            if (-not $script:refusalStatus) { [Console]::WriteLine('Native accepted') }
            else {
                $raw = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int32]$script:refusalStatus), 0)
                $category = $raw % 256
                $position = [int][Math]::Floor($raw / 256)
                if ($Target -eq 'wasm') { $position = [Math]::Max(0, $position - 14) }
                [Console]::Error.WriteLine("refusal category $category at byte $position")
                foreach ($row in [IO.File]::ReadAllLines((Join-Path $root 'native/refusal-categories.tsv'))) {
                    $fields = $row.Split([char]9)
                    if ($fields[0] -eq [string]$category) {
                        [Console]::Error.WriteLine("$($fields[1]): $($fields[2])")
                        break
                    }
                }
                $line = 1; $start = 0
                for ($i = 0; $i -lt [Math]::Min($position, $sourceBytes.Length); $i++) {
                    if ($sourceBytes[$i] -eq 10) { $line++; $start = $i + 1 }
                }
                $end = $start
                while ($end -lt $sourceBytes.Length -and $sourceBytes[$end] -ne 10) { $end++ }
                $excerpt = [Text.Encoding]::ASCII.GetString($sourceBytes, $start, $end - $start).TrimEnd("`r")
                [Console]::Error.WriteLine("line $line, column $($position - $start + 1): $excerpt")
                exit 1
            }
        }
    } else { throw 'Native CLI admits Tessera, bounded Calima, Go and Python pilots, Forth, COBOL, Scheme or BASIC' }
    if ($Mode -eq 'explain') { }
    elseif ($Mode -eq 'inspect') {
        [byte[]]$map = [IO.File]::ReadAllBytes($program)
        if ($map.Length -lt 16 -or ($map.Length - 16) % 32 -ne 0 -or
            [Text.Encoding]::ASCII.GetString($map, 0, 8) -ne 'MOSMAP02') { throw 'invalid Native map2 output' }
        $starts = [Collections.Generic.List[int]]::new()
        $starts.Add(0)
        for ($i = 0; $i -lt $sourceBytes.Length; $i++) { if ($sourceBytes[$i] -eq 10) { $starts.Add($i + 1) } }
        [Console]::WriteLine("kind`tsource`tline`tcolumn`tfrom`tto")
        for ($at = 16; $at -lt $map.Length; $at += 32) {
            $code = [BitConverter]::ToUInt64($map, $at)
            if ($code -gt 2) { throw 'invalid Native map2 kind' }
            $position = [int64][BitConverter]::ToUInt64($map, $at + 8) - $header.Length
            if ($position -lt 0 -or $position -ge $sourceBytes.Length) { throw 'invalid Native map2 source offset' }
            $lo = 0
            $hi = $starts.Count - 1
            while ($lo -lt $hi) {
                $mid = [int][Math]::Ceiling(($lo + $hi) / 2.0)
                if ($starts[$mid] -le $position) { $lo = $mid } else { $hi = $mid - 1 }
            }
            $name = @('fn','statement','expression')[$code]
            $from = [BitConverter]::ToUInt64($map, $at + 16)
            $to = [BitConverter]::ToUInt64($map, $at + 24)
            [Console]::WriteLine("$name`t$position`t$($lo + 1)`t$($position - $starts[$lo] + 1)`t$from`t$to")
        }
    } elseif ($Mode -eq 'check') { Write-Output "Native accepted: $sourcePath -> $Target" }
    elseif ($Mode -eq 'build') {
        $outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
        [void](New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outputPath)))
        [IO.File]::WriteAllBytes($outputPath, [IO.File]::ReadAllBytes($program))
        if (Test-Path -LiteralPath ($program + '.map.json')) {
            [IO.File]::WriteAllBytes($outputPath + '.map.json', [IO.File]::ReadAllBytes($program + '.map.json'))
        }
        Write-Output "Native built: $outputPath"
    } else {
        # Preserve raw stdout, stderr and the program's own exit status.
        $info = [Diagnostics.ProcessStartInfo]::new($program)
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardInput = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $child = [Diagnostics.Process]::Start($info)
        try {
            $stdout = $child.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
            $stderr = $child.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
            try {
                if ($InputFile) {
                    $stream = [IO.File]::OpenRead((Resolve-Path -LiteralPath $InputFile).Path)
                    try {
                        $stream.CopyTo($child.StandardInput.BaseStream)
                    } catch [IO.IOException] {
                        # A bounded program can finish before consuming the entire file.
                        if (($_.Exception.HResult -band 65535) -notin 109,232) { throw }
                    } finally { $stream.Dispose() }
                }
            } finally { $child.StandardInput.Close() }
            $child.WaitForExit()
            $stdout.GetAwaiter().GetResult() | Out-Null
            $stderr.GetAwaiter().GetResult() | Out-Null
            $runStatus = $child.ExitCode
        } finally { $child.Dispose() }
    }
} finally {
    $scratchFull = [IO.Path]::GetFullPath($scratch)
    if ($scratchFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $scratchFull)) {
        Remove-Item -LiteralPath $scratchFull -Recurse -Force
    }
}
if ($Mode -eq 'run') { exit $runStatus }
