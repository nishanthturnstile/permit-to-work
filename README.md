# Permit to Work

T001 covers local installation and first administrator access, including a named account, offline license activation, and company settings. It does not authorize live plant work.

See the [core implementation plan](docs/core/implementation-plan.md) and [T001 implementation plan](docs/implementation-plans/t001-implementation-plan.md).

## Recreate the local onboarding sample

Use the [Flowlink Systems sample data](docs/test-data/flowlink-setup.md) to recreate the company, plants, roles, users, areas, assignments and contractor directory after a local reset.

## Review the design system

Run `pnpm --filter @ptw/web dev --host 127.0.0.1` and open [the design system](http://127.0.0.1:5173/design-system). If Vite chooses another port, use its origin with the same path. The gallery runs only in development, uses synthetic data and needs no API, database or sign-in.

- **Action Inbox** opens the [production queue components with fictional records](http://127.0.0.1:5173/design-system#action-inbox). See the [Action Inbox design specification](docs/core/action-inbox.md).
- **Training permit** opens the [Foundry permit example](http://127.0.0.1:5173/design-system#studio) with review, stop and outage scenarios. See the [design system](docs/core/design-system.md) and [Foundry design decision](docs/core/design-directions.md).
- Press `/` on desktop to search, or open the navigation panel on mobile. The [component index](http://127.0.0.1:5173/design-system#components) lists local exports and copyable imports.
- Use **Customize** to compare accent colors, corner radii and target sizes. Copy the CSS to keep a proposal. Reset or reload to restore Foundry defaults.
- Try the [button playground](http://127.0.0.1:5173/design-system#buttons), [form states](http://127.0.0.1:5173/design-system#fields) and [training register](http://127.0.0.1:5173/design-system#register). The examples have no operational effect.

Run `pnpm run test:design-system` with Playwright Chromium installed. This suite starts or reuses the local development server on port 5173. The separate installation acceptance suite uses the production build.

## Build and verify

Use Node **26.15.1** and pnpm **12.31.0**. TypeScript and Vite+ are installed from the workspace lockfile. Keep Node as the runtime for schema generation and migrations; Bun generated different SQL defaults in the compatibility probe.

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies
pnpm run check
pnpm run build
pnpm exec playwright install chromium
node scripts/acceptance.mjs
```

The acceptance command uses Docker Compose and OpenSSL. It creates a disposable HTTPS installation with a dedicated Compose project, ephemeral port, persistent volume for the restart test and a synthetic signer outside the app image. Its clock fixture keeps the test signal fresh inside Docker and lets the acceptance test explicitly exercise clock distrust. The suite exercises managed offline drafts against the local API and removes the disposable containers and volumes afterward. Ignored fixture directories and Playwright logs remain local. It never runs against an existing installation.

After changing an API route schema, run `pnpm run api:generate` and review the OpenAPI document and generated Fetch client together. Review Drizzle changes before running `pnpm --filter @ptw/api exec drizzle-kit generate --name <change>`. Node-based code generation uses the published Better Auth CLI; no Bun-generated migration should be mixed into this release.

## Start the built stack

1. Prepare an absolute private configuration directory with four separate random secret files: `db-owner`, `db-migrator`, `db-runtime`, and `auth-secret` (at least 32 characters). Grant read access to the appropriate container user only. Put the installation's trusted **public** verification JWK set in `verification-keys.json`. Never store a vendor signing key in the installation. Put the server certificate chain and TLS key in `tls/server.crt` and `tls/server.key`. Install the issuing CA in the clients' trust stores.
2. On the Linux reference host, configure Chrony against the site's time source. Run `node scripts/clock-status.mjs "$PTW_LOCAL_DIR/clock/status.json"` every 30 seconds (for example, from a systemd timer). The status is read-only inside the API container and becomes untrusted after two minutes. The supplied check requires normal synchronization, absolute clock offset and root dispersion of at most one second, and a reference sample no older than two hours. Missing or untrusted status prevents activation and access to company settings.
3. Set the origin, hostname, and binding to match the certificate and installation network:

   ```sh
   export COMPOSE_FILE=deploy/compose/compose.yaml
   export PTW_LOCAL_DIR=/absolute/path/to/private/config
   export PTW_HOST=permits.example.internal
   export PTW_ORIGIN=https://permits.example.internal:8443
   # Defaults are loopback only; set PTW_BIND to the host's plant-facing IP for plant access.
   export PTW_BIND=127.0.0.1
   export PTW_PORT=8443
   docker compose config --quiet
   docker compose build api
   docker compose up -d --wait
   docker compose --profile ops run --rm operator bootstrap
   ```

4. Open the configured HTTPS origin. Sign in as the named administrator and enroll a TOTP authenticator if MFA is required. Download the activation request, transfer it to the license provider through the agreed offline process, and import the returned signed file. The active license opens Company onboarding. Save company details there and sign back in to resume setup.

The bootstrap command prompts for secrets without echoing them. For local automation, use the equivalent JSON fields on protected standard input (`company`, `name`, `email`, `password`, `operator`), not command arguments. Restart with `docker compose down` followed by `docker compose up -d --wait`; do not use `down --volumes` for an installation you intend to keep.

Bootstrap grants the named administrator provider setup access on a fresh installation. For an upgraded T001 installation, the authorized local operator can explicitly assign setup access to the named installation administrator who will perform provider onboarding. Existing administrators keep their company settings access.

```sh
docker compose --profile ops run --rm operator assign-provider-setup
```

For local automation, supply `email`, `operator`, and `reason` on protected standard input. The assignment is audited.

For a disposable local demo only, `node scripts/synthetic-installation.mjs "$PWD/.local/demo"` will prepare local certificates, secrets, a temporary clock signal and an isolated fixture signing key. Create the parent `.local` directory first and use the matching `localhost` origin. Use the automated acceptance journey for a complete synthetic activation; synthetic material is not valid plant configuration.

## Configure MFA for an installation

Client deployments default to email and password for all accounts, including administrators. Set `PTW_MFA_REQUIRED=true` in the deployment environment to require MFA. Apply changes by recreating the API container with `docker compose up -d --no-deps --force-recreate --wait api`.

The first startup after upgrading to this release and later policy changes sign everyone out and cancel pending authenticator challenges. When MFA is enabled, users who already enrolled use their existing authenticator. Other users enroll after signing in. Set `PTW_MFA_REQUIRED=false` to switch back to password-only sign-in.

## Recover the named administrator

Stop the API and ingress before resetting the named administrator. Recovery clears enrollment, pending MFA challenges and old sessions; it does not replace the installation ID or the installed license.

```sh
docker compose stop ingress api
docker compose --profile ops run --rm operator recover-admin
docker compose up -d --wait
```

Use the new password and enroll a fresh authenticator if MFA is required. Record the reason and a reference that can be correlated with the authorized operator's host access logs. Recovery automation uses protected standard input with `email`, `password`, `operator`, and `reason`.

## Offline operation

### Managed-device offline drafts

Offline draft storage is opt-in. Supply a random enrollment key of at least 32 characters in `offline-device-key` inside the private installation configuration directory. Make it readable by the API container as a Compose secret. Include `deploy/compose/offline-drafts.yaml` alongside the base Compose file, and have plant IT enroll each approved browser or installed PWA under **My Requests**. Use separate browser profiles for separate users on shared hardware. Rotating the enrollment key requires devices to enroll again.

On an enrolled device, the requester can keep editing a Daily Work or Vehicle Entry draft during a short interruption. The warm editing window is up to 30 minutes after the last verified session check and ends earlier at its known expiry. Unsynced drafts are retained for up to 24 hours and cleaned on subsequent app use. Reopening after an app close and syncing after reconnect both require fresh verification of the same requester and device. A temporary plant clock or license restriction hides drafts and pauses sync until access is verified again. Eligible drafts sync with their original operation ID. If another editor changes the plant draft, compare both versions in **My Requests** and choose which to keep. Requester worksite photos stay with Daily Work drafts. Driver details, document details and decision evidence require an online action to save. Browser storage can be removed by the device or browser.

The core permit application needs a route to the plant HTTPS server. Site IT should rehearse both a public-internet outage with the plant LAN available and an isolated phone with no route to the plant. See the [offline workflow and verification plan](docs/implementation-plans/offline-continuity.md).

### Paper contingency and restoration

Run the continuity operator commands with the installation's usual Compose configuration and the existing operator profile. The commands prompt for the operator, the authorizing plant lead, and the fallback or reconciliation reference. They also accept JSON via protected standard input for approved automation.

1. The site lead records the switch in the plant fallback register. Run `docker compose run --rm operator pause-digital-permits` when the database is reachable. Authorized users can still read their permitted queues and records while digital actions are paused. If the entire stack is down, keep operational clients fenced when restoring it and set the pause before exposing the API.
2. Before starting a restored API, run `docker compose run --rm operator fence-restored-permits`. This invalidates restored sessions, places restored issued Daily Work and ready or admitted vehicles on hold, and invalidates the previous offline draft scope.
3. Use `docker compose run --rm operator record-paper-permit-event` during the pause to record a verified source reference, original paper authority and original event time. Keep the original paper record with the approved site records. Reconcile outstanding work and arrivals through the designated plant process.
4. Once the authorized lead and reconciler have accounted for outstanding work, run `docker compose run --rm operator reopen-digital-permits` with their references. Reopening leaves individual restored permits held pending disposition under their permit workflows.

## Permit notifications

The employee bell counts outstanding Daily Work Permit actions and, when Vehicle Entry is enabled, Security verification, Safety review, gate admission and intervention tasks. Opening an update marks it seen for that employee. Decisions stay in the existing permit screens. The base installation works without outbound internet and leaves phone delivery off. See the [notification plan](docs/implementation-plans/permit-notifications.md) for recipients and pilot checks.

### Vehicle Entry

On an installation with Daily Work Permit approvals enabled, set `PTW_VEHICLE_ENTRIES_ENABLED=true` to include Vehicle Entry in the bell. The optional push worker uses the same setting. Run `PTW_VEHICLE_ENTRIES_ENABLED=true node scripts/acceptance.mjs` for the vehicle handoff tests.

Shared vehicle phone alerts are off until plant operations confirms duty coverage. Set `PTW_VEHICLE_DUTY_IDS` to the comma-separated employee UUIDs (`company_users.id`) of the current on-duty responders and recreate the worker with `docker compose up -d --no-deps --force-recreate push-worker` using the overlay below. Update that list at shift changes. Clear it and recreate the worker to suspend shared alerts. Each recipient still needs a valid session, an enabled phone and the relevant plant or area permissions. The list applies only to shared gate and vehicle intervention pushes. Named verification, named Safety review and requester notifications follow the permit workflow. In-app work remains available to all qualified employees.

### Optional phone delivery

Use the [push overlay](deploy/compose/push.yaml) with the built image after configuring the plant origin, clock, license, MFA and Daily Work Permit profile. Plant IT must allow outbound HTTPS from the worker to the supported push providers. The overlay adds outbound networking to the worker only. Apply destination restrictions at the site firewall. Phones also need access to their browser's push service and a route to the plant HTTPS origin to open a record.

Generate a unique VAPID pair once per installation. The following command uses the installed application dependency, writes the private key without overwriting an existing file and prints only the public key. Run it with an absolute `PTW_LOCAL_DIR` and make the secret readable by the container's node user. Keep a protected backup of the pair.

```sh
pnpm --filter @ptw/api exec node --input-type=module -e '
  import { generateVAPIDKeys } from "web-push";
  import { writeFileSync } from "node:fs";
  import { join } from "node:path";
  const keys = generateVAPIDKeys();
  writeFileSync(join(process.env.PTW_LOCAL_DIR, "push-private"), keys.privateKey, { flag: "wx", mode: 0o600 });
  console.log(keys.publicKey);'
```

Persist the public key and real operator contact with the other installation settings. On Linux use the following Compose configuration for subsequent starts and upgrades.

```sh
export PTW_PUSH_PUBLIC_KEY='<installation public key>'
export PTW_PUSH_SUBJECT='mailto:plant-it@example.com'
export COMPOSE_FILE=deploy/compose/compose.yaml:deploy/compose/push.yaml
docker compose config --quiet
docker compose up -d --wait
docker compose logs --tail 30 push-worker
```

Install the PWA on the phone. On iPhone or iPad, open it from the Home Screen on iOS or iPadOS 16.4 or later. Sign in, open **Account → Phone alerts**, choose **Enable alerts on this phone**, then **Send test alert**. Device registrations are bound to the signed-in session. Enable again after signing back in. Recreate the worker along with the API when changing MFA policy. Stop the worker during recovery or restore, and invalidate restored sessions before restarting it.

Check pending delivery age and failures in PostgreSQL without exposing subscription endpoints or permit data.

```sql
SELECT coalesce(outcome, 'pending') AS state, count(*), min(next_attempt) AS earliest
FROM push_deliveries GROUP BY outcome;
```

A provider acceptance does not confirm that a person saw an alert. Outstanding actions remain available through the app. Use the plant's stop-work procedure for urgent situations.
