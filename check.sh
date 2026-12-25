#!/bin/bash
# Every check of this app. GitHub and the AI run this same command, so what passes here passes there.
#   ./check.sh           everything except the two below
#   ./check.sh --ssh     the tests that need a real SSH server; Docker runs one for them on port 2299
#   ./check.sh --audit   known holes in libraries: it needs the network, and may turn red without any change of yours
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
if [ "${1:-}" = --audit ]; then
  npm audit --audit-level=high
  command -v cargo-audit > /dev/null || { echo "cargo-audit is missing: cargo install cargo-audit --locked" >&2; exit 1; }
  cd src-tauri && exec cargo audit
fi
if [ "${1:-}" = --ssh ]; then
  port=2299
  [ -d node_modules ] || npm ci
  npm run build
  docker build -q -t unixterm-sshd tests/sshd
  server="$(docker run -d --rm -p "127.0.0.1:$port:22" unixterm-sshd)"
  trap 'docker rm -f "$server" > /dev/null' EXIT
  # Docker opens the port before sshd is there, so wait for the greeting of sshd itself
  for try in {1..50}; do
    greeting="$( (exec 3<> "/dev/tcp/127.0.0.1/$port" && timeout 1 head -c 4 <&3) 2> /dev/null || true)"
    [ "$greeting" != "SSH-" ] || break
    [ "$try" != 50 ] || { docker logs "$server" >&2; echo "the SSH server did not start" >&2; exit 1; }
    sleep 0.2
  done
  UNIXTERM_TEST_PORT=$port cargo test --locked --manifest-path src-tauri/Cargo.toml -- --ignored
  exit
fi
for t in check_files check_docs check_code check_app; do python3 "tools/$t.py"; done
[ -d node_modules ] || npm ci
npm run build          # types, then the page. Rust needs dist/ to exist
npm test --if-present
cd src-tauri
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
