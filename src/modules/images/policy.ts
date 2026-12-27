/** Pictures a hospital uploads. Pure. */
import type { ImageKind } from "@/generated/prisma/client";

/** Largest file, in bytes. The whole request must stay under `bodySizeLimit` in next.config.ts. */
export const LIMITS: Record<ImageKind, number> = { LOGO: 500_000, SIGNATURE: 300_000, SCAN: 2_500_000, DOCUMENT: 2_500_000 };
export const DOCUMENTS_PER_PATIENT = 200;
export const SCANS_PER_ORDER = 12;

/** What the file really is, from its first bytes. The name and the type a browser sends are not trusted. */
export function imageType(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  return null;
}

/** For papers a patient brings, a PDF will do as well. */
export const documentType = (bytes: Uint8Array) => imageType(bytes) ?? ([0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b) ? "application/pdf" as const : null);
