import { Type, type Static } from "typebox";

export const vehiclePermitStatus = Type.Union([
  Type.Literal("draft"), Type.Literal("recalled"), Type.Literal("security"), Type.Literal("safety"), Type.Literal("ready"),
  Type.Literal("admitted"), Type.Literal("rejected"), Type.Literal("cancelled"),
  Type.Literal("held"), Type.Literal("revoked"),
]);
export type VehicleStatus = Static<typeof vehiclePermitStatus>;

export function vehiclePermitNumber(number: number) {
  return "VEP-" + String(number).padStart(6, "0");
}

export function vehiclePilotEnabled() {
  return process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true";
}
