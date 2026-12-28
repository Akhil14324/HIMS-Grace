/** Opening a staff login beside the Super Admin's own. The browser side is in tests/e2e/demo-login.spec.ts. */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ headers: {} as Record<string, string>, cookie: "", own: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.headers),
  cookies: async () => ({ get: () => (request.cookie ? { value: request.cookie } : undefined) }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`to ${to}`); } }));
vi.mock("@/server/auth", () => ({ getAuth: () => ({ api: { getSession: async () => (request.own ? { session: { id: request.own } } : null) } }) }));

import { recordAudit } from "@/modules/audit/service";
import { changePassword, getCurrentUser, openLogin, signOut, startMfaSetup } from "@/modules/identity/service";

import { actor, db, makeHospital, type TestHospital } from "./support";

process.env.BETTER_AUTH_URL ||= "http://localhost:3000";
process.env.HIMS_SECOND_FACTOR = "off-demo-only";
let h: TestHospital, root: string, nurse: string;
const signIn = async (userId: string) => {
  await db().user.update({ where: { id: userId }, data: { mustChangePassword: false } });
  return (await db().session.create({ data: { userId, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } })).id;
};
const as = (own: string, tab = "", more: Record<string, string> = {}) => { request.own = own; request.cookie = ""; request.headers = { ...(tab ? { "x-hims-login": tab } : {}), ...more }; };

beforeAll(async () => {
  h = await makeHospital();
  root = (await actor("SUPER_ADMIN", {})).userId;
  nurse = h.nurse.userId;
});
beforeEach(() => as(""));

it("gives the staff member's login only beside the sign-in it was opened from", async () => {
  const own = await signIn(root);
  as(own);
  const { id } = await openLogin(nurse);
  expect((await openLogin(nurse)).id).toBe(id);
  as(own, id);
  expect(await getCurrentUser()).toMatchObject({ id: nurse, sessionId: id, openedBy: { id: root } });
  as(own);
  expect((await getCurrentUser())?.id).toBe(root);

  // Without the sign-in, with somebody else's, or with another sign-in of the same Super Admin.
  for (const other of ["", await signIn(h.doctor.userId), await signIn(root)]) { as(other, id); expect(await getCurrentUser()).toBeNull(); }
  // Anything that is not an open login is nobody, never the Super Admin.
  for (const wrong of [randomUUID(), "nonsense", own]) { as(own, wrong); expect(await getCurrentUser()).toBeNull(); }
  // The cookie counts for opening a page only.
  as(own); request.cookie = id!;
  expect((await getCurrentUser())?.id).toBe(root);
  request.headers = { "sec-fetch-mode": "navigate" };
  expect((await getCurrentUser())?.id).toBe(nurse);

  await db().session.delete({ where: { id: own } });
  expect(await db().session.count({ where: { id } })).toBe(0);
});

it("is for a Super Admin only, and not for another one or an account that is switched off", async () => {
  as(await signIn(h.admin.userId));
  expect((await openLogin(nurse)).error).toMatch(/Only a Super Admin/);
  const own = await signIn(root);
  as(own);
  expect((await openLogin(root)).error).toMatch(/somebody else/);
  expect((await openLogin((await actor("SUPER_ADMIN", {})).userId)).error).toMatch(/Another Super Admin/);
  const left = (await actor("NURSE", { branchId: h.branchId, departmentId: h.gen })).userId;
  const { id } = await openLogin(left);
  await db().user.update({ where: { id: left }, data: { status: "DEACTIVATED" } });
  expect((await openLogin(left)).error).toMatch(/switched off/);
  as(own, id);
  expect(await getCurrentUser()).toBeNull();
  // From inside an opened login no other can be opened.
  as(own); const inside = (await openLogin(nurse)).id!; as(own, inside);
  expect((await openLogin(h.doctor.userId)).error).toMatch(/Only a Super Admin/);
});

it("records both people, and leaves both accounts' passwords alone", async () => {
  const own = await signIn(root);
  as(own);
  const id = (await openLogin(nurse)).id!;
  as(own, id);
  const mark = randomUUID();
  await recordAudit({ action: "test.done", outcome: "SUCCESS", entityType: "test", entityId: mark, actorId: nurse });
  expect(await db().auditLog.findFirstOrThrow({ where: { entityId: mark } })).toMatchObject({ actorId: nurse, openedById: root });
  await expect(changePassword("a", "b", "b")).rejects.toThrow("to /dashboard");
  await expect(startMfaSetup("a")).rejects.toThrow("to /dashboard");
  expect(await signOut()).toBe("/login-closed");
  expect(await db().session.count({ where: { id } })).toBe(0);
  as(own);
  expect((await getCurrentUser())?.id).toBe(root);
  await recordAudit({ action: "test.done", outcome: "SUCCESS", entityType: "test", entityId: `${mark}b`, actorId: root });
  expect((await db().auditLog.findFirstOrThrow({ where: { entityId: `${mark}b` } })).openedById).toBeNull();
});

it("can be switched off, which also ends the logins already open", async () => {
  const own = await signIn(root);
  as(own);
  const id = (await openLogin(nurse)).id!;
  const row = await db().setting.create({ data: { key: "security.openLogins", value: false, createdById: root } });
  try {
    expect((await openLogin(nurse)).error).toMatch(/Only a Super Admin/);
    as(own, id);
    expect(await getCurrentUser()).toBeNull();
  } finally {
    await db().setting.create({ data: { key: "security.openLogins", value: true, createdById: root, effectiveFrom: new Date(row.effectiveFrom.getTime() + 1) } });
  }
});
