#!/usr/bin/env bash
# Creates the local HIMS database users and databases, and writes .env (macOS and Linux).
# Run once, from the project folder:  bash scripts/setup-local-db.sh
# Connects as a PostgreSQL superuser. By default that is your own login over the local socket.
# Override with PGUSER, PGHOST, PGPORT and PG_BIN if yours differs.
set -euo pipefail
cd "$(dirname "$0")/.."

port="${PGPORT:-5432}"
if [ -n "${PG_BIN:-}" ]; then
  psql="$PG_BIN/psql"
elif command -v psql >/dev/null 2>&1; then
  psql="$(command -v psql)"
else
  psql="/Applications/Postgres.app/Contents/Versions/18/bin/psql"
fi
[ -x "$psql" ] || { echo "psql was not found. Is PostgreSQL 18 installed? Set PG_BIN to its bin folder." >&2; exit 1; }
[ ! -e .env ] || { echo ".env already exists. Move it aside first; this script will not overwrite it." >&2; exit 1; }

# New passwords would break another checkout that already uses these logins.
existing="$("$psql" -X -At -p "$port" -d postgres -c "SELECT count(*) FROM pg_roles WHERE rolname IN ('hims_migrator', 'hims_app')")"
if [ "$existing" != "0" ] && [ "${1:-}" != "--reset-passwords" ]; then
  echo "The HIMS logins already exist. Copy .env from the other checkout, or run again with" >&2
  echo "--reset-passwords to give them new passwords (the old .env then stops working)." >&2
  exit 1
fi

new_password() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
migrator="$(new_password)"
app="$(new_password)"

# Sent on standard input so no password appears on a command line.
"$psql" -X -q -v ON_ERROR_STOP=1 -p "$port" -d postgres <<SQL
SELECT 'CREATE ROLE hims_migrator LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hims_migrator') \gexec
SELECT 'CREATE ROLE hims_app LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hims_app') \gexec
ALTER ROLE hims_migrator PASSWORD '$migrator';
ALTER ROLE hims_app PASSWORD '$app';
SELECT 'CREATE DATABASE hims_dev OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_dev') \gexec
SELECT 'CREATE DATABASE hims_test OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_test') \gexec
SELECT 'CREATE DATABASE hims_shadow OWNER hims_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hims_shadow') \gexec
SQL

umask 077
cat > .env <<ENV
DATABASE_URL=postgresql://hims_app:$app@localhost:$port/hims_dev
MIGRATION_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$port/hims_dev
SHADOW_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$port/hims_shadow
TEST_DATABASE_URL=postgresql://hims_migrator:$migrator@localhost:$port/hims_test
TEST_APP_DATABASE_URL=postgresql://hims_app:$app@localhost:$port/hims_test
ENV

echo "Done. Database users and databases are ready and .env is written."
echo "Check that PostgreSQL listens on this computer only: SHOW listen_addresses; should say localhost."
