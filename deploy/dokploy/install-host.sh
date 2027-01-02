#!/usr/bin/env bash
set -euo pipefail

source_dir=$(cd "$(dirname "$0")" && pwd)
installation=/var/lib/ptw-internal
program=/opt/ptw-internal
inputs=${1:?Provide a private directory with verification-keys.json, push-private and push-public}
push_contact=${2:?Provide the push worker mailto contact}
umask 077

install -d -m 0700 "$installation"
install -d -m 0755 "$installation/clock" "$program"
for secret in db-owner db-migrator db-runtime auth-secret offline-device-key; do
  if [[ ! -f "$installation/$secret" ]]; then
    temporary=$(mktemp "$installation/.secret.XXXXXX")
    openssl rand -hex 40 > "$temporary"
    chmod 0444 "$temporary"
    mv -n "$temporary" "$installation/$secret"
  fi
done
install -C -m 0555 "$source_dir/../compose/init-db.sh" "$installation/init-db.sh"
if [[ ! -f "$installation/verification-keys.json" ]]; then
  install -m 0444 "$inputs/verification-keys.json" "$installation/verification-keys.json"
fi
if [[ ! -f "$installation/compose.env" ]]; then
  install -m 0444 "$inputs/push-private" "$installation/push-private"
  dns_name=$(tailscale status --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
  if [[ "$dns_name" != *.ts.net || "$push_contact" != mailto:* ]]; then
    printf '%s\n' 'A Tailscale HTTPS name and a mailto push contact are required.' >&2
    exit 1
  fi
  {
    printf 'PTW_LOCAL_DIR=%s\n' "$installation"
    printf 'PTW_ORIGIN=https://%s:8443\n' "$dns_name"
    printf 'PTW_PUSH_PUBLIC_KEY=%s\n' "$(cat "$inputs/push-public")"
    printf 'PTW_PUSH_SUBJECT=%s\n' "$push_contact"
    printf 'PTW_VEHICLE_DUTY_IDS=\n'
  } > "$installation/compose.env"
fi

docker volume create ptw-internal-db >/dev/null
docker volume create ptw-internal-evidence >/dev/null
install -m 0755 "$source_dir/clock.py" "$source_dir/release.py" "$program/"
install -m 0644 "$source_dir"/ptw-internal-*.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ptw-internal-clock.timer
systemctl start ptw-internal-clock.service
printf '%s\n' 'Internal volumes, installation files and clock publisher are ready.'
