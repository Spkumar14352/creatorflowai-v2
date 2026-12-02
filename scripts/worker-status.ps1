$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & node scripts/workers.mjs status
    exit $LASTEXITCODE
} finally { Pop-Location }
