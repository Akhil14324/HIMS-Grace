# Step 2e verification (2026-12-24)

**Status: automated checks passed; manual verification confirmed by the project owner on 2026-12-24.**

## Addresses (local only; start with `npm run dev`)

| Screen | Address |
| --- | --- |
| Sign in | http://localhost:3000/sign-in |
| Administration menu | http://localhost:3000/administration |
| Hospitals and branches | http://localhost:3000/administration/organisation |
| One branch: departments, locations, teams, services, users | open it from the list (`/administration/organisation/branches/<id>`) |
| Department Master (also in the sidebar) | http://localhost:3000/departments |
| One department: teams, modules, services | open it from the list (`/administration/departments/<id>`) |
| Module Master | http://localhost:3000/administration/modules |
| Service Master | http://localhost:3000/administration/services |
| Users and roles | http://localhost:3000/administration/users |
| One user | open it from the list (`/administration/users/<id>`) |
| Emergency access and review | http://localhost:3000/emergency-access |

## Manual test with your administrator account

Nothing can be deleted, so make everything inside one test hospital and switch it off afterwards.
Use fictional names only. Passwords need at least 12 characters. Every clinical or administrator
account needs its own entry in your authenticator app. Keep your own window signed in and use a
private window for the other accounts; sign out in it before changing to another account.

1. **Hospital, branch, location.** In Organisation add hospital `ZZTEST` "ZZ Test Hospital
   (fictional)", then branch `ZZ1`. Click the branch name to open its page and add location
   `ZZROOM`. Rename the location there, and the hospital and branch in Organisation.
2. **Department.** On the branch page add department `ZZPHY` "ZZ Physiotherapy". Filter by `zz`, then by status.
   Refresh the page: your records and the filter remain.
3. **Team, module, service.** Open the department. Rename it, add a team, rename it, switch it off
   and on. Switch on a module and add a service. Refresh.
4. **Masters.** In Modules, search `lab`; the unfiltered list has 45 modules and 9 capabilities.
   Switch one module off and on. In Services add `ZZ-TEST`, rename it, switch it off, filter by
   "Switched off". Check the departments listed under each service.
5. **100 departments.** Open `City Centre` in Organisation: the count reads 100, of which 10 are
   on. Switch one on and off, then choose Departments in the sidebar and pick another branch.
6. **Hospital Admin.** In Users create account `ZZ-HA` and note its one-time password. Give it
   Hospital Admin for the ZZ hospital. In the private window sign in: you must change the password,
   then set up two-step verification.
7. **Limits, as `ZZ-HA`.** You see only the ZZ hospital. Your own account says it cannot be changed.
   The role list has no Super Admin or Hospital Admin. Your main account is not in the user list.
8. **Second approval, as `ZZ-HA`.** Create `ZZ-DOC` and give it Doctor (ZZ branch and department):
   it shows "waiting for approval", and `ZZ-HA` gets no Approve button. In your own window, approve it.
9. **Mandatory MFA.** Sign in as `ZZ-DOC`: password change, then two-step verification, before any
   page opens. Administration offers no links, and `/administration/users` says not found.
10. **Clinical Reviewer.** Create `ZZ-REV`, give it Clinical Reviewer for the ZZ hospital and approve
    it with the other administrator. As `ZZ-DOC`, open Emergency access from the user menu, enter
    `HSP-000101` and a reason. As `ZZ-REV`, review it. The reviewer has no other records.
11. **User management.** Create one more account. Edit its name, reset its password, deactivate it,
    filter by "Deactivated" and check that it cannot sign in.
12. **Tidy up.** Deactivate the ZZ accounts and switch off the ZZ hospital.

There is no audit screen yet. After testing, ask for the audit entries to be read from the database.

## Requirement check

| Item | State |
| --- | --- |
| Hospital, Branch Master | Add, rename, switch off. No search (the lists are short) |
| Location Master | Add, rename, switch off, filter. No sub-locations or department link on screen |
| Department Master | Add, rename, switch off, filter. Type cannot be changed |
| Team Management | Add, rename, switch off, add and remove members of this hospital |
| Module Master | 45 modules and 9 capabilities, search, filter, availability. Names and codes come from the code registry |
| Service Master | Add, rename, switch off, search, filter. Module and category cannot be changed |
| User Management | Create, edit name, search, filter, roles, password reset, deactivate. Email and employee ID cannot be changed |
| 45 modules, 100 departments | Seeded in all 3 branches; 10 departments per branch switched on |
| Mappings | Every seeded service has a performing department; shown under Services and Modules |
| Persistence | Re-running the seed keeps renamed and switched-off records |

## Found and fixed during this verification

- No Module Master screen
- A branch name linked back to the list it was on, so clicking the only branch did nothing
- The Departments sidebar section still showed a placeholder
- Only departments could be renamed; teams could not be switched off
- No search or filter outside users
- Re-seeding overwrote renamed hospitals, branches and departments
- A team could take a member from another hospital
- A switched-off module or service could still be assigned by a crafted request

## Still missing or partial

- No reset for a user who loses both the authenticator and the backup codes
- No audit log screen
- Routing rules (step 2h); the Settings sidebar section is a placeholder
- The header hospital switcher and dashboard still show demo data
- The user list stops at 100 entries
- Whoever creates an account sees its one-time password, so could sign in first and set up two-step
  verification as that person. Hand passwords over in person and check the audit log
- A Super Admin can create a second administrator and approve their own request through it
- One review closes an emergency entry. D17 reads "Hospital Admin with a clinical reviewer": confirm
  whether both should sign off
- The Clinical Reviewer role was added after the matrix approval: confirm it

## Automated results

34 unit, 88 database and 26 browser tests; lint, type check, production build and `npm audit` clean.
