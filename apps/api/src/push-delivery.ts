import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Database, Reader } from "./db/database.js";
import { companies, installations, licenses, companyUsers, pushDevices as devices,
  pushDeliveries as deliveries, dailyNotifications as notices, dailyPermitRevisions as revisions,
  vehiclePermits, authenticationPolicy } from "./db/schema.js";
import { hasAdminRole, verifyAccessSession } from "./identity.js";
import { mfaRequired } from "./config.js";
import type { Clock } from "./license.js";
import { resolveNotice, type NoticeKind } from "./daily-notifications.js";
import { scheduleVehicleGateNotices, vehicleDutyIds } from "./vehicle-notifications.js";
import { vehicleGateCutoff } from "./vehicle-entry.js";
import { vehiclePilotEnabled } from "./vehicle-permit-status.js";
import { allowedEndpoint } from "./phone-alerts.js";

const titles: Record<NoticeKind, string> = {
  vehicle_verify: "Verify arriving vehicle", vehicle_safety: "Vehicle Entry review needed",
  vehicle_gate: "Check gate admission", vehicle_ready: "Vehicle Entry approved",
  vehicle_admitted: "Vehicle admission recorded", vehicle_held: "Vehicle Entry on hold",
  vehicle_rejected: "Vehicle Entry request rejected", vehicle_cancelled: "Vehicle Entry cancelled",
  vehicle_revoked: "Vehicle Entry authorization revoked", vehicle_disposition: "Gate disposition needed",
  vehicle_resolved: "Gate disposition recorded", vehicle_linked_hold: "Linked work on hold",
  area_owner: "Area Owner review needed", safety: "Safety review needed", returned: "Permit returned for changes",
  approved: "Permit issued", rejected: "Permit request rejected", closure: "Check permit closure",
  held: "Permit on hold", revoked: "Permit authorization revoked", cancelled: "Permit cancelled", closed: "Permit closed",
};
type Device = typeof devices.$inferSelect;
export type PushMessage = { title: string; notice?: string; tag: string; urgent: boolean; ttl: number };
export type Sender = (device: Device, message: PushMessage) => Promise<number>;
const lifetime = 30 * 60 * 1000;
const testLifetime = 120000;

async function deviceMember(db: Reader, device: Device, companyId: string) {
  const [member] = await db.select().from(companyUsers).where(and(eq(companyUsers.id, device.employeeId),
    eq(companyUsers.companyId, companyId), isNull(companyUsers.disabledAt)));
  if (member?.authUserId && !await hasAdminRole(db, member.authUserId, companyId) &&
    await verifyAccessSession(db, { sessionId: device.sessionId, id: member.authUserId })) return member;
}

async function installation(db: Reader, clock: Clock) {
  const { now, trusted } = await clock();
  if (!trusted) return;
  const [row] = await db.select({ company: companies, term: licenses, mfa: authenticationPolicy.mfaRequired, pause: installations.permitPause })
    .from(installations).innerJoin(companies, eq(companies.id, installations.companyId))
    .innerJoin(licenses, eq(licenses.installationId, installations.id))
    .innerJoin(authenticationPolicy, eq(authenticationPolicy.singleton, installations.singleton))
    .orderBy(desc(licenses.sequence)).limit(1);
  if (!row || row.pause || row.mfa !== mfaRequired() || row.term.startsAt > now || row.term.endsAt <= now) return;
  return { company: row.company, licenseStarts: row.term.startsAt, licenseEnds: row.term.endsAt, now };
}

// Bind alerts to devices enabled at the event time. Closure checks remain eligible
// while the same permit and approved finish still require closure.
export async function enqueueDue(db: Database, clock: Clock) {
  const active = await installation(db, clock);
  if (!active) return;
  await scheduleVehicleGateNotices(db, active);
  const now = active.now.toISOString();
  await db.execute(sql`
    insert into push_deliveries(device_id, notice_id, next_attempt)
    select d.id, n.id, n.due_at
    from daily_notifications n
    join push_devices d on d.employee_id = n.employee_id
    left join vehicle_permits v on v.id = n.vehicle_id
    left join daily_permit_revisions r on r.permit_id = n.permit_id and r.revision = n.revision
    where n.push and n.due_at <= ${now}::timestamptz and d.enabled_at <= n.due_at and n.seen_at is null
      and (case when n.vehicle_id is not null then ${vehiclePilotEnabled()}
          and (v.version = n.revision or n.kind = 'vehicle_linked_hold'
            or n.kind = 'vehicle_revoked' and v.status = 'revoked'
            or n.kind = 'vehicle_cancelled' and v.status = 'cancelled')
          and (v.requester_id = n.employee_id or n.kind in ('vehicle_verify','vehicle_safety','vehicle_linked_hold')
            or n.employee_id::text = any(string_to_array(${vehicleDutyIds().join(",")}, ',')))
          and (n.kind = 'vehicle_gate' or n.due_at > ${now}::timestamptz - interval '30 minutes')
        when n.kind = 'closure' then r.status = 'approved' and r.finishes_at = n.due_at
        else r.status = n.kind and n.due_at > ${now}::timestamptz - interval '30 minutes' end)
      and not exists (select 1 from daily_permit_revisions newer where newer.permit_id = r.permit_id and newer.revision > r.revision)
      and not exists (select 1 from push_deliveries j where j.device_id = d.id and j.notice_id = n.id)
    order by case when n.kind in ('held','revoked','cancelled','vehicle_held','vehicle_revoked','vehicle_cancelled','vehicle_disposition','vehicle_linked_hold') then 0 else 1 end, n.due_at
    limit 500 on conflict do nothing`);
  await db.execute(sql`delete from push_devices d using "session" s
    where s.id = d.session_id and s.expires_at <= ${now}::timestamptz`);
}

const reviewKinds = ["area_owner", "safety", "vehicle_verify", "vehicle_safety"] as const;
const groupFor = (kind?: NoticeKind) => reviewKinds.some(k => k === kind) ? "reviews" :
  kind === "closure" ? "closures" : undefined;

export async function deliverNext(db: Database, clock: Clock, send: Sender) {
  const batch = await db.transaction(async tx => {
    // Recovery and authentication policy changes take the exclusive side of this lease.
    const { rows: [lock] } = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock_shared(728641, 3) as acquired`,
    );
    if (!lock?.acquired) return;
    const active = await installation(tx, clock);
    if (!active) return;
    const { now } = active;
    const pending = and(isNull(deliveries.outcome), lte(deliveries.nextAttempt, now));
    const [first] = await tx.select({ device: devices, id: deliveries.id, kind: notices.kind })
      .from(deliveries).innerJoin(devices, eq(devices.id, deliveries.deviceId))
      .leftJoin(notices, eq(notices.id, deliveries.noticeId))
      .where(pending).orderBy(sql`case when ${notices.kind} in ('held','revoked','cancelled','vehicle_held','vehicle_revoked','vehicle_cancelled','vehicle_disposition','vehicle_linked_hold') then 0 else 1 end`,
        deliveries.nextAttempt, deliveries.id).limit(1).for("update", { of: devices, skipLocked: true });
    if (!first) return;
    const { device } = first;
    const member = await deviceMember(tx, device, active.company.id);
    if (!member || !allowedEndpoint(device.endpoint)) {
      await tx.delete(devices).where(eq(devices.id, device.id));
      return { claimed: true } as const;
    }
    const group = groupFor(first.kind ?? undefined);
    const kinds: NoticeKind[] = group === "reviews" ? [...reviewKinds] : ["closure"];
    const rows = await tx.select({ id: deliveries.id, notice: notices, attempts: deliveries.attempts, readyAt: deliveries.readyAt,
      version: vehiclePermits.version, snapshot: vehiclePermits.snapshot, vehicleStatus: vehiclePermits.status,
      status: revisions.status, finish: revisions.finishesAt }).from(deliveries)
      .leftJoin(notices, eq(notices.id, deliveries.noticeId))
      .leftJoin(vehiclePermits, eq(vehiclePermits.id, notices.vehicleId))
      .leftJoin(revisions, and(eq(notices.permitId, revisions.permitId), eq(notices.revision, revisions.revision)))
      .where(and(pending, eq(deliveries.deviceId, device.id), group ? inArray(notices.kind, kinds) : eq(deliveries.id, first.id)))
      .orderBy(deliveries.nextAttempt, deliveries.id).limit(30).for("update", { of: deliveries, skipLocked: true });

    const valid: typeof rows = [];
    let expiry = active.licenseEnds.getTime();
    for (const row of rows) {
      const notice = row.notice;
      const closure = notice?.kind === "closure";
      const gate = notice?.kind === "vehicle_gate";
      const review = notice?.kind === "vehicle_verify" || notice?.kind === "vehicle_safety";
      const vehicleCutoff = row.snapshot && gate ? vehicleGateCutoff(row.snapshot) :
        row.snapshot && review ? Date.parse(row.snapshot.window.finish) : Infinity;
      const continuedRestriction = notice?.kind === "vehicle_linked_hold" ||
        (notice?.kind === "vehicle_revoked" && row.vehicleStatus === "revoked") ||
        (notice?.kind === "vehicle_cancelled" && row.vehicleStatus === "cancelled");
      const expires = notice ? (closure || gate ? row.readyAt ?? now : notice.dueAt).getTime() + lifetime :
        (row.readyAt?.getTime() ?? 0) + testLifetime;
      if (expires <= now.getTime() || notice?.seenAt ||
          (notice?.vehicleId ? (!continuedRestriction && row.version !== notice.revision) || !vehiclePilotEnabled() :
            notice && row.status !== (closure ? "approved" : notice.kind)) ||
          ((gate || review) && (!row.snapshot || vehicleCutoff <= now.getTime())) ||
          (closure && row.finish?.getTime() !== notice.dueAt.getTime())) {
        await tx.update(deliveries).set({ outcome: "expired", nextAttempt: now }).where(eq(deliveries.id, row.id));
        continue;
      }
      if (notice) {
        const target = await resolveNotice(tx, { ...active, member, sessionId: device.sessionId }, notice.id);
        if (target?.notice.seenAt || (target && !target.current && !target.actionable)) {
          await tx.update(deliveries).set({ outcome: "superseded", nextAttempt: now }).where(eq(deliveries.id, row.id));
          continue;
        }
        if (!target?.actionable) {
          await tx.update(deliveries).set({ nextAttempt: new Date(now.getTime() + 60000) }).where(eq(deliveries.id, row.id));
          continue;
        }
      }
      expiry = Math.min(expiry, vehicleCutoff, expires);
      valid.push(row);
    }
    if (!valid.length) return { claimed: true } as const;

    // Send the first review promptly. Collect later arrivals for the same device and queue.
    if (group) {
      const [previous] = await tx.select({ sent: deliveries.nextAttempt }).from(deliveries)
        .innerJoin(notices, eq(notices.id, deliveries.noticeId))
        .where(and(eq(deliveries.deviceId, device.id), eq(deliveries.outcome, "accepted"), inArray(notices.kind, kinds)))
        .orderBy(desc(deliveries.nextAttempt)).limit(1);
      const regroupAt = previous && previous.sent.getTime() + 60000;
      if (regroupAt && regroupAt > now.getTime()) {
        await tx.update(deliveries).set({ nextAttempt: new Date(regroupAt), readyAt: sql`coalesce(${deliveries.readyAt}, ${now.toISOString()}::timestamptz)` })
          .where(inArray(deliveries.id, valid.map(r => r.id)));
        return { claimed: true } as const;
      }
    }

    const lease = new Date(now.getTime() + 120000);
    await tx.update(deliveries).set({ nextAttempt: lease, attempts: sql`${deliveries.attempts} + 1`,
      readyAt: sql`coalesce(${deliveries.readyAt}, ${now.toISOString()}::timestamptz)` })
      .where(inArray(deliveries.id, valid.map(r => r.id)));
    return { claimed: true, device, valid, group, expiry, lease } as const;
  });
  if (!batch?.device) return !!batch;

  const { device, valid, group, expiry, lease } = batch;
  const sent: typeof valid = [];
  const client = await db.$client.connect();
  let locked = false;
  let discardClient = false;
  let status: number;
  try {
    // Keep recovery paused through the send without holding an open SQL transaction.
    const result = await client.query<{ acquired: boolean }>("select pg_try_advisory_lock_shared(728641, 3) as acquired");
    locked = !!result.rows[0]?.acquired;
    if (!locked) return true;
    const fresh = await installation(db, clock);
    if (!fresh || fresh.now.getTime() >= expiry) return true;
    const [stillBound] = await db.select({ id: devices.id }).from(devices).where(eq(devices.id, device.id));
    if (!stillBound) return true;
    const member = await deviceMember(db, device, fresh.company.id);
    if (!member) {
      await db.delete(devices).where(eq(devices.id, device.id));
      return true;
    }
    for (const row of valid) {
      if (row.notice) {
        const target = await resolveNotice(db, { ...fresh, member, sessionId: device.sessionId }, row.notice.id);
        if (!target?.actionable || target.notice.seenAt) {
          const obsolete = target?.notice.seenAt || (target && !target.current);
          await db.update(deliveries).set({
            outcome: obsolete ? "superseded" : null,
            nextAttempt: obsolete ? fresh.now : new Date(fresh.now.getTime() + 60000),
          }).where(and(eq(deliveries.id, row.id), eq(deliveries.nextAttempt, lease), isNull(deliveries.outcome)));
          continue;
        }
      }
      sent.push(row);
    }
    const first = sent[0];
    if (!first) return true;
    const kind = first.notice?.kind;
    const urgent = ["held","revoked","cancelled","vehicle_held","vehicle_revoked","vehicle_cancelled","vehicle_disposition","vehicle_linked_hold"].includes(kind ?? "");
    status = await send(device, {
      title: sent.length > 1 ? (group === "reviews" ? "Permits need review" : "Check outstanding permit closures") :
        kind ? titles[kind] : "Phone alerts are working",
      notice: sent.length === 1 ? first.notice?.id : undefined,
      tag: group ?? first.id, urgent, ttl: Math.max(1, Math.floor((expiry - fresh.now.getTime()) / 1000)),
    }).catch(() => 0);
  } finally {
    if (locked) {
      try {
        await client.query("select pg_advisory_unlock_shared(728641, 3)");
      } catch {
        discardClient = true;
      }
    }
    client.release(discardClient);
  }
  const completed = (await clock()).now;
  const finish = async (ids: string[], outcome: string | null, delay = 0) => {
    await db.update(deliveries).set({ outcome, nextAttempt: new Date(completed.getTime() + delay) })
      .where(and(inArray(deliveries.id, ids), eq(deliveries.nextAttempt, lease), isNull(deliveries.outcome)));
  };
  const ids = sent.map(r => r.id);
  if (status === 404 || status === 410) await db.delete(devices).where(eq(devices.id, device.id));
  else if (status >= 200 && status < 300) await finish(ids, "accepted");
  else {
    const transient = status === 0 || status === 429 || status === 408 || status >= 500;
    for (const item of sent) {
      if (transient && item.attempts < 6) await finish([item.id], null, 10000 * 2 ** item.attempts);
      else await finish([item.id], "failed");
    }
    console.warn("Push delivery", { status, count: ids.length });
  }
  return true;
}
