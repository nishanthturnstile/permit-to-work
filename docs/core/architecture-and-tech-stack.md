# Permit to Work architecture and tech stack

Implement the [requirements](requirements.md) in a greenfield pnpm workspace. Use one modular application, one PostgreSQL database and one release per installation. Package the API and background worker from the same source and OCI image. The customer network exposes one trusted HTTPS origin.

```mermaid
flowchart LR
    U[Plant phone or desktop] --> X[HTTPS ingress]
    X --> A[React PWA and Fastify API]
    A --> P[(PostgreSQL)]
    A --> E[(Private evidence volume)]
    P --> W[Bounded worker]
    W --> E
    L[Vendor signing tool] -. signed license via customer administrator .-> A
```

## Stack and repository

| Part | Decision |
| --- | --- |
| `apps/api` | Fastify 5, Node.js 26 LTS, strict TypeScript 7. Code-owned TypeBox schemas and `@fastify/swagger` generate OpenAPI 3.2.1. Worker commands live in the same application package. [Fastify type providers](https://fastify.dev/docs/latest/Reference/Type-Providers/) |
| `apps/web` | React and TypeScript on the project-local Vite+ toolchain, with TanStack Router, TanStack Query, React Hook Form and Zod. Use `vite-plugin-pwa` and Workbox. See [design system](design-system.md) and the [T001 tooling plan](../implementation-plans/t001-implementation-plan.md). |
| `packages/api-client` | Generate types and native Fetch functions from the server's OpenAPI contract with Orval. Check spec and generated-client drift in CI. Transport server decisions as explicit action availability and stable failure codes. |
| Persistence and identity | PostgreSQL 18, `pg` and Drizzle with checked-in SQL migrations. Better Auth database sessions and TOTP for local accounts. Use the library's tested integration and enforce product CSRF and authorization on API and file routes. [Drizzle migrations](https://orm.drizzle.team/docs/drizzle-kit-migrate) · [Better Auth Fastify](https://better-auth.com/docs/integrations/fastify) |
| `deploy/compose` and `tests/e2e` | Local database and on-prem bundles. Use Fastify `inject` for HTTP contracts, real PostgreSQL for scope and lock behavior, and Playwright for built journeys. Pin compatible versions and image digests in T001. [Fastify testing](https://fastify.dev/docs/latest/Guides/Testing/) |

Model company, plant, department, area, location, asset, person and account as separate identities. Keep work postings and authority grants independently effective-dated. Store a stable permit ID and a unique plant-scoped human-readable permit number. Use stable IDs for versioned profile questions and steps. The signed snapshot contains displayed location, controls, statement, role, policy version and authorized instants with plant time zone and shown offsets. Validate ambiguous or nonexistent local times before submission. Keep profile values within product-owned rule types. Fastify compiles route schemas, which remain source code. [Fastify validation and serialization](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/)

## Domain interfaces

| Module | Interface and responsibility |
| --- | --- |
| Installation and identity | Create installation ID, company and named bootstrap administrator atomically through the local operator command. Store one bootstrap completion marker so concurrent or interrupted attempts cannot create another administrator. Manage sessions and derive actor identity and installation scope from trusted context. Give operational grants through Authority. |
| Commissioning and policy | Publish an eligible plant configuration and an immutable profile version. Resolve work rules and stages for the submitted revision. |
| Authority | Evaluate actor, action, scope and decision time. Resolve independence, qualifications, delegations and exceptions from current records. |
| Permit | Apply a command with actor, expected revision and operation ID. Produce an authorized result and the durable event. Track the approved work window separately from the recorded requester closure. |
| Entitlement | Evaluate a named capability against the signed term and trusted time. Apply the verdict to HTTP, files and background execution. |
| Records | Create an authorized point-in-time export and protected download. Track archive access and lifecycle. |

## Write and read contracts

```mermaid
sequenceDiagram
    participant B as PWA
    participant A as Fastify and Permit module
    participant D as PostgreSQL
    B->>A: Command with operation ID and expected revision
    A->>D: Check scope and receipt then lock required records
    A->>D: Recheck live authority, entitlement and permit conditions
    A->>D: Commit revision, signoff, event, receipt and outbox
    A-->>B: Return durable result for this operation
```

Authenticate, scope and check entitlement before returning a receipt. Use a unique receipt key scoped to installation, actor and operation ID. Serialize concurrent claims to that key and store a canonical payload digest. Exact retries return the committed result and changed payloads fail. For a new decision, lock affected records in a consistent order and recheck live grants, entitlement, clock, profile, expected aggregate version and conflicts in the transaction. Advance the aggregate version on accepted decisions and custody changes. Bind signatures to the signed content revision independently of that concurrency version. Apply database constraints for unconditional conflicts. After an uncertain response, offer a scoped receipt lookup and explicit retry. Notifications and export work cannot confer work authority. [PostgreSQL explicit locking](https://www.postgresql.org/docs/18/explicit-locking.html)

Use TanStack Query as the client data cache and coordinate Router loaders with it. Clear private query state on logout, account change and transition into restricted license access. Serve authenticated responses with `Cache-Control: no-store`. The service worker precaches the public outage screen and its assets. An enrolled managed device can keep approved requester drafts and photos in scoped IndexedDB, and the active app can replay only draft saves after verifying the requester. Minimal receipt metadata supports read-only recovery from an uncertain response. Reopening a device draft requires an online verified session for its owner. Keep all other private records and files outside shell fallbacks, persistent caches and replay. Return server time and the next known permit or entitlement cutoff with the read. Refresh capability and permit state on a bounded interval while the work view is open, on resume, reconnect and at relevant cutoffs. At a cutoff, treat displayed authority as unverified until confirmed. Clear operational data when restricted access is confirmed. [Offline workflow](../implementation-plans/offline-continuity.md) · [TanStack external data loading](https://tanstack.com/router/latest/docs/guide/external-data-loading) · [Workbox caching strategies](https://developer.chrome.com/docs/workbox/caching-strategies-overview/)

## Activation, storage and operations

- **License format.** The authenticated setup surface exports company, installation and product IDs in the offline activation request. The vendor signer binds those IDs into an ES256 JWS with license identity, term and sequence. Verify using `jose` and a trusted public key set. Preserve accepted history, allow identical re-import as a no-op and reject older or conflicting sequences. Combine adjacent or overlapping verified intervals for coverage while keeping gaps explicit. Apply the [REQ-002 capability matrix](requirements.md#module-1-installation-identity-and-licensing) to a trusted customer clock. Use the audited operator recovery path when clock health prevents normal MFA. Keep signing keys outside the installation, including images and backups. [RFC 7515](https://www.rfc-editor.org/info/rfc7515/) · [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html) · [jose](https://github.com/panva/jose)
- **Files and jobs.** Stream bounded uploads into a private volume, validate before making them eligible for signoff, and record immutable reference, digest, revision and access scope. Use PostgreSQL-backed durable jobs with bounded worker concurrency for PDF, photos and archive generation. Attach work to committed commands via the outbox. Check named capability, actor and scope when requesting, executing, publishing and downloading an output. Give custodians a separate archive capability that works after expiry, including archive copies of otherwise locked operational files. [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- **Release and recovery.** Ship pinned images, Compose configuration, verification material, SBOM and runbooks in an offline bundle. Keep PostgreSQL, the worker and file storage off the public ingress. Apply migrations once with a dedicated role before readiness. Back up the database, evidence, installation identity, license history, secrets and configuration at a coordinated recovery point. Enforce recorded commissioning scope, isolated training data and the persisted recovery restriction in the command path. After restore, invalidate prior sessions, hold outstanding jobs, and require the designated reconciliation decision before releasing normal operations. Measure CPU, RAM, latency and recovery on a representative 2-vCPU, 4-GB SSD pilot VM before finalizing production sizing. [Docker Compose production](https://docs.docker.com/compose/how-tos/production/) · [PostgreSQL recovery](https://www.postgresql.org/docs/18/continuous-archiving.html)
