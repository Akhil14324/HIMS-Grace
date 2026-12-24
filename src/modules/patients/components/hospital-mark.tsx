import "server-only";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** `public/logos/<hospital code>.png` or `.svg`, or the hospital's initials when there is none. */
export function HospitalMark({ code, name }: { code: string; name: string }) {
  const file = /^[A-Za-z0-9-]+$/.test(code)
    ? ["png", "svg"].map((ext) => `${code}.${ext}`).find((f) => existsSync(join(process.cwd(), "public", "logos", f)))
    : undefined;
  // eslint-disable-next-line @next/next/no-img-element -- a small local file, printed as it is
  if (file) return <img src={`/logos/${file}`} alt={`${name} logo`} className="size-10 object-contain" />;
  const initials = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-md border-2 border-black text-sm font-bold">{initials}</span>;
}
