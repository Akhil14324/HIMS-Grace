# Shared by the backup and restore scripts. Dot-source it; it does nothing by itself.

$script:Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

function Get-PgTool([string]$Name, [string]$PgBin) {
  $path = Join-Path $PgBin "$Name.exe"
  if (-not (Test-Path $path)) { throw "$Name was not found in $PgBin. Is PostgreSQL 18 installed?" }
  $path
}

function Get-EnvValue([string]$Name) {
  $file = Join-Path $script:Root '.env'
  $line = Get-Content $file | Where-Object { $_ -match "^\s*$Name\s*=" } | Select-Object -First 1
  if (-not $line) { throw "$Name is not set in .env." }
  ($line -split '=', 2)[1].Trim().Trim('"')
}

# Puts a connection URL into the PG* variables, so that no password is on a command line.
function Set-PgConnection([string]$Url) {
  $uri = [System.Uri]$Url.Trim()
  if ($uri.Scheme -notmatch '^postgres(ql)?$') { throw 'That is not a postgresql:// address.' }
  $user, $password = $uri.UserInfo -split ':', 2
  $query = @{}
  foreach ($pair in $uri.Query.TrimStart('?') -split '&') {
    if ($pair) { $key, $value = $pair -split '=', 2; $query[$key] = [System.Uri]::UnescapeDataString($value) }
  }
  $env:PGHOST = $uri.Host
  $env:PGPORT = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
  $env:PGUSER = [System.Uri]::UnescapeDataString($user)
  $env:PGPASSWORD = [System.Uri]::UnescapeDataString("$password")
  $env:PGDATABASE = $uri.AbsolutePath.TrimStart('/')
  if ($uri.Host -notin 'localhost', '127.0.0.1') {
    # Anywhere else, the server's certificate is always checked.
    $env:PGSSLMODE = 'verify-full'
    $cert = if ($query.sslrootcert) { $query.sslrootcert } else { 'certs/supabase-prod-ca-2021.crt' }
    if (-not [System.IO.Path]::IsPathRooted($cert)) { $cert = Join-Path $script:Root $cert }
    $env:PGSSLROOTCERT = $cert
  }
}

function Clear-PgConnection {
  foreach ($name in 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE', 'PGSSLROOTCERT') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
  }
}

# One line per table: name|rows. Used to compare a restored copy with what was backed up.
function Get-RowCounts([string]$Psql) {
  $sql = @'
SELECT c.relname || '|' || (xpath('/row/n/text()',
  query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY c.relname;
'@
  $rows = $sql | & $Psql -X -q -t -A -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) { throw 'Could not count the rows.' }
  $rows | Where-Object { $_ }
}
