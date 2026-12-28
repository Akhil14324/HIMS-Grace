/**
 * A Super Admin's browser can hold several staff logins, each in its own tab, beside the Super Admin's own.
 * Tabs share cookies, so every request says which login it is for: a header on what a page fetches, and a
 * short-lived cookie for opening a page. The value is a session's ID and no secret: the identity service
 * accepts it only together with the Super Admin's own sign-in, from which that session was opened.
 */
import "server-only";
import { cookies, headers } from "next/headers";

import { LOGIN_COOKIE, LOGIN_HEADER } from "@/modules/identity/tab-login";
import { getDb } from "@/server/db/client";

/** The staff login this request asks for, not yet checked, or null for the browser's own sign-in. */
export async function requestedLogin(): Promise<string | null> {
  const sent = await headers();
  const named = sent.get(LOGIN_HEADER);
  if (named) return named;
  // Only for opening a page. A page's own requests carry the header, so a leftover cookie cannot redirect them.
  return sent.get("sec-fetch-mode") === "navigate" ? (await cookies()).get(LOGIN_COOKIE)?.value || null : null;
}

export const isLoginId = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

/** For the audit log: who is really behind what this staff member does in this request, or null. */
export async function openedBy(actorId: string): Promise<string | null> {
  let id: string | null;
  try {
    id = await requestedLogin();
  } catch {
    return null; // Not in a request: a script or the worker.
  }
  if (!id || !isLoginId(id)) return null;
  const session = await getDb().session.findUnique({ where: { id }, select: { userId: true, openedFrom: { select: { userId: true } } } });
  return session?.userId === actorId ? session.openedFrom?.userId ?? null : null;
}
