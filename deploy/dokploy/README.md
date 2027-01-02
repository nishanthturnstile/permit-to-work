# Internal Permit to Work deployment

This deployment uses one Dokploy Docker Compose service. Its generated project name starts with `ptw-internal` and is recorded in `/var/lib/ptw-internal/dokploy.json`. PRs to `main` run the installation acceptance suite. The release workflow verifies the merged commit, publishes its tested AMD64 image to GHCR, and records a successful workflow run. The host timer finds that run, resolves its image digest, and updates the same Dokploy service. It applies migration checks before replacing an existing installation.

## Prepare the host once

1. Generate the internal test signer on an operator workstation with `node deploy/dokploy/test-license.mjs init <private-directory>`. Keep `signer.pem` there. Generate the VAPID pair using the [application instructions](../../README.md#optional-phone-delivery) and provide the public value in `push-public`. Provide `verification-keys.json`, `push-public` and `push-private` in a private host input directory. Use the application operator's `mailto:` address for the worker contact.
2. Copy `deploy/dokploy` and `deploy/compose/init-db.sh` to a private host directory, preserving their relative paths. Run `sudo bash deploy/dokploy/install-host.sh <private-input-directory> mailto:<operator-email>`. The installer prepares `/var/lib/ptw-internal`, the two external data volumes, the clock publisher and the inactive release timer. Mount file secrets only in the containers that consume them. The host keeps these files behind a root-only directory.
3. Configure `sudo tailscale serve --bg --https=8443 http://127.0.0.1:18080` for the internal HTTPS origin on an authorized tailnet endpoint. The loopback ingress preserves the application's security headers. Verify HTTPS access from an allowed tailnet device. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)
4. Install the Dokploy API key at `/var/lib/ptw-internal/dokploy-api-key`, owned by root with mode `0600`. Run `sudo python3 /opt/ptw-internal/release.py --configure` to create the dedicated project and Compose service. Configure the host Docker credential store for read access if the GHCR package is private. Enable `ptw-internal-release.timer` to start watching for successful merged releases. Inspect `journalctl -u ptw-internal-release.service` and the corresponding Dokploy deployment record. [Dokploy API](https://docs.dokploy.com/docs/api/compose)

## First installation

After readiness on the first merged build, use the active release manifest under `/var/lib/ptw-internal/releases/<commit>`, where `<commit>` is recorded in `active.json`. Run the bootstrap command on the host as an authorized operator. It prompts for the company and named Super Admin and supports protected standard input for the initial password.

```sh
sudo docker compose -p <projectName> --env-file /var/lib/ptw-internal/releases/<commit>/.env \
  -f /var/lib/ptw-internal/releases/<commit>/compose.yaml --profile ops run --rm operator bootstrap
```

Sign in with email and password, export the activation request, and sign it on the workstation with `node deploy/dokploy/test-license.mjs issue <private-directory> <activation-request> <output-license>`. Import the signed license and complete the fresh company onboarding. Use the application handoff to grant the company administrator access. The internal stack keeps the Super Admin's setup access when the company administrator accepts. Use a separate test account for each scoped permit role. MFA is configured as `false` for this stack.

Enroll the test browsers for offline drafts and enable phone alerts on signed-in test PWAs. In `/var/lib/ptw-internal/compose.env`, set `PTW_VEHICLE_DUTY_IDS` to the application employee IDs for the designated test responders. To apply only that setting immediately, use the active release's Compose command with both `--env-file` arguments in order (the active release `.env`, then the installation `compose.env`) and run `up -d --no-deps push-worker`. [Onboarding and operational instructions](../../README.md#start-the-built-stack) · [Device and phone alert setup](../../README.md#permit-notifications)

## Upgrade and recovery

The host takes a coordinated logical PostgreSQL dump and a stopped SeaweedFS archive before applying new migrations. The recovery point is stored under `/var/lib/ptw-internal/backups`. Copy recovery points, installation configuration and protected secrets to encrypted off-host storage and verify a restore. When a release fails after it starts, review the Dokploy record, migration history and service health. Run the release command with `--retry` after addressing the cause. A rollback across schema changes requires the corresponding recovery point and restore fencing. [Application recovery commands](../../README.md#paper-contingency-and-restoration)
