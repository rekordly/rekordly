#!/usr/bin/env bash
# Isolated Postgres restore rehearsal (Launch Gate OPS-02).
# Restores the latest backup into a temporary DB, verifies core table counts, and cleans up.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/rekordly}"
PG_CONTAINER="${PG_CONTAINER:-rekordly-postgres}"
PG_USER="${POSTGRES_USER:-rekordly}"
PG_DB="${POSTGRES_DB:-rekordly}"
TEMP_DB="rekordly_restore_rehearsal"

LATEST_FILE="${1:-$(ls -1t "$BACKUP_DIR"/${PG_DB}_*.sql.gz 2>/dev/null | head -n 1 || true)}"
if [[ -z "$LATEST_FILE" || ! -f "$LATEST_FILE" ]]; then
  echo "ERROR: no backup file found in $BACKUP_DIR" >&2
  exit 1
fi

echo "Rehearsing restore from: $LATEST_FILE"
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "DROP DATABASE IF EXISTS $TEMP_DB;"
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "CREATE DATABASE $TEMP_DB;"

cleanup() {
  docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "DROP DATABASE IF EXISTS $TEMP_DB;" >/dev/null 2>&1 || true
}
trap cleanup EXIT

gunzip -c "$LATEST_FILE" | docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$TEMP_DB" >/dev/null

docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$TEMP_DB" -c "
  SELECT 'users' AS table_name, COUNT(*) FROM users
  UNION ALL SELECT 'workspaces', COUNT(*) FROM workspaces
  UNION ALL SELECT 'ledger_entries', COUNT(*) FROM ledger_entries
  UNION ALL SELECT 'subscriptions', COUNT(*) FROM subscriptions;
"
echo "Restore rehearsal PASSED."
