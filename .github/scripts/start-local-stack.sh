#!/usr/bin/env bash
# Starts the local Supabase stack: `supabase <arguments>` (start or db start). The database container
# sometimes fails with "failed to bind host port 0.0.0.0:54322/tcp: address already in use" (three
# runs on 2026-11-29; moving the ephemeral port range did not help). A failed start logs what holds
# the stack's ports and the containers it left, stops the stack and tries once more with --debug, so
# the next failure shows its cause.
# Usage: .github/scripts/start-local-stack.sh start -x studio,...   |   ... db start
set -euo pipefail

if pnpm exec supabase "$@"; then exit 0; fi

echo "::warning::The local stack did not start; listeners on its ports and containers, then one more try."
sudo ss -ltnp | grep -E ':5432[0-9] ' || echo "(nothing listens on 54320-54329)"
docker ps -a --format '{{.Names}} {{.Status}} {{.Ports}}' || true
pnpm exec supabase stop --no-backup
pnpm exec supabase --debug "$@"
