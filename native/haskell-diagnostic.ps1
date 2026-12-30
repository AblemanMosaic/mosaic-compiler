param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Calima,
    [Parameter(Mandatory=$true)][string]$Diagnostic
)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'profile-origin.ps1') -Language Haskell -Source $Source -Calima $Calima -Diagnostic $Diagnostic
exit $LASTEXITCODE
