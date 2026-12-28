/**
 * OAuth for the connector: register, authorize (the "Allow" page), token and revoke. The Allow page works only in a
 * browser already signed in to HIMS with every required step done.
 */
import { randomUUID } from "node:crypto";

import { requiredStep } from "@/modules/identity/policy";
import { peekCurrentUser, secondFactorRequired } from "@/modules/identity/service";
import { recordAudit } from "@/modules/audit/service";
import {
  alive, baseUrl, clientKey, exchangeCode, mcpOn, personFor, redirectMatches, refresh, revoke, sign, validRedirect, verify,
  type Client, type Grant,
} from "@/server/mcp/oauth";

export const dynamic = "force-dynamic";

const cors = { "Access-Control-Allow-Origin": "*" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...cors, "Cache-Control": "no-store" } });
const fail = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);
const off = () => new Response("Not found", { status: 404 });

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(body: string, status = 200) {
  return new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to HIMS</title>
<style>*{box-sizing:border-box}body{margin:0;padding:24px 16px;font-family:-apple-system,Segoe UI,Roboto,sans-serif}main{max-width:380px;margin:0 auto}h1{font-size:22px}p{font-size:14px;line-height:1.5}.row{display:flex;gap:8px;margin-top:18px}button,a.button{flex:1;padding:11px;font-size:15px;font-weight:700;border-radius:8px;border:1px solid #ccc;text-align:center;text-decoration:none;color:inherit;cursor:pointer}button.go{background:#111;border-color:#111;color:#fff}.check{display:flex;gap:8px;align-items:flex-start}</style></head><body><main><h1>Connect to HIMS</h1>${body}</main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        "X-Frame-Options": "DENY",
      },
    },
  );
}

const ASKED = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource", "scope"];
type Params = Record<string, string>;

function back(p: Params, answer: Params) {
  const url = new URL(p.redirect_uri!);
  for (const [k, v] of Object.entries({ ...answer, ...(p.state ? { state: p.state } : {}), iss: baseUrl() })) url.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: url.href, "Cache-Control": "no-store" } });
}

/** The request an app made, checked. */
function readRequest(source: URLSearchParams): { p: Params; client: Client } | Response {
  const p: Params = {};
  for (const k of ASKED) {
    const v = source.get(k);
    if (v !== null && v.length <= 8_000) p[k] = v;
  }
  const client = verify<Client>("client", p.client_id);
  if (!client || !p.redirect_uri || !redirectMatches(client.r, p.redirect_uri)) {
    return page("<p>This app could not be recognised. Remove the connector in your AI app and add it again.</p>", 400);
  }
  const bad =
    (p.response_type !== "code" && "unsupported_response_type") ||
    ((p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge ?? "")) && "invalid_request") ||
    (p.resource && ![`${baseUrl()}/api/mcp`, baseUrl()].includes(p.resource.replace(/\/+$/, "")) && "invalid_target");
  if (bad) return back(p, { error: bad });
  return { p, client };
}

/** The person signed in to this browser with nothing left to do, or null. */
async function signedInUser() {
  const user = await peekCurrentUser();
  // Consent given in an opened staff login would outlive it.
  return user && !user.openedBy && !requiredStep(user, secondFactorRequired()) ? user : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!mcpOn() || step !== "authorize") return off();
  const url = new URL(request.url);
  const ok = readRequest(url.searchParams);
  if (ok instanceof Response) return ok;
  const user = await signedInUser();
  if (!user) {
    const again = `/api/oauth/authorize${url.search}`;
    return page(`<p>First sign in to HIMS in this browser, then come back to this tab and continue.</p>
<div class="row"><a class="button" href="/sign-in" target="_blank" rel="noopener">Sign in to HIMS</a><a class="button" href="${esc(again)}">I have signed in</a></div>`);
  }
  const hidden = Object.entries(ok.p).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  const goingTo = new URL(ok.p.redirect_uri!);
  return page(`<p><strong>${esc(ok.client.n)}</strong> asks to use HIMS as <strong>${esc(user.name)}</strong> (${esc(user.employeeId)}). Afterwards you go back to <strong>${esc(goingTo.host || goingTo.protocol)}</strong>. Continue only if you started this.</p>
<form method="post" action="/api/oauth/authorize">${hidden}
<label class="check"><input type="checkbox" name="allow_write" value="1" checked> <span>Let it make changes with my permissions: register, bill, order, edit and the rest</span></label>
<p>Untick to keep it read-only. Every change it makes is recorded in the audit log.</p>
<div class="row"><button class="go" type="submit" name="action" value="allow">Allow</button><button type="submit" name="action" value="deny">Cancel</button></div></form>`);
}

export async function POST(request: Request, { params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!mcpOn()) return off();
  if (Number(request.headers.get("content-length") ?? 0) > 40_000) return fail("invalid_request", "Too large.", 413);
  const type = request.headers.get("content-type") ?? "";
  const raw = await request.text();

  if (step === "register") {
    let b: { redirect_uris?: unknown; client_name?: unknown };
    try {
      b = JSON.parse(raw);
    } catch {
      return fail("invalid_client_metadata", "Send JSON.");
    }
    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(validRedirect)) {
      return fail("invalid_redirect_uri", "Give 1 to 5 https, localhost or desktop-app redirect addresses.");
    }
    const name = String(b.client_name || "AI app").replace(/\p{Cc}/gu, " ").trim().slice(0, 80) || "AI app";
    return json({
      client_id: sign("client", { n: name, r: uris }), client_name: name, redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "read write",
    }, 201);
  }

  const form = type.includes("json") ? new URLSearchParams(JSON.parse(raw || "{}") as Params) : new URLSearchParams(raw);

  if (step === "authorize") {
    // The form must come from this page, with this browser's own session.
    if (request.headers.get("origin") !== baseUrl()) return page("<p>This request did not come from HIMS.</p>", 403);
    const ok = readRequest(form);
    if (ok instanceof Response) return ok;
    if (form.get("action") !== "allow") return back(ok.p, { error: "access_denied" });
    const user = await signedInUser();
    const person = user && (await personFor(user.id));
    if (!user || !person) return page("<p>Your sign-in ran out. Sign in to HIMS again and start over.</p>", 401);
    const grant = randomUUID();
    const scope = form.get("allow_write") === "1" ? "write" : "read";
    await recordAudit({ action: "mcp.connected", outcome: "SUCCESS", entityType: "mcp_grant", entityId: grant, actorId: user.id, metadata: { scope } });
    const code = sign("code", {
      j: randomUUID(), g: grant, u: user.id, c: clientKey(ok.p.client_id!), s: scope, st: person.stamp,
      r: ok.p.redirect_uri, cc: ok.p.code_challenge,
    }, 60);
    return back(ok.p, { code });
  }

  if (step === "token") {
    const get = (k: string) => form.get(k) ?? "";
    const grant = get("grant_type");
    if (grant !== "authorization_code" && grant !== "refresh_token") return fail("unsupported_grant_type", "Use authorization_code or refresh_token.");
    const tokens = grant === "authorization_code"
      ? await exchangeCode({ code: get("code"), clientId: get("client_id"), redirectUri: get("redirect_uri"), verifier: get("code_verifier") })
      : await refresh({ token: get("refresh_token"), clientId: get("client_id") });
    return tokens ? json(tokens) : fail("invalid_grant", "The sign-in is no longer valid. Connect again.");
  }

  if (step === "revoke") {
    const token = form.get("token");
    const found = await alive(verify<Grant>("refresh", token) ?? verify<Grant>("access", token));
    if (found && found.grant.c === clientKey(form.get("client_id") ?? "")) await revoke(found.grant.g, found.user.id);
    return json({});
  }
  return off();
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version" } });
}
