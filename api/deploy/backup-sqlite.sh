#!/usr/bin/env bash
set -euo pipefail
umask 077

ENV_FILE="${1:-/etc/disco/disco-api.env}"
BACKUP_DIR="${2:-/var/backups/disco}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "missing env file: $ENV_FILE" >&2
  exit 1
fi

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "sqlite3 is required" >&2
  exit 1
fi

set -a
. "$ENV_FILE"
set +a

if [[ -z "${DATABASE_PATH:-}" ]]; then
  echo "DATABASE_PATH is not set" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
BACKUP_DIR="$(realpath -e -- "$BACKUP_DIR")"

# Every parent must be controlled by root or the invoking account and must
# not be writable by other users. Otherwise a directory can be replaced while
# a privileged backup is being created.
current="$BACKUP_DIR"
while :; do
  owner="$(stat -c '%u' -- "$current")"
  mode="$(stat -c '%a' -- "$current")"
  if [[ "$owner" != 0 && "$owner" != "$(id -u)" ]] || (( (8#$mode & 8#022) != 0 )); then
    echo "unsafe backup directory or parent: $current" >&2
    exit 1
  fi
  [[ "$current" == / ]] && break
  current="$(dirname -- "$current")"
done

timestamp="$(date +%Y%m%d-%H%M%S)"
# Create a private, unpredictable directory before SQLite opens the output.
# Never reuse a pre-existing filename or follow a pre-created symlink.
temp_dir="$(mktemp -d "$BACKUP_DIR/.disco-backup.XXXXXXXXXX")"
trap 'rm -rf -- "$temp_dir"' EXIT
backup_file="$temp_dir/backup.sqlite"
sqlite3 "$DATABASE_PATH" ".backup '$backup_file'"
gzip "$backup_file"
final_file="$BACKUP_DIR/disco-$timestamp-${temp_dir##*.}.sqlite.gz"
mv -T -- "$backup_file.gz" "$final_file"

find "$BACKUP_DIR" -type f -name 'disco-*.sqlite.gz' -mtime +14 -delete

echo "backup written to $final_file"
