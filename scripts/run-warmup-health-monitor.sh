#!/usr/bin/env bash
set -e

export PATH="$HOME/.nvm/versions/node/v18.20.8/bin:$HOME/.nvm/versions/node/v22.22.0/bin:$HOME/.npm-global/bin:$PATH"

cd /var/www/html/successai_backend
node ./scripts/warmup-health-monitor.mjs
