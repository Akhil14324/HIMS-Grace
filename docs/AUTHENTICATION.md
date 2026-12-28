# Sign-in, sessions and two-step verification (step 2c)

**Built, tested and verified by hand locally on 2026-12-24.** Permissions came in step 2d
([AUTHORIZATION.md](AUTHORIZATION.md)). The dashboard and most screens still show demo data.

## How it works

| Topic | Behaviour |
| --- | --- |
| Library | Better Auth 1.7.32, username and two-factor plugins. Its HTTP routes are not mounted |
| Accounts | Employee ID and password. No sign-up. Passwords 12–128 characters, stored hashed |
| Sessions | In PostgreSQL; HttpOnly, SameSite=Lax cookie (Secure when the site is HTTPS) |
| Limits | Ends after 15 minutes idle, and 12 hours after sign-in |
| Two-step verification | A passkey, or any authenticator app (TOTP) with one-time backup codes. Required for administrators and clinical roles (including Clinical Reviewer), optional for others. Skipped by `npm run dev` on this computer, and on demonstration copies (see below) |
| Wrong passwords | 5 in 15 minutes locks the account for that period. Codes: the library's limits (10 failures, 15 minutes) |
| Failures from one address | 30 failed sign-ins in 15 minutes, across all IDs, refuses that address. The address is `X-Real-IP`, set by the host's proxy; without it there is no limit by address |
| Deactivated accounts | Cannot sign in; open sessions end at the next request |
| Audit | Attempts, successes, failures, sign-out, password and two-step changes. Sign-ins and rejected codes keep the source address. Typed IDs are not stored |

Every page calls `requireUser()` itself (a unit test checks this), and so must every future
server action and service that reads protected data.

## Two-step verification (2026-12-26)

**Passkeys** are Windows Hello, a phone's screen lock or a security key. The device keeps the private
key and must verify its owner (PIN or biometric); the database holds only the public key. Until the
passkey is given, a password-only session opens nothing and cannot change the password or add another
second step. A passkey belongs to one address: one added on the Railway address does not work on a
different address, so choose the final address before people enrol.

Adding one needs the password again. To have a spare, use **Add another passkey** in the profile menu.

**From an authenticator app to a passkey:** sign in with a code (or a backup code) once more, choose
**Switch to a passkey** in the profile menu, and give the password. Adding the passkey removes the
authenticator and its backup codes in the same transaction, and signs out other sessions.

**Lost device:**

1. An authenticator user can sign in with a backup code.
2. Otherwise another administrator uses **Reset two-step verification** on the account page. It removes
   passkeys and authenticator and signs the account out. The password is unchanged.
3. A Super Admin with no second Super Admin: someone with the database connection runs the command
   below in their own terminal, with `DATABASE_URL` set to that database (the `hims_app` login).
   It is audited as `user.second_step_reset`.

```powershell
npm run auth:reset-second-step
```

After a reset, the password alone signs in far enough to set up a new second step, so do it just
before the person signs in. An administrator who can reset both the password and the second step can
take over that account; both actions are audited, and nobody can reset their own.

**When it is skipped:** on the development server (`npm run dev`) with `BETTER_AUTH_URL` on
`localhost`, or on a demonstration copy that sets `HIMS_SECOND_FACTOR=off-demo-only` (decided by the
project owner, 2026-12-26). Any other value, or none, requires it.

**Demonstration copies only.** With the setting, anyone who has an account's Employee ID and password
is in, Super Admin included. Use it only where every patient record is fictional, and **remove it
before real use**. Existing authenticators and passkeys are kept and are asked for again once it is
removed. Lockout, session limits, permissions and audit logging do not change. A password that was
issued by an administrator must still be changed at first sign-in.

## First administrator

In your own terminal, in the project folder. It asks for the password with typing hidden:

```powershell
npm run auth:create-admin
```

Then sign in at <http://localhost:3000>. A hosted copy asks for two-step verification; the local
development server does not. `npm run auth:env` adds `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` to
`.env` on a new computer.

## Not built yet

- Emailed or texted codes (they need a mail or SMS provider)
- Anyone can still lock a known employee ID out for 15 minutes with five wrong passwords; the
  address limit only stops one source from doing it to many accounts
- Changing `BETTER_AUTH_SECRET` signs everyone out and breaks enrolled authenticator apps
- The demo patient names are part of the browser code, so they are readable without signing in.
  Real records must only ever be fetched on the server

## Time zone rule

Create Prisma connections only with `createAdapter()` (`src/server/db/adapter.ts`). Without it,
a server set to India time stores every timestamp 5½ hours early. This affected the step 2b seed;
the seeded rows in `hims_dev` were corrected. Two audit entries written before the fix remain
5½ hours early, because audit records cannot be edited.

## Staff logins opened by a Super Admin

- `openLogin` makes a `session` row for the staff member with `openedFromId` set to the Super Admin's session. Its token is
  never given out. It is valid only together with that sign-in, so signing out, timing out or losing the Super Admin role ends it.
- Tabs share cookies, so each request names its login: the `x-hims-login` header on what a page fetches, and the ten-second
  `hims_login` cookie for opening a page (`src/server/staff-login.ts`). The value is an ID, not a secret.
- Every page checks that it was served for the login its tab remembers, and otherwise hides itself and opens again
  (`src/modules/identity/tab-login.ts`). `src/instrumentation-client.ts` does it for pages Next.js sends without our layout.
- A login that cannot be used gives "This login is closed", never the Super Admin's own in its place.
- Refused: another Super Admin's login, an account that is switched off, opening one login from another, and, inside an opened
  login, changing the password, the second step or giving an AI connector access.
- `audit_log.openedById` names the Super Admin beside `actorId` on everything done there.
- The setting `security.openLogins` switches it off, which also ends the logins that are open.
