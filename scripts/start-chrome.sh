#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
project_dir="$(cd -- "${script_dir}/.." && pwd)"
debug_port="${1:-9222}"
profile_dir="${2:-${project_dir}/.browser-profiles/chrome-shared-${debug_port}}"

if ! [[ "${debug_port}" =~ ^[0-9]+$ ]] || (( debug_port < 1024 || debug_port > 65535 )); then
  echo "Port must be an integer between 1024 and 65535" >&2
  exit 2
fi

mkdir -p -- "${profile_dir}"
chmod 700 -- "${profile_dir}"

chrome_bin=""
for candidate in google-chrome-stable google-chrome chromium chromium-browser; do
  if command -v "${candidate}" >/dev/null 2>&1; then
    chrome_bin="$(command -v "${candidate}")"
    break
  fi
done

if [[ -z "${chrome_bin}" ]]; then
  echo "Chrome/Chromium was not found in PATH" >&2
  exit 1
fi

exec "${chrome_bin}" \
  --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port="${debug_port}" \
  --user-data-dir="${profile_dir}" \
  --no-first-run \
  --no-default-browser-check
