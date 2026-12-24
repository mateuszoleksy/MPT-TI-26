#!/usr/bin/env bash
# Runs on the VM as root (via `az vm run-command` from GitHub Actions, or by hand):
#   /srv/promo/deploy.sh sha-1a2b3c4
# Deploys the given image tag. If the stack is not healthy afterwards, it goes back to the
# previous tag. The last line of output is DEPLOY_RESULT=ok|rolled_back|failed, which CI checks.
set -euo pipefail

TAG=${1:?usage: deploy.sh <image-tag>}
if [[ ! $TAG =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "invalid image tag: $TAG" >&2
  echo "DEPLOY_RESULT=failed"
  exit 1
fi

cd /srv/promo

ensure_auth_env() {
  if [[ ! -e .env ]]; then
    (umask 077; : > .env)
  fi
  chmod 600 .env

  if ! grep -Eq '^AUTH_SESSION_SECRET=.+$' .env; then
    local secret
    secret=$(openssl rand -hex 32 2>/dev/null || od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    if [[ ! $secret =~ ^[[:xdigit:]]{64}$ ]]; then
      echo "Failed to generate AUTH_SESSION_SECRET" >&2
      return 1
    fi

    if grep -q '^AUTH_SESSION_SECRET=' .env; then
      sed -i "s|^AUTH_SESSION_SECRET=.*|AUTH_SESSION_SECRET=$secret|" .env
    else
      printf 'AUTH_SESSION_SECRET=%s\n' "$secret" >> .env
    fi
    echo "Generated AUTH_SESSION_SECRET in .env"
  fi

  if ! grep -q '^AUTH_COOKIE_SECURE=' .env; then
    printf 'AUTH_COOKIE_SECURE=true\n' >> .env
  fi

  chmod 600 .env
}

ensure_auth_env

upsert() {
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >>.env; fi
}

previous=$(sed -n 's/^IMAGE_TAG=//p' .env)

# Brings the stack up on a tag. `up` fails if migrate fails or the api never becomes healthy.
start() {
  upsert IMAGE_TAG "$1"
  docker compose pull --quiet &&
    docker compose up -d --remove-orphans
}

# End-to-end check inside the VM: nginx (web) -> api -> Postgres.
# TLS / Caddy is checked from outside by the CI smoke test.
healthy() {
  for _ in $(seq 1 12); do
    if docker compose exec -T web wget -q -O /dev/null http://127.0.0.1/api/health; then
      return 0
    fi
    sleep 5
  done
  return 1
}

echo "Deploying $TAG (previous: ${previous:-none})"

if start "$TAG" && healthy; then
  # Remove images not used by any container and older than a week (rollback can re-pull)
  docker image prune -af --filter until=168h >/dev/null || true
  echo "DEPLOY_RESULT=ok tag=$TAG"
  exit 0
fi

echo "Deploy of $TAG is not healthy" >&2
docker compose ps -a || true
docker compose logs --no-color --tail 40 migrate api web || true

if [[ -n $previous && $previous != "$TAG" ]]; then
  echo "Rolling back to $previous"
  if start "$previous" && healthy; then
    echo "DEPLOY_RESULT=rolled_back tag=$previous"
    exit 1
  fi
fi

echo "DEPLOY_RESULT=failed"
exit 1
