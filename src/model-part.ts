import type { Attachment } from "./media";
import { readAttachment } from "./native";
export type ModelPart = {
  label: string;
  path: string;
  digest: string;
  instance?: number;
};
export function readPart(value: unknown): ModelPart | undefined {
  if (!value || typeof value !== "object") return;
  const { label, path, digest, instance } = value as ModelPart;
  if (
    typeof label !== "string" ||
    !label.trim() ||
    label.length > 160 ||
    /[\x00-\x1f]/.test(label) ||
    typeof path !== "string" ||
    !/^scene(?:\/(?:0|[1-9]\d{0,7})){1,128}$/.test(path) ||
    typeof digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    (instance !== undefined &&
      (!Number.isSafeInteger(instance) || instance < 0 || instance > 100000000))
  )
    return;
  return {
    label,
    path,
    digest,
    ...(instance !== undefined ? { instance } : {}),
  };
}
export const objectPath = (part: ModelPart) =>
  part.path + (part.instance !== undefined ? "/instance/" + part.instance : "");
export async function modelDigest(data: ArrayBuffer) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function verifyModel(item: Attachment, part: ModelPart) {
  const data = await readAttachment(item);
  if (
    data.size > 100 * 1024 * 1024 ||
    part.digest !== (await modelDigest(await data.arrayBuffer()))
  )
    throw Error(
      "The model changed. Select the object again on the current version.",
    );
  return item.file ?? new File([data], item.name, { type: data.type });
}
