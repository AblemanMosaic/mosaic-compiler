# Run a bounded compiler stage with binary pipes and no console window.
# The caller handles diagnostics for stages with an expected refusal path.
function Invoke-MosaicCompilerStage([string]$Executable, [byte[]]$InputBytes, [string]$Stage, [bool]$AllowRefusal = $false, [bool]$AllowEmpty = $false) {
    $info = [Diagnostics.ProcessStartInfo]::new((Resolve-Path -LiteralPath $Executable).Path)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $child = [Diagnostics.Process]::Start($info)
    $outputStream = [IO.MemoryStream]::new()
    try {
        $drain = $child.StandardOutput.BaseStream.CopyToAsync($outputStream)
        $errors = $child.StandardError.ReadToEndAsync()
        $writeFailure = $null
        try {
            $child.StandardInput.BaseStream.Write($InputBytes, 0, $InputBytes.Length)
        } catch [IO.IOException] {
            # An early refusal may close the pipe before it reads all input.
            $writeFailure = $_
        } finally {
            $child.StandardInput.Close()
        }
        $drain.GetAwaiter().GetResult() | Out-Null
        $detail = $errors.GetAwaiter().GetResult()
        $child.WaitForExit()
        $status = $child.ExitCode
        if ($status -ne 0) {
            if (-not $AllowRefusal) { throw "$Stage refused (exit $status): $detail" }
            return [pscustomobject]@{ Status = $status; Bytes = [byte[]]::new(0) }
        }
        if ($writeFailure) { throw $writeFailure }
        if (!$outputStream.Length -and -not $AllowEmpty) { throw "$Stage produced empty output" }
        return [pscustomobject]@{ Status = 0; Bytes = $outputStream.ToArray() }
    } finally {
        $outputStream.Dispose()
        $child.Dispose()
    }
}
