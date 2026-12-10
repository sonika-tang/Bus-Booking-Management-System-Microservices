# Infrastructure and deployment

## Deployment model

We use **one Linux VM running the same Docker Compose stack as local development**:

```text
Internet ──> VM :80  ──> gateway (nginx) ──> 4 services ──> 4 MySQL databases
         └─> VM :3000 ──> Grafana (password protected) <── Prometheus, Loki, Alloy
```

- **Why one VM with Compose?** It's the plan in the project proposal. Local and cloud behave the same, and it's enough to demonstrate deployment, logs and metrics.
- **No builds on the VM.** The VM only **pulls images** that CI built and published, using the tag set in `IMAGE_TAG`.
- **Two public ports only:** 80 (the gateway) and 3000 (Grafana). Databases, services and Prometheus are never exposed.

| File | Purpose |
|---|---|
| [docker-compose.prod.yml](docker-compose.prod.yml) | Production overrides on top of the root `docker-compose.yml`: log rotation, and images from the registry |
| [scripts/setup-vm.sh](scripts/setup-vm.sh) | One-time VM setup: Docker, Compose and the firewall |
| [scripts/deploy.sh](scripts/deploy.sh) | Check `.env`, pull images, start the databases, apply database changes, start or update containers, then wait for the health checks |
| [scripts/migrate.sh](scripts/migrate.sh) | Applies new `db/init` SQL files to databases that already have data. Run by `deploy.sh`. |
| [scripts/healthcheck.sh](scripts/healthcheck.sh) | Checks `/health` and `/health/<service>` through the gateway. Exit code 0 means healthy. |

## VM requirements

| | Minimum |
|---|---|
| OS | Ubuntu 22.04 or 24.04 |
| CPU and RAM | 2 vCPU and **4 GB RAM**. Four MySQL servers plus the monitoring stack won't fit well in 2 GB. |
| Disk | 20 GB |
| Open ports | 22 (SSH), 80 (HTTP), 3000 (Grafana), in both the provider's firewall and `ufw` |

## First deployment (manual)

1. **Create the VM** with your provider and SSH into it.
2. **Set up Docker and the firewall:**
   ```bash
   git clone <repo-url> bus-booking-management && cd bus-booking-management
   bash infrastructure/scripts/setup-vm.sh
   exit   # log out and back in, so the docker group applies
   ```
3. **Create the production `.env`:**
   ```bash
   cd bus-booking-management
   cp .env.example .env
   nano .env
   ```
   - Set `GATEWAY_PORT=80`.
   - Set `IMAGE_NAMESPACE=ghcr.io/sonika-tang` and `IMAGE_TAG` to the commit SHA you want to deploy.
   - Replace **every** `change-me` value with a strong random secret.
   - Fill in the `BAKONG_*` values and set `PAYMENT_PROVIDER=bakong` (or remove it). `deploy.sh` stops if they are missing.
4. **Log in to the registry** (only needed if the images are private):
   ```bash
   docker login            # Docker Hub
   docker login ghcr.io    # GitHub Container Registry
   ```
5. **Deploy:**
   ```bash
   bash infrastructure/scripts/deploy.sh
   ```
6. **Check it from your laptop:**
   ```bash
   bash infrastructure/scripts/healthcheck.sh http://<vm-public-ip>
   ```
   Then open `http://<vm-public-ip>:3000` (Grafana) and log in as `admin` with `GRAFANA_ADMIN_PASSWORD`.

**To update to a new version:** run `IMAGE_TAG=<new-sha> bash infrastructure/scripts/deploy.sh`.

**To roll back:** run the same command with the previous SHA.

## Database changes

MySQL runs `db/init/*.sql` only when a database volume is empty. The VM's volumes already have data, so a SQL file added later never runs there by itself.

`deploy.sh` runs [scripts/migrate.sh](scripts/migrate.sh) after starting the databases and before starting the services. It applies each listed file once and skips it if the file isn't in that version yet or the database already has it.

To add a database change:

1. Add the SQL file to `services/<service>/db/init/` with the next number. Don't edit a file that is already deployed.
2. Add a line at the bottom of `migrate.sh`: `apply_once <db service> <database> <sql file> <table> <a column the file adds>`.

To apply it to your local database without losing data:

```bash
docker compose up -d --wait identity-db schedule-db booking-db payment-db
bash infrastructure/scripts/migrate.sh
```

## Continuous deployment

`docker-build.yml` already builds the images on every PR and push.

1. **`publish-images.yml`** (*Image publishing*)
   - **Trigger:** push to `main`.
   - Log in to the registry and push `bus-booking-<service>:<commit-sha>` for all four services. Optionally also push `latest`.
   - With GHCR, the built-in `GITHUB_TOKEN` is enough, given `permissions: packages: write`.
2. **`deploy.yml`** (*Cloud deployment*)
   - **Triggers:** `workflow_run` when "Publish images" completes successfully on `main`, plus `workflow_dispatch` with an `image_tag` input, so you can roll back by hand.
   - It connects to the VM over SSH and runs `IMAGE_TAG=<sha> bash infrastructure/scripts/deploy.sh`.
   - Use `concurrency` with `cancel-in-progress: false`, so a deployment is never cut off halfway.
3. **Post-deploy check:** `deploy.sh` already finishes with `healthcheck.sh`, so a failed deployment turns `deploy.yml` red.

GitHub repository secrets the CD workflow will need. Set them under **Settings → Secrets and variables → Actions**, and never in files:

| Secret | Used for |
|---|---|
| `VM_HOST`, `VM_USER`, `VM_SSH_KEY` | SSH access to the VM. Create a dedicated deploy key; never use a personal key. |
| `VM_SSH_KNOWN_HOSTS` | The VM's SSH host key, so the workflow refuses to connect to anything else. Get it with `ssh-keyscan <vm-public-ip>` and paste the whole output. |

Optional repository **variable** (not a secret): `VM_APP_DIR`, the repo folder on the VM relative to the SSH user's home. Default: `bus-booking-management`.

**Running `deploy.yml`:**

- **Automatic:** a merge to `main` → "Publish images" → `deploy.yml` deploys that commit.
- **Rollback:** Actions → **Deploy** → **Run workflow**, then enter the previous commit SHA. Its images must already be in the registry.
- On the VM it checks out the same commit, writes the SHA to `IMAGE_TAG` in `.env`, recreates the gateway if `gateway/` changed, and runs `deploy.sh`. The workflow then checks the health endpoints again from outside the VM, through port 80.
| `REGISTRY_USERNAME`, `REGISTRY_TOKEN` | Docker Hub only (an access token, not the password). GHCR uses `GITHUB_TOKEN`. |
