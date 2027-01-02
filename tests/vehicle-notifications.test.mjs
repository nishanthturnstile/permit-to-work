import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { admissionState } from "../apps/api/dist/vehicle-entry.js";
import { vehicleDutyIds, vehicleGateCutoff } from "../apps/api/dist/vehicle-notifications.js";

test("gate alerts use the earliest linked finish and require every current approval", () => {
  const early = { id: randomUUID(), revision: 1, start: "2030-01-01T08:00:00Z", finish: "2030-01-01T10:00:00Z" };
  const late = { id: randomUUID(), revision: 1, start: "2030-01-01T09:00:00Z", finish: "2030-01-01T11:00:00Z" };
  const snapshot = { window: { start: early.start, finish: late.finish }, works: [early, late] };
  const vehicle = { id: randomUUID(), snapshot };
  const linked = [early, late].map(work => ({
    work: { ...work, status: "approved" }, flag: true, vehicleId: vehicle.id,
  }));
  const access = time => ({ now: new Date(time), licenseEnds: new Date("2030-01-01T12:00:00Z") });

  assert.equal(vehicleGateCutoff(snapshot), Date.parse(early.finish));
  assert.equal(admissionState(vehicle, access("2030-01-01T07:55:00Z"), linked), "future");
  assert.equal(admissionState(vehicle, access("2030-01-01T08:00:00Z"), linked), "available");
  assert.equal(admissionState(vehicle, access(early.finish), linked), "blocked");
  linked[1].work.status = "held";
  assert.equal(admissionState(vehicle, access(early.start), linked), "blocked");
  linked[1].work.status = "approved";
  linked[1].work.revision += 1;
  assert.equal(admissionState(vehicle, access(early.start), linked), "blocked");
});

test("the gate duty list ignores invalid entries and duplicate UUIDs", t => {
  const original = process.env.PTW_VEHICLE_DUTY_IDS;
  t.after(() => {
    if (original === undefined) delete process.env.PTW_VEHICLE_DUTY_IDS;
    else process.env.PTW_VEHICLE_DUTY_IDS = original;
  });
  delete process.env.PTW_VEHICLE_DUTY_IDS;
  assert.deepEqual(vehicleDutyIds(), []);

  const employeeId = randomUUID();
  process.env.PTW_VEHICLE_DUTY_IDS = [employeeId.toUpperCase(), "invalid", "", employeeId].join(", ");
  assert.deepEqual(vehicleDutyIds(), [employeeId]);
});
