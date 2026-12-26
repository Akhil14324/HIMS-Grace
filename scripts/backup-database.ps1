<#
Copies the HIMS database to a file on this computer. It only reads the database.

  powershell -ExecutionPolicy Bypass -File scripts\backup-database.ps1
      asks for the owner (hims_migrator) connection address, hidden
  ... -File scripts\backup-database.ps1 -FromEnv MIGRATION_DATABASE_URL
      takes the address from .env (for rehearsing on the local database)

The file holds everything, including password hashes. Keep it private. See docs/OPERATIONS.md.
#>
param(
  [string]$OutDir = (Join-Path $env:USERPROFILE 'HIMS-backups'),
  [string]$FromEnv,
  [string]$PgBin = 'C:\Program Files\PostgreSQL\18\bin'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\pg-connection.ps1')

$dump = Get-PgTool 'pg_dump' $PgBin
$psql = Get-PgTool 'psql' $PgBin
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
if ("$OutDir\".StartsWith("$script:Root\", [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'Keep backups outside the project folder.'
}

if ($FromEnv) { $url = Get-EnvValue $FromEnv }
else {
  $secure = Read-Host 'Owner database URL (hidden)' -AsSecureString
  $url = [System.Net.NetworkCredential]::new('', $secure).Password
}

try {
  Set-PgConnection $url
  New-Item -ItemType Directory -Force $OutDir | Out-Null
  $name = 'hims-{0}-{1}' -f $env:PGDATABASE, (Get-Date -Format 'yyyyMMdd-HHmmss')
  $file = Join-Path $OutDir "$name.dump"
  Write-Host "Backing up $env:PGDATABASE on $env:PGHOST ..."
  # Only the application's schema and the two extensions it needs, not the host's own schemas.
  & $dump --format=custom --no-owner --schema=public --extension=btree_gist --extension=pg_trgm --file=$file
  if ($LASTEXITCODE -ne 0) { Remove-Item $file -ErrorAction SilentlyContinue; throw 'pg_dump failed; no backup was kept.' }
  Get-RowCounts $psql | Set-Content -Path "$file.counts" -Encoding ascii
  Write-Host "Backup written: $file"
  Write-Host ('{0:N0} KB, {1} tables' -f ((Get-Item $file).Length / 1KB), (Get-Content "$file.counts").Count)
}
finally { Clear-PgConnection }
