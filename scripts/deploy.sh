#!/usr/bin/env bash
# Build locally and deploy to the server (port 8081; does not touch other games on the box).
# Server details live in deploy/deploy.env (git-ignored); see deploy/deploy.env.example.
# HTTPS: if /etc/letsencrypt/live/$DEPLOY_DOMAIN exists on the server, the service uses it.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f deploy/deploy.env ] || { echo "missing deploy/deploy.env (copy deploy/deploy.env.example)"; exit 1; }
set -a; . deploy/deploy.env; set +a
SSH="ssh -p $DEPLOY_SSH_PORT -i $DEPLOY_SSH_KEY -o BatchMode=yes $DEPLOY_USER@$DEPLOY_HOST"
LIVE="/etc/letsencrypt/live/$DEPLOY_DOMAIN"
npm run build
tar czf - package.json package-lock.json server shared dist deploy/crazy-split-drive.service \
  | $SSH "mkdir -p /opt/crazy-split-drive && tar xzf - -C /opt/crazy-split-drive && cd /opt/crazy-split-drive \
      && npm ci --omit=dev --no-audit --no-fund \
      && if [ -f $LIVE/fullchain.pem ]; then \
           printf 'SSL_CERT=$LIVE/fullchain.pem\nSSL_KEY=$LIVE/privkey.pem\n' > .env; \
         else rm -f .env; fi \
      && cp deploy/crazy-split-drive.service /etc/systemd/system/crazy-split-drive.service \
      && systemctl daemon-reload && systemctl enable crazy-split-drive >/dev/null 2>&1 \
      && systemctl restart crazy-split-drive && sleep 1 && systemctl is-active crazy-split-drive"
