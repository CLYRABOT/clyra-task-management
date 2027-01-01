# Run Clyra on a server with Docker

You need a Linux server (a small VPS is enough) with Docker and git, and a domain pointing to it.

```
browser → your HTTPS proxy → frontend (127.0.0.1:5183) → backend, rust → postgres
```

Only your proxy is reachable from outside. The database and the servers have no public ports.
The server is moving from Node (`backend`) to Rust (`rust`) route by route; the frontend sends
each route that moved to `rust`, and to `backend` while `rust` is down, so both must run.

## Install

```sh
git clone <this repository> clyra && cd clyra
cat > deploy/docker/.env <<EOF
CLYRA_URL=https://clyra.example.com
CLYRA_SECRET_KEY=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
SMTP_URL=smtp://user:password@smtp.example.com:587
MAIL_FROM="Clyra <no-reply@example.com>"
EOF
chmod 600 deploy/docker/.env
docker compose -f deploy/docker/compose.yaml up -d --build
```

- `CLYRA_URL` must be exactly the address people open, or sign-in fails with "Invalid origin".
- Without `SMTP_URL`, emails are written to the log instead of sent, including sign-in links.
- `CLYRA_EMAILS=invitations` emails invitations only. Sign-in codes, email verification and changing your address
  are then off, and password reset links go to the log for you to pass on:
  `docker compose -f deploy/docker/compose.yaml logs --since 1h backend | grep reset-password`
- `CLYRA_EMAILS=none` sends no email at all, so you don't need `SMTP_URL`. Inviting someone gives you a link to pass on
  yourself, and people with an account also see the invitation in their inbox. Everything the previous point turns off
  is off here too.
- Sign-up is invite-only: the first account is open, so **create yours right away**. Set `CLYRA_SIGNUP=open` to let
  anyone join.
- `CLYRA_HTTP_PORT` changes the local port (default 5183).
- For Google or company sign-in, add the settings to the same file ([SSO guide](sso.md)).

## HTTPS

With nginx, inside the `server` block for your domain (get the certificate with `certbot --nginx`):

```nginx
client_max_body_size 50m;

location / {
    proxy_pass http://127.0.0.1:5183;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    # Live updates and document editing use WebSockets.
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 1h;
}
```

With Caddy on the server, this is all: `clyra.example.com { reverse_proxy 127.0.0.1:5183 }`

## Update

```sh
git pull && docker compose -f deploy/docker/compose.yaml up -d --build
```

Database changes are applied at startup. Back up first.

## Deploy from GitHub

`.github/workflows/deploy.yml` updates the server after each push to `main`, once every CI job has passed for that
commit. It connects over SSH and runs `deploy/docker/deploy.sh`, which gets the code, builds, backs up the database to
`~/clyra-backups` (the last 7 are kept), restarts, and checks that the new version answers. If the build fails, the
running version stays. If the new version doesn't start, the deploy fails and the site stays down until you fix it.

Install Clyra on the server first, as above. Then, on your own computer, with the `gh` command signed in:

```sh
SERVER=clyra.example.com
SERVER_USER=deploy          # the user that runs Clyra on the server; it needs docker and git
SERVER_PATH=/home/deploy/clyra

# A key used only for deploys, without a password
ssh-keygen -t ed25519 -N "" -C clyra-deploy -f ~/.ssh/clyra_deploy
ssh-copy-id -i ~/.ssh/clyra_deploy.pub "$SERVER_USER@$SERVER"

# Only main may use the secrets
gh api -X PUT 'repos/{owner}/{repo}/environments/production' \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api -X POST 'repos/{owner}/{repo}/environments/production/deployment-branch-policies' -f name=main

gh secret set DEPLOY_HOST --env production --body "$SERVER"
gh secret set DEPLOY_USER --env production --body "$SERVER_USER"
gh secret set DEPLOY_PATH --env production --body "$SERVER_PATH"
gh secret set DEPLOY_SSH_KEY --env production < ~/.ssh/clyra_deploy
ssh-keyscan "$SERVER" 2> /dev/null | gh secret set DEPLOY_KNOWN_HOSTS --env production

gh variable set DEPLOY_ENABLED --body true
gh workflow run deploy.yml && sleep 5 && gh run watch
```

- If SSH isn't on port 22, set `DEPLOY_PORT` too, and use `ssh-copy-id -p` and `ssh-keyscan -p`.
- `gh variable set DEPLOY_ENABLED --body false` turns deploys off.
- `DEPLOY_KNOWN_HOSTS` is optional: without it the deploy trusts whatever host key the server
  presents at the time (with a warning in the run). Set it to pin the real key.
- Settings stay in `deploy/docker/.env` on the server; GitHub never sees them.
- A user who can run docker can control the whole server, so treat the key like the root password.
- Changing a tracked file on the server by hand stops the next deploy that touches that file.
- CI publishes the Rust server's image to `ghcr.io/<owner>/clyra-rust`, and the deploy pulls it
  instead of compiling Rust on the server. If the package is private, log the server in once
  (`docker login ghcr.io` with a token that can read packages); otherwise the deploy builds Rust
  there, which works but takes several minutes.

## Back up

```sh
clyra() { docker compose -f deploy/docker/compose.yaml "$@"; }
clyra exec -T postgres pg_dump -U clyra -Fc clyra > clyra-$(date +%F).dump
clyra exec -T backend tar -C /app/data -cz . > clyra-files-$(date +%F).tar.gz
```

Copy both files, and `deploy/docker/.env`, off the server.

## Restore

This **replaces** the current database. With `clyra` defined as above:

```sh
clyra stop backend
clyra exec -T postgres psql -U clyra -d postgres -c 'drop database clyra' -c 'create database clyra'
clyra exec -T postgres pg_restore -U clyra -d clyra --no-owner < clyra-2027-01-31.dump
clyra start backend
clyra exec -T backend tar -C /app/data -xz < clyra-files-2027-01-31.tar.gz
```

## Moving from the development setup

If the server ran `compose.dev.yaml` and `pnpm dev`, stop `pnpm dev`, then copy the database into a **new, empty**
install before anyone signs up:

```sh
clyra() { docker compose -f deploy/docker/compose.yaml "$@"; }
docker compose -f deploy/docker/compose.dev.yaml exec -T postgres pg_dump -U clyra -Fc clyra > move.dump
clyra up -d --wait postgres
clyra exec -T postgres pg_restore -U clyra -d clyra --no-owner < move.dump
clyra up -d --build
clyra cp ./apps/server/data/. backend:/app/data    # uploaded files, if that folder exists
docker compose -f deploy/docker/compose.dev.yaml down    # keeps its data
```

Keep the same `CLYRA_SECRET_KEY`.
