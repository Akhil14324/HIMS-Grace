import { Invalid } from "@/modules/access/errors";
import { AccessDenied } from "@/modules/access/service";

/** What a page shows, or null when the record is missing or closed to this person: the page answers both the same way. */
export async function orRefused<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AccessDenied || error instanceof Invalid) return null;
    throw error;
  }
}
