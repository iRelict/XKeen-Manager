# Tests never import into Windows. Pass a test CA and server leaf from the sandbox.
param(
    [Parameter(Mandatory=$true)] [string]$Ca,
    [Parameter(Mandatory=$true)] [string]$Leaf
)
$ErrorActionPreference = 'Stop'
$script = Join-Path (Split-Path $PSScriptRoot) 'Trust-XKeen.ps1'
function Get-Fingerprint([string]$Path) {
    $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new((Resolve-Path $Path).ProviderPath)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($hash.ComputeHash($cert.RawData)).Replace('-', ':') }
    finally { $cert.Dispose(); $hash.Dispose() }
}
function Expect-Failure([scriptblock]$Action, [string]$Text) {
    try { & $Action }
    catch {
        if ($_.Exception.Message -notlike "*$Text*") { throw }
        return
    }
    throw "Expected rejection: $Text"
}
$pin = Get-Fingerprint $Ca
& $script -CertificatePath $Ca -Fingerprint $pin -CheckOnly
& $script -CertificatePath $Ca -Fingerprint $pin -WhatIf
Expect-Failure { & $script -CertificatePath $Ca -Fingerprint ('0' * 64) -CheckOnly } 'SHA-256'
Expect-Failure { & $script -CertificatePath $Ca -Fingerprint 'abcd' -CheckOnly } 'SHA-256'
Expect-Failure { & $script -CertificatePath $Leaf -Fingerprint (Get-Fingerprint $Leaf) -CheckOnly } 'корневой'
Expect-Failure { & $script -Router 127.0.0.1 -Fingerprint $pin -CheckOnly } 'IPv4'
Write-Host 'PASS PowerShell: fingerprint verification, dry run and invalid inputs'
