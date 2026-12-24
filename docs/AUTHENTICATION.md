# Sign-in, sessions and two-step verification (step 2c)

**Built, tested and verified by hand locally on 2026-12-24.** Sign-in is real; permissions are not (step 2d):
**every signed-in user can open every page and every branch.** All screens still show demo data.

## How it works

| Topic | Behaviour |
| --- | --- |
| Library | Better Auth 1.7.32, username and two-factor plugins. Its HTTP routes are not mounted |
| Accounts | Employee ID and password. No sign-up. Passwords 12–128 characters, stored hashed |
| Sessions | In PostgreSQL; HttpOnly, SameSite=Lax cookie (Secure when the site is HTTPS) |
| Limits | Ends after 15 minutes idle, and 12 hours after sign-in |
| Two-step verification | Authenticator app (TOTP) with one-time backup codes. Required for Super Admin and Hospital Admin, optional for others |
| Wrong passwords | 5 in 15 minutes locks the account for that period. Codes: the library's limits (10 failures, 15 minutes) |
| Deactivated accounts | Cannot sign in; open sessions end at the next request |
| Audit | Attempts, successes, failures, sign-out, password and two-step changes. Typed IDs are not stored |

Every page calls `requireUser()` itself (a unit test checks this), and so must every future
server action and service that reads protected data.

## First administrator

In your own terminal, in the project folder. It asks for the password with typing hidden:

```powershell
npm run auth:create-admin
```

Then sign in at <http://localhost:3000>. You will be asked to set up two-step verification; keep
the backup codes. `npm run auth:env` adds `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` to
`.env` on a new computer.

## Not built yet

- User management screens, administrator password reset, deactivation from the screen (step 2e)
- Recovery for an administrator who loses both the phone and the backup codes
- Limiting attempts by network address; only the account is limited
- Anyone can lock a known employee ID out for 15 minutes by guessing wrongly
- Changing `BETTER_AUTH_SECRET` signs everyone out and breaks enrolled authenticators
- The demo patient names are part of the browser code, so they are readable without signing in.
  Real records must only ever be fetched on the server

## Time zone rule

Create Prisma connections only with `createAdapter()` (`src/server/db/adapter.ts`). Without it,
a server set to India time stores every timestamp 5½ hours early. This affected the step 2b seed;
the seeded rows in `hims_dev` were corrected. Two audit entries written before the fix remain
5½ hours early, because audit records cannot be edited.
