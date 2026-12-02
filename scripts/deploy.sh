#!/usr/bin/env bash
# Build locally and deploy to the server (port 8081; leaves other services on the box alone).
# HTTPS: once /etc/letsencrypt/live/drive.wwwang.tw exists, the server .env points SSL_CERT/SSL_KEY at it.
set -euo pipefail
cd "$(dirname "$0")/.."
SSH="ssh -p <ssh-port> -i <ssh-key> -o BatchMode=yes <user>@<server-ip>"
npm run build
tar czf - package.json package-lock.json server shared dist deploy \
  | $SSH 'mkdir -p /opt/crazy-split-drive && tar xzf - -C /opt/crazy-split-drive && cd /opt/crazy-split-drive \
      && npm ci --omit=dev --no-audit --no-fund \
      && if [ -f /etc/letsencrypt/live/drive.wwwang.tw/fullchain.pem ]; then \
           printf "SSL_CERT=/etc/letsencrypt/live/drive.wwwang.tw/fullchain.pem\nSSL_KEY=/etc/letsencrypt/live/drive.wwwang.tw/privkey.pem\n" > .env; \
         else rm -f .env; fi \
      && cp deploy/crazy-split-drive.service /etc/systemd/system/crazy-split-drive.service \
      && systemctl daemon-reload && systemctl enable crazy-split-drive >/dev/null 2>&1 \
      && systemctl restart crazy-split-drive && sleep 1 && systemctl is-active crazy-split-drive'
