$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & node scripts/workers.mjs start
    exit $LASTEXITCODE
} finally { Pop-Location }
