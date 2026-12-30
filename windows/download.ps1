# A failed transfer must never become a cached build input. Only the
# expected bytes are moved to their final name, even after a retry.
function Get-CoopDownload([string]$Directory, [string]$Url, [string]$Name, [string]$Digest) {
    $path = Join-Path $Directory $Name
    if (Test-Path -LiteralPath $path) {
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $Digest) { throw "Unexpected download for $Name" }
        return $path
    }
    $partial = "$path.$([guid]::NewGuid().ToString('N')).part"
    try {
        for ($attempt = 1; $attempt -le 4; ++$attempt) {
            try {
                Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $partial -TimeoutSec 180 -ErrorAction Stop
                break
            } catch {
                $status = [int]$_.Exception.Response.StatusCode
                if ($attempt -eq 4 -or ($status -and $status -notin 408,429 -and $status -lt 500)) { throw }
                Write-Warning "Temporary download failure for $Name (status $status). Retrying."
                Start-Sleep -Seconds (2 * $attempt)
            }
        }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $partial).Hash -ne $Digest) { throw "Unexpected download for $Name" }
        [IO.File]::Move($partial, $path)
        return $path
    } finally {
        if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
    }
}
