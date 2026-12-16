#!/usr/bin/env bash
set -euo pipefail

# TMPDIR must be inside a directory controlled by this user and without
# group/other write permissions (not the shared /tmp directory).
TEST_DIR="$(mktemp -d "${TMPDIR:?Set TMPDIR to a trusted directory}/disco-backup-test.XXXXXXXXXX")"
trap 'rm -rf -- "$TEST_DIR"' EXIT
SCRIPT="$(cd "$(dirname "$0")" && pwd)/backup-sqlite.sh"
mkdir -m 700 "$TEST_DIR/backups"
sqlite3 "$TEST_DIR/source.sqlite" 'CREATE TABLE entries(value); INSERT INTO entries VALUES (42);'
printf 'DATABASE_PATH=%s\n' "$TEST_DIR/source.sqlite" > "$TEST_DIR/env"

# An old predictable backup name must not be used, even if it is a symlink.
victim="$TEST_DIR/victim"
printf 'unchanged\n' > "$victim"
ln -s "$victim" "$TEST_DIR/backups/disco-$(date +%Y%m%d-%H%M%S).sqlite"
bash "$SCRIPT" "$TEST_DIR/env" "$TEST_DIR/backups"
[[ "$(cat "$victim")" == unchanged ]]
mapfile -t backups < <(find "$TEST_DIR/backups" -name '*.sqlite.gz' -type f)
[[ "${#backups[@]}" == 1 ]]
[[ "$(stat -c '%a' "${backups[0]}")" == 600 ]]
gzip -dc "${backups[0]}" > "$TEST_DIR/restored.sqlite"
[[ "$(sqlite3 "$TEST_DIR/restored.sqlite" 'SELECT value FROM entries')" == 42 ]]

chmod 777 "$TEST_DIR/backups"
if bash "$SCRIPT" "$TEST_DIR/env" "$TEST_DIR/backups"; then
  echo 'FAIL: backup accepted a directory writable by other users' >&2
  exit 1
fi
echo 'backup security test passed'
