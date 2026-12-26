# Operations: backup, restore, release and incidents

For the owner of the hosted copy. Check what backups your database plan keeps; do not rely on it
without having restored one.

## What a backup holds

The application's tables, sequences, triggers and rights (the `public` schema and two extensions).
It includes password hashes, passkeys and every record, so treat it as confidential: keep it outside
the project folder, never put it in Git or send it by chat, and delete copies you no longer need.

Not in the file, so store them separately (a password manager):

- `BETTER_AUTH_SECRET`. Restored without the same value, everyone is signed out and every
  authenticator app has to be set up again.
- The `hims_migrator` and `hims_app` passwords, and the Railway variable names and public address.

## Make a backup

```powershell
powershell -ExecutionPolicy Bypass -File scripts\backup-database.ps1
```

Paste the **owner** (`hims_migrator`) connection address at the prompt; it is not shown or saved.
Use the session pooler address, port 5432. The file and its row counts go to
`%USERPROFILE%\HIMS-backups`. Copy both somewhere off this computer.

When: before every release that has a migration, and weekly while the data matters.

## Prove it restores

```powershell
powershell -ExecutionPolicy Bypass -File scripts\restore-rehearsal.ps1 -File "$env:USERPROFILE\HIMS-backups\<name>.dump"
```

It restores into the local disposable database (`hims_shadow`), checks that row counts match and
that the audit log is still protected, then removes the copy. Stop tests first; they use the same
database. A backup that has not passed this is not yet a backup.

Counts are taken just after the copy, so a change made in those seconds shows as a mismatch: take
the backup again.

The scripts were rehearsed against a local development database (2026-12-26).

## Restore for real (not rehearsed)

Only when the hosted data is lost or damaged. Restore into a **new, empty** database, never over the
old one, which you may still need.

1. New Supabase project (same region), Data API off.
2. Create the two logins as in [BACKEND_SETUP.md](BACKEND_SETUP.md#postgresql).
3. Restore with `pg_restore --single-transaction --no-owner`, leaving out the `public` schema entry
   and other logins' rights, as `scripts/restore-rehearsal.ps1` does.
4. `GRANT USAGE ON SCHEMA public TO hims_app;`
5. Compare row counts with the `.counts` file.
6. Point Railway's `DATABASE_URL` at it, keep the same `BETTER_AUTH_SECRET`, redeploy, sign in.

Anything entered after the backup is gone.

## Release checklist

- [ ] The GitHub checks passed on the commit
- [ ] New migration? Back up and rehearse first, then `npm run db:migrate`, **before** pushing
- [ ] Roles or modules changed? `npm run db:bootstrap` after migrating
- [ ] Push; wait for Railway to report success
- [ ] `/api/health` answers `up`
- [ ] Sign in on the live site and open the screen that changed

## Rollback

1. In Railway, redeploy the last good deployment.
2. Revert the commit and push, so the next deploy does not bring the fault back.
3. Migrations are not undone. Old code usually runs on a newer schema if the migration only added
   things; if not, fix forward with a new migration. Restoring a backup loses later data, so it is
   the last resort.

## Incident checklist

A suspected break-in, leaked password or wrong access:

- [ ] Note the time and what was seen
- [ ] Deactivate the account under Administration (ends its sessions)
- [ ] If the whole site is at risk, remove its public domain in Railway
- [ ] Leaked database password: change it in Supabase's SQL editor, then in Railway's variable
- [ ] Leaked sign-in secret: set a new `BETTER_AUTH_SECRET` (signs everyone out; authenticators are
      set up again)
- [ ] Read `audit_log` for that account and period: actions, outcomes, source addresses
- [ ] Back up before repairing anything
- [ ] Record what happened and what changed. With real patient data, the law may require you to
      report it: ask before assuming otherwise
