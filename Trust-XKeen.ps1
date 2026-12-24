# Windows PowerShell 5.1 / PowerShell 7
[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High', DefaultParameterSetName='SSH')]
param(
    [Parameter(Mandatory=$true, ParameterSetName="SSH")]
    [ipaddress]$Router,
    [Parameter(ParameterSetName="SSH")][ValidateRange(1,65535)][int]$SshPort = 22,
    [Parameter(ParameterSetName="SSH")][ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,31}$')][string]$User = 'root',
    [Parameter(Mandatory=$true, ParameterSetName="File")]
    [string]$CertificatePath,
    [string]$Fingerprint,
    [switch]$CheckOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $Fingerprint) {
    $Fingerprint = Read-Host 'Вставьте SHA-256 из проверенного сеанса SSH (64 знака, можно с двоеточиями)'
}
$expected = ($Fingerprint -replace '[:\s-]','').ToUpperInvariant()
if ($expected -notmatch '^[A-F0-9]{64}$') { throw 'Нужен полный отпечаток SHA-256.' }
if ($PSCmdlet.ParameterSetName -eq 'File') {
    $pem = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $CertificatePath).ProviderPath).Trim()
} else {
    $address = $Router.IPAddressToString
    if ($address -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') {
        throw 'Укажите локальный IPv4 роутера из мастера.'
    }
    $ssh = (Get-Command ssh.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Write-Host "Получаю публичный сертификат по SSH: $User@$address (порт $SshPort)"
    $reply = & $ssh -T -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=10 -p $SshPort "$User@$address" 'cat /opt/etc/xkeen-manager-https/ca.pem'
    if ($LASTEXITCODE -ne 0) { throw 'Ошибка SSH. Сначала подтвердите ключ роутера в обычном сеансе ssh.' }
    $pem = ($reply -join "`n").Trim()
}
if ($pem -notmatch '\A-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\r\n]+)\s+-----END CERTIFICATE-----\z') {
    throw 'Ожидался один публичный сертификат PEM.'
}
$raw = [Convert]::FromBase64String($Matches[1])
$sha = [Security.Cryptography.SHA256]::Create()
try { $actual = [BitConverter]::ToString($sha.ComputeHash($raw)).Replace('-', '') }
finally { $sha.Dispose() }
if ($actual -cne $expected) { throw 'SHA-256 не совпадает. Импорт остановлен.' }

$cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($raw)
$store = [Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
try {
    $constraints = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' }
    $usage = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.15' }
    if ($cert.HasPrivateKey -or $cert.Subject -cne $cert.Issuer -or
        $cert.Subject -notmatch '^CN=XKeen Manager Local [a-f0-9]{12}$' -or
        -not $constraints -or -not $constraints.CertificateAuthority -or
        -not $constraints.HasPathLengthConstraint -or $constraints.PathLengthConstraint -ne 0 -or
        -not $usage -or -not ($usage.KeyUsages -band [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign)) {
        throw 'Ожидался корневой сертификат мастера XKeen Manager.'
    }
    $now = Get-Date
    if ($now -lt $cert.NotBefore -or $now -ge $cert.NotAfter) { throw 'Проверьте время Windows и срок сертификата.' }
    Write-Host "Сертификат: $($cert.Subject)"
    Write-Host "SHA-256: $actual"
    Write-Host "Действует до $($cert.NotAfter.ToString('yyyy-MM-dd'))."
    if ($CheckOnly) { Write-Host 'Проверка пройдена. Хранилище не изменялось.'; return }
    $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
    if ($store.Certificates.Contains($cert)) { Write-Host 'Сертификат уже установлен.'; return }
    $store.Close()
    Write-Host 'Windows будет доверять сертификатам, подписанным этим центром. Защитите доступ к роутеру.'
    if ($PSCmdlet.ShouldProcess("CurrentUser\Root · $($cert.Subject)", 'Добавить доверенный корневой сертификат')) {
        $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        $store.Add($cert)
        if (-not $store.Certificates.Contains($cert)) { throw 'Ошибка проверки импорта.' }
        Write-Host 'Готово. Перезапустите браузер и откройте ссылку из мастера.'
    }
} finally {
    $store.Close()
    $cert.Dispose()
}
