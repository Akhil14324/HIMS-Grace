import { NextResponse, type NextRequest } from "next/server";

import { LOGIN_COOKIE, LOGIN_TIMING } from "@/modules/identity/tab-login";

/**
 * Content-Security-Policy with a new nonce for each request, so that only scripts this server put
 * in the page can run. Next.js reads the nonce from the request header and adds it to its scripts.
 * Headers only: sign-in and permissions are checked in pages and services, never here.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    // React's development build needs eval; the production build does not.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Menus, dialogs and charts position themselves with style attributes, which cannot carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", // The authenticator QR code is a data: URL.
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  // Which login this page is for, as in server/staff-login.ts, so that the tab can check it is its own.
  const login = request.headers.get("sec-fetch-mode") === "navigate" ? request.cookies.get(LOGIN_COOKIE)?.value ?? "" : "";
  if (/^[0-9a-f-]*$/i.test(login)) response.headers.set("Server-Timing", `${LOGIN_TIMING};desc="${login}"`);
  return response;
}

export const config = { matcher: ["/((?!api/|_next/static|_next/image|icon.svg).*)"] };
