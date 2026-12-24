# Dependency security audit (2026-12-24)

Before: `npm audit` reported **4 high** entries. After: **0**, with and without dev packages.

The 4 entries were packages, caused by **2 advisories**:

| Advisory | Package | Was | Now | Flagged because of it |
| --- | --- | --- | --- | --- |
| [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) (CVE-2026-121707), CVSS 4.0 8.7: regular expression denial of service in `Schema.TemplateLiteral` | `effect` | 3.20.0 | 3.22.6 (patched from 3.22.1) | `effect`, `@prisma/config`, `prisma` |
| [GHSA-f763-mv98-7rv9](https://github.com/advisories/GHSA-f763-mv98-7rv9) (CVE-2026-139877), CVSS 3.1 7.4: SQL injection when a MySQL server uses `NO_BACKSLASH_ESCAPES` | `mysql2` | 3.24.4 | 3.25.0 (first patched) | `mysql2`, `prisma` |

## Exposure before the fix

| Package | Development | Production | Reachable in this project |
| --- | --- | --- | --- |
| `effect` | Yes: Prisma CLI config loading | Installed; runs when the CLI runs (`generate` at build, `migrate deploy`) | No. `@prisma/config` does not use `TemplateLiteral`, and it only reads our own config |
| `mysql2` | Installed with the CLI | Installed | No. The project uses PostgreSQL only |

Neither package is imported by application pages. Both arrive through `prisma`, which is a
dev dependency but also an optional peer of `@prisma/client`, so production installs include it.

## Fix

`overrides` in `package.json`, limited to the two parents:

```json
"overrides": { "@prisma/config": { "effect": "3.22.6" }, "prisma": { "mysql2": "3.25.0" } }
```

`npm audit fix --force` was not used; it would have moved to Prisma 8, a major upgrade.

Checked: clean `npm ci`, `prisma validate` and `generate`, and migration SQL identical to
unmodified Prisma 7.10.1. Not checked: a migration against a real database (step 2b).

**Remove the overrides** once a Prisma 7 release depends on patched versions. Until then they
are a pin that will not move by itself.
