#!/usr/bin/env bash
# Restores a data dump of production (auth.sql and public.sql from `supabase db dump --data-only
# --use-copy`) into the local stack, whose schema comes from supabase/migrations, and checks that
# every table holds as many rows as its COPY block. The schema is never restored from a dump: a dump
# leaves out the triggers on auth tables and the revoked client grants.
# Usage: .github/scripts/restore-backup.sh <directory with auth.sql and public.sql>
set -euo pipefail

DIR=$1
DB_URL=${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}

# Tables a dump fills, as a comma-separated list of quoted names.
tables_of() { grep -oE '^COPY "[a-z_]+"\."[a-z_]+"' "$1" | sed -E 's/^COPY //' | paste -sd, -; }

# "schema.table rows" for every COPY block of a dump; a block ends with a line of a backslash and a dot.
# The marker goes through the environment, because awk -v would turn the backslash into an escape.
copy_counts() {
  COPY_END="$(printf '\134')." awk '
    /^COPY "/ { split($2, name, "\""); table = name[2] "." name[4]; rows = 0; inside = 1; next }
    inside && $0 == ENVIRON["COPY_END"] { print table, rows; inside = 0; next }
    inside { rows++ }
  ' "$1"
}

# One transaction: empty the tables the dumps fill (the migrations and seed add rows of their own),
# then load auth before public, whose player tables refer to auth.users. Replica mode keeps the
# triggers on auth.users from creating players a second time.
{
  echo "set session_replication_role = replica;"
  echo "truncate $(tables_of "$DIR/auth.sql"), $(tables_of "$DIR/public.sql") cascade;"
  cat "$DIR/auth.sql" "$DIR/public.sql"
} > "$DIR/restore.sql"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 --single-transaction -f "$DIR/restore.sql" > /dev/null
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -c "select public.refresh_autocomplete_cache()" > /dev/null

counted=$( { copy_counts "$DIR/auth.sql"; copy_counts "$DIR/public.sql"; } | wc -l)
if [ "$counted" -eq 0 ]; then echo "::error::No COPY block found in the dump"; exit 1; fi

failed=0
while read -r table expected; do
  actual=$(psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "select count(*) from $table")
  if [ "$actual" != "$expected" ]; then
    echo "::error::$table holds $actual rows after the restore, the dump has $expected"
    failed=1
  fi
done < <(copy_counts "$DIR/auth.sql"; copy_counts "$DIR/public.sql")
[ "$failed" -eq 0 ] || exit 1
echo "Restored $(copy_counts "$DIR/auth.sql" | wc -l) auth and $(copy_counts "$DIR/public.sql" | wc -l) public tables; row counts match the dump."
