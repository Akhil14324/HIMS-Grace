<#
Proves a backup can be restored, using the local disposable database (SHADOW_DATABASE_URL in .env).
It empties that database, restores the file, compares row counts and protections, then empties it
again. It cannot restore anywhere else.

  powershell -ExecutionPolicy Bypass -File scripts\restore-rehearsal.ps1 -File <backup.dump>
  add -Keep to leave the restored copy in place
#>
param(
  [Parameter(Mandatory)][string]$File,
  [switch]$Keep,
  [string]$PgBin = 'C:\Program Files\PostgreSQL\18\bin'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\pg-connection.ps1')

$restore = Get-PgTool 'pg_restore' $PgBin
$psql = Get-PgTool 'psql' $PgBin
$File = (Resolve-Path $File).Path
if (-not (Test-Path "$File.counts")) { throw "The row counts file is missing: $File.counts" }

$url = Get-EnvValue 'SHADOW_DATABASE_URL'
$uri = [System.Uri]$url
if ($uri.Host -notin 'localhost', '127.0.0.1' -or $uri.Query -match 'host=' -or $uri.AbsolutePath -notmatch '_shadow$') {
  throw 'SHADOW_DATABASE_URL must be a local database whose name ends in _shadow.'
}

function Clear-Target {
  # An empty schema with PostgreSQL's usual rights.
  'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC;' |
    & $psql -X -q -v ON_ERROR_STOP=1 -c 'SET client_min_messages = warning' -f -
  if ($LASTEXITCODE -ne 0) { throw 'Could not empty the rehearsal database.' }
}

$list = [System.IO.Path]::GetTempFileName()
try {
  Set-PgConnection $url
  Clear-Target

  # Left out: the schema itself (just created) and rights belonging to the host's own logins.
  $contents = & $restore --list $File
  if ($LASTEXITCODE -ne 0) { throw 'That file is not a readable backup.' }
  $contents | Where-Object {
    $_ -notmatch ' (SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public) ' -and
    ($_ -notmatch ' DEFAULT ACL ' -or $_ -match ' hims_migrator$')
  } | Set-Content -Path $list -Encoding ascii

  Write-Host "Restoring into $env:PGDATABASE on this computer ..."
  & $restore --single-transaction --no-owner --use-list=$list --dbname=$env:PGDATABASE $File
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed. Nothing was restored.' }

  $expected = Get-Content "$File.counts"
  $actual = Get-RowCounts $psql
  $different = Compare-Object $expected $actual
  if ($different) {
    $different | Format-Table -AutoSize | Out-String | Write-Host
    throw 'The restored row counts differ from those taken at backup time.'
  }
  $rows = ($actual | ForEach-Object { [int]($_ -split '\|')[1] } | Measure-Object -Sum).Sum
  Write-Host "Row counts match: $($actual.Count) tables, $rows rows."

  $checks = @'
GRANT USAGE ON SCHEMA public TO hims_app;
SELECT CASE WHEN
  NOT has_table_privilege('hims_app', 'public.audit_log', 'UPDATE')
  AND NOT has_table_privilege('hims_app', 'public.audit_log', 'DELETE')
  AND has_table_privilege('hims_app', 'public.audit_log', 'INSERT')
  AND EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
              WHERE t.tgrelid = 'public.audit_log'::regclass AND p.proname = 'refuse_change')
THEN 'ok' ELSE 'missing' END;
'@
  $protected = $checks | & $psql -X -q -t -A -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0 -or "$protected".Trim() -ne 'ok') { throw 'The audit log protections were not restored.' }
  Write-Host 'Audit log protections are in place.'

  if ($Keep) { Write-Host "The copy is left in $env:PGDATABASE." }
  else { Clear-Target; Write-Host 'Rehearsal passed; the copy has been removed.' }
}
finally {
  Remove-Item $list -ErrorAction SilentlyContinue
  Clear-PgConnection
}
