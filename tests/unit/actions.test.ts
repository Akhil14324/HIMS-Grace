import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Server actions can be called by anyone who can reach the site, whatever the screen shows. Each
 * one must go through a guard: the signed-in actor, or the sign-in service's own checks.
 */
const GUARDS = ["runAction", "requireActor"];
/** The sign-in actions run before there is an actor; these services check for themselves. */
const SIGN_IN_FILE = join("modules", "identity", "actions.ts");

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("generated"))
  .filter((file) => /^\s*["']use server["'];/m.test(readFileSync(join("src", file), "utf8")));

/** Each top-level function or constant, with its text up to the next one. */
const blocks = (source: string) =>
  source.split(/^(?=(?:export )?(?:async )?(?:function|const) )/m).flatMap((text) => {
    const found = /^(export )?(?:async )?(?:function|const) (\w+)/.exec(text);
    return found ? [{ name: found[2], exported: !!found[1], text }] : [];
  });

const calls = (text: string, names: string[]) => names.some((name) => new RegExp(`\\b${name}\\(`).test(text));

describe("every server action", () => {
  it("is found", () => expect(files.length).toBeGreaterThanOrEqual(9));

  it.each(files)("%s guards each action", (file) => {
    const all = blocks(readFileSync(join("src", file), "utf8"));
    // Helpers in the same file that are themselves guarded.
    const guards = [...GUARDS, ...all.filter((b) => !b.exported && calls(b.text, GUARDS)).map((b) => b.name)];
    const open = all.filter((b) => b.exported && !calls(b.text, guards)
      && !(file === SIGN_IN_FILE && /\b(identity|passkeys)\.\w+\(/.test(b.text)));
    expect(open.map((b) => b.name)).toEqual([]);
  });
});
