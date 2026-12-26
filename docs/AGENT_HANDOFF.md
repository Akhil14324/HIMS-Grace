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
| Wave 1: prices, billing, stock, beds | Tables proposed in [WAVE_1_DATA_MODEL.md](WAVE_1_DATA_MODEL.md). **Not approved, not built** |
| Waves 2 to 5 | Not started. See [BUILD_BLUEPRINT.md](BUILD_BLUEPRINT.md) |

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

1. **Write the module data document.** Started in [MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md):
   registration and the doctor's screen are written and wait for the owner's check; the rest are not written. For every
   screen: each field, who enters it, whether it is required, where it is saved, where it appears next without
   retyping, what each click opens or changes, and a loading target. Start with registration and the doctor's
   screen.
2. **Get the Wave 1 tables checked.** Six questions are at the top of that file. Check them against the module
   data document first.
3. **Build Wave 1**, only after the owner agrees to the tables.
4. **Speed.** Actions in appointments, work and queues refresh the whole layout with
   `revalidatePath("/", "layout")`. Wave 1 should replace this with narrower refreshes and live updates.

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

- A request whose only task is refused stays "Under way".
- The routing screen cannot set teams or required documents.
- `outbox_event` is written but nothing reads it yet, so there are no live updates or messages.
- The hosted demonstration has no laboratory, radiology or pharmacy staff to work those queues.
