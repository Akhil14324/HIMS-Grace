/** The connector for Claude and ChatGPT (MCP, Streamable HTTP, stateless). Off unless MCP_ENABLED=true. */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { alive, baseUrl, mcpOn, verify, type Grant } from "@/server/mcp/oauth";
import { serverFor } from "@/server/mcp/server";

export const dynamic = "force-dynamic";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "WWW-Authenticate" };
const off = () => new Response("Not found", { status: 404 });

async function signedIn(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const found = token ? await alive(verify<Grant>("access", token)) : null;
  return { token, found };
}

const refuse = (hadToken: boolean) => {
  const challenge = `Bearer resource_metadata="${baseUrl()}/.well-known/oauth-protected-resource/api/mcp"`;
  return Response.json(
    { error: "invalid_token", error_description: "Connect HIMS in your AI app to sign in." },
    { status: 401, headers: { ...cors, "WWW-Authenticate": hadToken ? `${challenge}, error="invalid_token"` : challenge } },
  );
};

export async function POST(request: Request) {
  if (!mcpOn()) return off();
  const { token, found } = await signedIn(request);
  if (!found) return refuse(!!token);
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) return new Response("Too large", { status: 413 });
  const server = serverFor(found.user, found.grant.s === "write");
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
  return response;
}

/** No sessions and no event stream, so there is nothing to GET or DELETE. */
async function refuseOther(request: Request) {
  if (!mcpOn()) return off();
  const { token, found } = await signedIn(request);
  return found ? new Response("Use POST.", { status: 405, headers: { ...cors, Allow: "POST" } }) : refuse(!!token);
}
export const GET = refuseOther;
export const DELETE = refuseOther;

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...cors, "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id" },
  });
}
