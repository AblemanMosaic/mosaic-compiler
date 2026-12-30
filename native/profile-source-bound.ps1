# File framing only. Count the optional final LF before stripping it.
function Read-NativeProfileFile([string]$SourcePath, [string]$Language, [string]$Mode) {
    $limit = 4096
    $stream = [IO.File]::OpenRead((Resolve-Path -LiteralPath $SourcePath).Path)
    try {
        $reader = [IO.BinaryReader]::new($stream)
        try { $bytes = $reader.ReadBytes($limit + 1) }
        finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
    if ($bytes.Length -le $limit) {
        if ($bytes.Length -eq 0 -or $bytes[-1] -ne 10) { return ,$bytes }
        $content = [byte[]]::new($bytes.Length - 1)
        [Array]::Copy($bytes, $content, $content.Length)
        return ,$content
    }
    if ($Mode -ne 'explain') {
        [Console]::Error.WriteLine("Native $Language profile source exceeds $limit bytes")
        return
    }
    $line = 1
    $column = 1
    for ($i = 0; $i -lt $limit; $i++) {
        if ($bytes[$i] -eq 10) { $line++; $column = 1 }
        else { $column++ }
    }
    $stage = if ($Language -eq 'Python') { '' } else { ',"stage":"' + $Language + '"' }
    [Console]::Error.WriteLine(('{{"schema":"mosaic.profile-native-diagnostic.v1","language":"{0}","code":13,"line":{1},"column":{2}{3}}}' -f $Language, $line, $column, $stage))
}
