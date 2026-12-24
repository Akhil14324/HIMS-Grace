<#
Creates the local HIMS database users and databases, and writes .env.
Run once, from the project folder:  powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1
You are asked for the PostgreSQL superuser password; it is not stored.
#>
param([string]$PgBin = 'C:\Program Files\PostgreSQL\18\bin', [int]$Port = 5432)
$ErrorActionPreference = 'Stop'

$psql = Join-Path $PgBin 'psql.exe'
if (-not (Test-Path $psql)) { throw "psql was not found at $psql. Is PostgreSQL 18 installed?" }
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'
if (Test-Path $envFile) { throw ".env already exists. Move it aside first; this script will not overwrite it." }

function New-Password {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $_.ToString('x2') })
}
$migrator = New-Password
$app = New-Password

$sql = @"
SELECT 'CREATE ROLE hims_migrator LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hims_migrator') \gexec
SELECT 'CREATE ROLE hims_app LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hims_app') \gexec
ALTER ROLE hims_migrator PASSWORD '$migrator';
ALTER ROLE hims_app PASSWORD '$app';
SELECT 'CREATE DATABASE hims_dev OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_dev') \gexec
SELECT 'CREATE DATABASE hims_test OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_test') \gexec
SELECT 'CREATE DATABASE hims_shadow OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_shadow') \gexec
ALTER SYSTEM SET listen_addresses = 'localhost';
"@

$secure = Read-Host 'PostgreSQL superuser (postgres) password' -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
try {
  # Sent on standard input so no password appears on a command line.
  $sql | & $psql -X -q -v ON_ERROR_STOP=1 -h localhost -p $Port -U postgres -d postgres
  if ($LASTEXITCODE -ne 0) { throw 'psql failed; nothing was written to .env.' }
}
finally {
  Remove-Item Env:PGPASSWORD
}

$lines = @(
  "DATABASE_URL=postgresql://hims_app:$app@localhost:$Port/hims_dev"
  "MIGRATION_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$Port/hims_dev"
  "SHADOW_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$Port/hims_shadow"
  "TEST_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$Port/hims_test"
  "TEST_APP_DATABASE_URL=postgresql://hims_app:$app@localhost:$Port/hims_test"
)
[System.IO.File]::WriteAllLines($envFile, $lines)
Write-Host 'Done. Database users and databases are ready and .env is written.'
Write-Host 'Restart the PostgreSQL service (or the computer) so it listens on localhost only.'
