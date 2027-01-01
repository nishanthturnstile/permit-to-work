# Permit to Work product plan

## Product

An installable, mobile-first Permit to Work application for small and midsize industrial companies. Give plant teams one record of who authorized a job, where and when it may take place, who accepted it, and whether operations has taken the worksite back. Start at one plant with its Daily Work Permit. A customer runs its own installation on premises and can add plants that can reach the same server.

| User | Outcome |
| --- | --- |
| Maintenance and contractor leads | Raise a request at the worksite, see what is blocking it, and hand work back when it finishes or stops. |
| Plant operations and Safety | Identify the work and applicable controls, direct approvals to qualified people, and see outstanding work at a shift change. |
| Company administrators | Maintain company setup, users, roles, area mappings and contractors. Monitor permits across plants in a read-only register and review high-level incident totals. |
| Customer IT and records custodians | Install, activate, back up, restore and retrieve the company's records locally. |

## Product boundaries

- **One product release.** The first two profiles cover an independent area issuer and an Area Owner review followed by independent Safety approval. Add reusable steps to the common product when customer procedures call for them. Company-level and plant-specific configuration data travels with backups and upgrades.
- **One supported work category to start.** Pilot the Daily Work Permit for work selected by plant operations and EHS. Qualify specialist workflows individually before bringing them into the application. Where paper-authorized work interacts with digital work, include a reference in the plant register.
- **Offline commercial relationship.** Contracts, invoices and payment stay outside the application. Activation and renewal use signed files with start and end dates. Access after expiry is limited to authorized export, renewal and essential recovery. See the [license requirements](requirements.md#module-1-installation-identity-and-licensing).
- **Field verification stays with the plant.** An electronic permit records decisions made by competent people within the site's procedure. The plant decides the applicable rules, required evidence, permitted jobs, and continuity arrangements. [HSE permit-to-work guidance](https://www.hse.gov.uk/pubns/priced/hsg250.pdf)

## Release decisions

```mermaid
flowchart LR
    D[Development demonstration] --> S[One plant in shadow mode]
    S --> P[Live Daily Work Permit pilot]
    P --> E[Second plant and wider rollout]
```

| Stage | Evidence to proceed |
| --- | --- |
| Development demonstration | A synthetic permit runs through issuance and requester closure. Customer IT demonstrates activation, renewal and restore. A designated custodian exports after expiry. |
| Shadow pilot | Operations and EHS confirm the plant's procedure and role coverage. Representative staff complete a shift scenario and an outage drill on actual devices. Keep training records separate while the existing permit process remains authoritative. |
| Live pilot | The plant commissions its approved work scope and names the issuing authority and contingency owner. IT demonstrates the supported install, backup and recovery on customer infrastructure. See [commissioning acceptance](requirements.md#module-6-commissioning-and-expansion). |
| Wider rollout | A second plant with different areas, shifts or routing succeeds on the same release. Qualify specialist work or integrations when a plant needs them. |

During the pilot, record time from submission to decision, causes of returns, issued permits awaiting closure at shift change, approval coverage gaps and success of phone-based completion and recovery. Agree targets with the pilot plant after observing its current process.

Keep the planning documents together in the new repository. Use the [implementation plan](implementation-plan.md) to choose the next slice, [requirements](requirements.md) for its acceptance, [architecture and tech stack](architecture-and-tech-stack.md) for technical decisions, and [design system](design-system.md) for its interface.
