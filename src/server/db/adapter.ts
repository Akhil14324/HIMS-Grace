import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Every Prisma connection must be made here. The driver adapter sends and reads timestamps
 * as UTC without saying so; on a server set to another time zone (India, say) every
 * `timestamptz` would be stored hours off unless the session is UTC too.
 * No "server-only", because the seed and command-line scripts use it.
 */
export function createAdapter(connectionString: string) {
  return new PrismaPg({ connectionString, options: "-c TimeZone=UTC" });
}
