import sharp from "sharp";
import { createHash } from "node:crypto";
import { Problem } from "./problems.js";

async function validateWorksitePhoto(photo: string) {
  try {
    const bytes = Buffer.from(photo, "base64");
    if (bytes.toString("base64") !== photo) throw new Error("Invalid photo encoding");
    const image = sharp(bytes, { limitInputPixels: 1200 * 1200, failOn: "warning" });
    const { format, width, height } = await image.metadata();
    if (format !== "jpeg" || width > 1200 || height > 1200)
      throw new Error("Invalid photo format or size");
    await image.raw().toBuffer();
  } catch {
    throw new Problem(400, "PHOTO", "Retake the worksite photo");
  }
}

export const storedPrefix = "seaweed:";
function evidenceUrl(draftId: string, hash: string, stage: string) {
  const endpoint = process.env.PTW_EVIDENCE_URL;
  if (!endpoint) throw new Problem(503, "EVIDENCE_UNAVAILABLE", "Photo storage is not available. Try again.");
  return `${endpoint.replace(/\/$/, "")}/daily-drafts/${draftId}/${stage}/${hash}.jpg`;
}
export async function storePhoto(draftId: string, photo: string, stage = "requester") {
  await validateWorksitePhoto(photo);
  const bytes = Buffer.from(photo, "base64");
  const hash = createHash("sha256").update(bytes).digest("hex");
  try {
    const response = await fetch(evidenceUrl(draftId, hash, stage), {
      method: "PUT", headers: { "content-type": "image/jpeg" }, body: bytes,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("Photo storage failed");
  } catch {
    throw new Problem(503, "EVIDENCE_UNAVAILABLE", "Photo storage is not available. Try again.");
  }
  return storedPrefix + hash;
}
export async function loadPhoto(draftId: string, photo: string, stage = "requester") {
  if (!photo.startsWith(storedPrefix)) return photo;
  const hash = photo.slice(storedPrefix.length);
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Problem(503, "EVIDENCE_UNAVAILABLE", "Photo could not be loaded.");
  try {
    const response = await fetch(evidenceUrl(draftId, hash, stage), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("Photo storage failed");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error("Photo digest mismatch");
    return bytes.toString("base64");
  } catch {
    throw new Problem(503, "EVIDENCE_UNAVAILABLE", "Photo could not be loaded. Try again.");
  }
}
