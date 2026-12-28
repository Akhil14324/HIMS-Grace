# MCP connector (Claude, ChatGPT)

Address: `<BETTER_AUTH_URL>/api/mcp`. Off unless `MCP_ENABLED=true`.

## Connecting
Add the address as a custom connector. The sign-in step opens HIMS: sign in there (same password and two-step rules
as always), then press Allow. Untick "make changes" for a read-only connection.

## What it can do
It runs as the signed-in person, so roles and permissions apply as on screen.

| Tool | Does |
| --- | --- |
| `list_actions`, `describe_action`, `run_action`, `read_action` | Every server action of the modules |
| `list_reports`, `run_report` | The reports the person may open |
| `list_record_types`, `find_records`, `edit_record` | Super Admin only: read any record; create or update one directly, skipping business rules. No deletes |

Not offered: signing in, passwords, the second sign-in step, creating accounts, signatures, signing lab results and
Form F. Sign-in secrets are never returned.

## Security
- OAuth 2.1 with PKCE. Tokens are signed with `BETTER_AUTH_SECRET`; there are no new tables or migrations.
- Access lasts an hour, refresh 30 days and works once. A password change, a switched-off account or a reused
  refresh token ends the connection. Turning `MCP_ENABLED` off stops everything at once.
- Changes are in the audit log like any other; the connection's id is the session id.
- Records read this way leave the system to the AI provider. Use it only with fictional data unless the hospital
  has agreed otherwise.
