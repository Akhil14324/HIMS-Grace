/** OAuth discovery, reached through the /.well-known rewrites in next.config.ts. */
import { baseUrl, mcpOn } from "@/server/mcp/oauth";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  if (!mcpOn()) return new Response("Not found", { status: 404 });
  const { kind } = await params;
  const base = baseUrl();
  const headers = { "Access-Control-Allow-Origin": "*" };
  if (kind === "resource") {
    return Response.json({ resource: `${base}/api/mcp`, authorization_servers: [base], scopes_supported: ["read", "write"], bearer_methods_supported: ["header"], resource_name: "HIMS" }, { headers });
  }
  return Response.json({
    issuer: base,
    authorization_endpoint: `${base}/api/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["read", "write"],
    authorization_response_iss_parameter_supported: true,
  }, { headers });
}
