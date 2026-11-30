#!/usr/bin/env bash
# Restores a data dump of production (data.sql from `supabase db dump --data-only --use-copy
# -s auth,public`, one snapshot) into the local stack, whose schema comes from supabase/migrations,
# then checks what loading in replica mode skips: foreign keys, and that accounts and perfumes exist.
# The schema is never restored from a dump: a dump leaves out the triggers on auth tables and the
# revoked client grants. psql reports only the SQLSTATE of an error, because its usual context
# quotes the failing row (player emails and password hashes) into the public job log.
# Usage: .github/scripts/restore-backup.sh <directory with data.sql>
set -euo pipefail

DIR=$1
DB_URL=${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:24322/postgres}
QUIET_ERRORS=(-v VERBOSITY=sqlstate -v SHOW_CONTEXT=never)

# Tables the dump fills, as a comma-separated list of quoted names.
TABLES=$(grep -oE '^COPY "[a-z_]+"\."[a-z_]+"' "$DIR/data.sql" | sed -E 's/^COPY //' | sort -u | paste -sd, -)
if [ -z "$TABLES" ]; then echo "::error::The dump fills no table"; exit 1; fi

# One transaction: empty the tables the dump fills (the migrations and seed add rows of their own),
# then load it. The dump sets replica mode itself, which keeps the triggers on auth.users from
# creating players a second time and also skips foreign key checks; they are checked below.
{
  echo "truncate $TABLES cascade;"
  cat "$DIR/data.sql"
} > "$DIR/restore.sql"
psql "$DB_URL" -X -q "${QUIET_ERRORS[@]}" -v ON_ERROR_STOP=1 --single-transaction -f "$DIR/restore.sql" > /dev/null
# The checks raise messages that name a constraint, never a row, so their text may be shown.
psql "$DB_URL" -X -q -v VERBOSITY=terse -v SHOW_CONTEXT=never -v ON_ERROR_STOP=1 -f "$(dirname "$0")/restore-backup-checks.sql" > /dev/null
echo "Restored $(echo "$TABLES" | tr ',' '\n' | wc -l) tables; foreign keys hold and accounts and perfumes exist."
