# Mosaic supplies the original profile coordinates. Join them to the Calima map.
param(
    [Parameter(Mandatory=$true)][ValidateSet('Go','Rust','C','Python','Haskell')][string]$Language,
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Calima,
    [string]$Map,
    [string]$Diagnostic
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = if ($env:MOSAIC_NATIVE_COMPILER) { $env:MOSAIC_NATIVE_COMPILER } else { Join-Path $root 'build/mosaic-compiler.exe' }
function Invoke-ProfileMapperStage([string]$Executable, [byte[]]$Bytes) {
    $info = [Diagnostics.ProcessStartInfo]::new((Resolve-Path -LiteralPath $Executable).Path)
    $info.CreateNoWindow = $true
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $child = [Diagnostics.Process]::Start($info)
    $result = [IO.MemoryStream]::new()
    try {
        $drain = $child.StandardOutput.BaseStream.CopyToAsync($result)
        $child.StandardInput.BaseStream.Write($Bytes, 0, $Bytes.Length)
        $child.StandardInput.Close()
        $drain.GetAwaiter().GetResult() | Out-Null
        $child.WaitForExit()
        if ($child.ExitCode -ne 0 -or !$result.Length) { throw 'Native profile mapping failed' }
        return ,$result.ToArray()
    } finally {
        $result.Dispose()
        $child.Dispose()
    }
}
$mapper = Join-Path ([IO.Path]::GetTempPath()) ('mosaic-profile-origin-' + [Guid]::NewGuid().ToString('N') + '.exe')
try {
    $program = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'profile_origin.hlir'))
    [IO.File]::WriteAllBytes($mapper, (Invoke-ProfileMapperStage $compiler $program))
    [byte[]]$request = [Text.Encoding]::ASCII.GetBytes("$Language`n") +
        [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Source).Path) + 0 +
        [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Calima).Path) + 0
    if ($Diagnostic) {
        $record = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Diagnostic).Path)
        if (!$record.Length) { throw 'Native Calima diagnostic missing' }
        $request += $record
    } else {
        if (!$Map) { throw 'Native Calima map missing' }
        $rows = [IO.File]::ReadAllLines((Resolve-Path -LiteralPath $Map).Path)
        $header = "kind`tgeneratedLine`tsourceLine`tsourceColumn"
        $spans = $rows.Length -and ($rows[0].Split([char]9).Length -eq 10)
        if ($spans) { $header += "`tsourceStartLine`tsourceStartColumn`tsourceEndLine`tsourceEndColumn" }
        if (!$rows.Length -or $rows[0] -ne "$header`tfrom`tto") { throw 'Native Calima map header malformed' }
        if ($spans) {
            $seen = @{}
            $buffer = [Text.StringBuilder]::new("SPANS`n")
            foreach ($row in $rows) {
                $f = $row.Split([char]9)
                if ($f[0] -ne 'expression' -or [int]$f[4] -eq 0) { continue }
                if ($f[2] -ne $f[4] -or $f[4] -ne $f[6]) { throw 'Profile expression crosses lines' }
                $key = "$($f[2]),$($f[5])"
                if (!$seen.ContainsKey($key)) {
                    $seen[$key] = $true
                    [void]$buffer.Append("X$($f[2])`t$($f[3])`t$($f[5])`t$($f[7])`n")
                }
            }
            $request += [Text.Encoding]::ASCII.GetBytes($buffer.ToString())
        }
    }
    $mapped = [Text.Encoding]::ASCII.GetString((Invoke-ProfileMapperStage $mapper $request))
} finally {
    if (Test-Path -LiteralPath $mapper) { Remove-Item -LiteralPath $mapper -Force }
}
if ($Diagnostic) {
    [Console]::Error.Write($mapped)
    exit 1
}
$origins = [Collections.Generic.List[string]]::new()
$origins.Add("0`t0")
$expressions = @{}
foreach ($line in ($mapped.TrimEnd() -split "`n")) {
    if (!$line.StartsWith('X')) { $origins.Add($line); continue }
    $f = $line.Substring(1).Split([char]9)
    $expressions["$($f[0]),$($f[1])"] = "$($f[2])`t$($f[3])`t$($f[2])`t$($f[4])`t$($f[2])`t$($f[5])"
}
[Console]::WriteLine($rows[0])
$width = if ($spans) { 10 } else { 6 }
foreach ($row in $rows | Select-Object -Skip 1) {
    $fields = $row.Split([char]9)
    if ($fields.Length -ne $width) { throw 'Native Calima map row malformed' }
    $origin = [int]$fields[2]
    if ($origin -lt 0 -or $origin -ge $origins.Count) { $origin = 0 }
    $place = $origins[$origin]
    if ($spans) {
        if ($fields[0] -eq 'expression' -and [int]$fields[4] -gt 0) {
            $place = $expressions["$origin,$($fields[5])"]
            if (!$place) { throw 'Native profile span missing' }
        } else { $place += "`t0`t0`t0`t0" }
    }
    [Console]::WriteLine("$($fields[0])`t$($fields[1])`t$place`t$($fields[-2])`t$($fields[-1])")
}
