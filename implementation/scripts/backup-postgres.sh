#!/usr/bin/env bash
# Daily automated Postgres backup (Launch Gate OPS-01).
# Keeps 14 days locally in BACKUP_DIR and optionally syncs off-box if RCLONE_REMOTE is set.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/rekordly}"
PG_CONTAINER="${PG_CONTAINER:-rekordly-postgres}"
PG_USER="${POSTGRES_USER:-rekordly}"
PG_DB="${POSTGRES_DB:-rekordly}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/${PG_DB}_${STAMP}.sql.gz"

docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-privileges | gzip -9 > "$OUT_FILE"
chmod 600 "$OUT_FILE"

SIZE_BYTES="$(stat -c%s "$OUT_FILE")"
if [[ "$SIZE_BYTES" -lt 100 ]]; then
  echo "ERROR: backup file $OUT_FILE looks empty ($SIZE_BYTES bytes)" >&2
  exit 1
fi

echo "Backup written: $OUT_FILE ($SIZE_BYTES bytes)"

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  rclone copy "$OUT_FILE" "$RCLONE_REMOTE"
  echo "Uploaded off-box backup to $RCLONE_REMOTE"
fi

find "$BACKUP_DIR" -name "${PG_DB}_*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
