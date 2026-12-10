#!/bin/sh
# Volumes are mounted owned by root: create the data folders, hand them to
# the "app" user, then run the server as that user (not as root).
set -e

if [ "$(id -u)" = "0" ]; then
  mkdir -p /data "$UPLOAD_DIR" "$CHROMA_PATH"
  chown -R app:app /data
  exec setpriv --reuid=app --regid=app --init-groups "$@"
fi

exec "$@"
