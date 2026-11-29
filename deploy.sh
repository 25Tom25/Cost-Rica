#!/usr/bin/env bash
# Build dist/_worker.js from public/ and deploy it to Cloudflare Pages (production).
# The Cloudflare token is injected by the session's network proxy.
set -euo pipefail
cd "$(dirname "$0")"
node build-worker.js
curl -sS "https://api.cloudflare.com/client/v4/accounts/077b93e9e4a5bd63af534817069ef20b/pages/projects/costarica-expenses/deployments" \
  --form-string "manifest={}" --form-string "branch=main" \
  -F "_worker.js=@dist/_worker.js;filename=_worker.js;type=application/javascript+module" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print('success' if d.get('success') else d.get('errors'))"
