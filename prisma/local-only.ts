/** Refuses to touch anything but a database on this computer. Returns the URL if it is local. */
export function assertLocalDatabase(url: string | undefined): string {
  if (!url) throw new Error("The database URL is not set. Run scripts/setup-local-db.sh (Mac, Linux) or .ps1 (Windows) first.");
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run in production.");
  const { hostname, searchParams } = new URL(url);
  // A `host` query parameter would override the hostname, so it is refused too.
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname) || searchParams.has("host")) {
    throw new Error("Refusing to run against a database that is not on this computer.");
  }
  return url;
}
