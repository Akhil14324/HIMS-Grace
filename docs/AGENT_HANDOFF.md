# Handoff for a new agent

Updated 2026-12-27. Read this first, then [CLAUDE.md](../CLAUDE.md) (rules and code structure) and
[PROGRESS.md](PROGRESS.md) (what is built). This repository is public: write nothing private in it.

## The goal

Build hospital software that does everything an older .NET system does, with a modern interface. It must be
fast, stay up, and be finished quickly. The current build is for demonstration, with fictional data only.
[HANDOFF.md](HANDOFF.md) lists what the older system does, module by module.

## Where things stand

| Part | State |
| --- | --- |
| Sign-in, permissions, audit, organisation setup | Built |
| Patients, appointments, queues, visits, requests between departments | Built |
| Wave 0: local setup, department routes screen, schema split by area | Built; the owner has not tried it by hand |
| Waves 1 to 3: every department of the core plan | Built and joined; see [PROGRESS.md](PROGRESS.md). On the hosted demonstration since 2026-12-27 |
| Waves 4 and 5 | Speed and failure tests, then the second layer. See [BUILD_BLUEPRINT.md](BUILD_BLUEPRINT.md) |

## What the owner decided

- One web app for every device. No Electron or Tauri main app, and no offline mode on devices.
- No optimistic screens: show "Saved" only after the database confirms. A double press must never bill twice.
- Prices and billing come before clinical departments. Extra features wait until the core works.
- Build the shared core first, then departments in parallel. The owner approved the blueprint on 2026-12-27.
- Uptime goal 99.9%; the owner's minimum is 99%.

**Hosting is open again.** The blueprint puts the main system inside the hospital with a cloud copy. The
owner has since asked about staying on Railway only, after launch too. The advice given: use Railway for the
demonstration and the build, and decide before a real hospital goes live. Railway only means everything stops
when the internet does. Its nearest region found is Singapore, so rules on keeping patient data in India need
checking. Keep the code able to run in either place.

## What to do next

1. **Owner tries it by hand** with the demonstration data, and checks the starting values in Part A of
   [MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md). No hospital has confirmed them.
2. **Close the gaps** under "Before real use" and "Not built" in [PROGRESS.md](PROGRESS.md).
3. **Wave 4:** speed with several years of data and 150 people saving, failure tests, an outside security review.
4. **Deploy** only when the owner asks: migrations, `db:bootstrap`, and a service for the worker.

New modules follow [BUILDING_A_MODULE.md](BUILDING_A_MODULE.md).

Still needed from the hospital: limits for concessions, dues and refunds, doctors' fee rules, and price
lists. The blueprint has demonstration values to use until then.

## Working here

- Set up with the README. On an 8 GB computer, run browser tests with `-- --workers=2`; with more, one booking
  test timed out.
- Do not run database and browser tests together: they share one `_test` database.
- `AGENTS.md` matters: read the bundled Next.js guide before writing page code.
- A push to `main` can update the hosted demonstration. Fetch first, because others also push. Commit or push
  only when the owner asks.
- Never connect to the hosted database, and never edit an applied migration.
- The older system's videos and notes are confidential. Nothing from them goes into code, tests or prompts.
- The spoken commentary in those videos has not been transcribed. A Telugu speaker should listen before each
  module is built.

## Open problems

- The routing screen cannot set teams or required documents.
- `outbox_event` drives live updates; no messages (SMS, e-mail) are sent.
- The hosted demonstration has them, and what [PROGRESS.md](PROGRESS.md) lists second since 2026-12-28. The five modules it lists first are on a branch.
- Never put a filter that may be an empty `OR: []` inside an `AND`: Prisma drops it and every row matches.
