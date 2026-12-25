# Phase 2 data model

**Status: approved 2026-12-24, implemented in `prisma/` (see PHASE_2B_SETUP.md).** It replaces the draft
in `prisma/schema.prisma` once approved. Companion: [PHASE_2_PLAN.md](PHASE_2_PLAN.md).

## 1. Architecture

- One PostgreSQL database per environment, one Prisma schema, one application (modular monolith).
- Each table has one owning module. Other modules go through that module's service.
- Business logic calls services and repositories, never a throwaway store, so no rewrite is
  needed when screens are added.

| Owner | Tables |
| --- | --- |
| Organisation | hospital, branch, location, department, team, team_member |
| Catalogue and routing | module, service, department_module, service_department, routing_rule, routing_rule_step, service_document_requirement |
| Identity and access | user, session, account, verification, two_factor, role, permission, role_permission, user_role, user_department |
| Patient | patient, patient_identifier, patient_contact, patient_history, patient_merge, patient_consent, consent_policy, patient_allergy, patient_condition, patient_coverage |
| Scheduling and care | appointment, visit, encounter, queue_entry |
| Work | service_request, work_item, work_item_document, work_item_dependency, work_item_event, outbox_event |
| Audit and emergency access | audit_log, emergency_access |

## 2. Entity relationship diagrams

### Organisation, catalogue and access

```mermaid
erDiagram
  hospital ||--o{ branch : has
  branch ||--o{ location : has
  location o|--o{ location : contains
  department o|--o{ location : occupies
  department ||--o{ team : has
  team ||--o{ team_member : includes
  user ||--o{ team_member : joins
  service ||--o{ routing_rule : triggers
  routing_rule ||--o{ routing_rule_step : "expands to"
  service ||--o{ routing_rule_step : "requested by step"
  service ||--o{ service_document_requirement : requires
  branch ||--o{ department : has
  department o|--o{ department : "parent of"
  department ||--o{ department_module : enables
  module ||--o{ department_module : "enabled in"
  module ||--o{ service : provides
  service ||--o{ service_department : "routed by"
  department ||--o{ service_department : performs
  user ||--o{ session : opens
  user ||--o{ account : "signs in with"
  user ||--o| two_factor : secures
  user ||--o{ user_role : holds
  role ||--o{ user_role : "assigned as"
  role ||--o{ role_permission : grants
  permission ||--o{ role_permission : "granted by"
  branch o|--o{ user_role : scopes
  user ||--o{ user_department : "belongs to"
  department ||--o{ user_department : staffs
```

### Patient, care and work

```mermaid
erDiagram
  patient ||--o{ patient_identifier : "identified by"
  patient ||--o{ patient_contact : has
  patient ||--o{ patient_history : "changed by"
  patient ||--o{ patient_consent : gives
  patient ||--o{ patient_merge : "survives or merges"
  patient o|--o{ patient : "merged into"
  patient ||--o{ appointment : books
  patient ||--o{ visit : makes
  appointment o|--o| visit : "checks in as"
  visit ||--o{ encounter : contains
  department ||--o{ encounter : hosts
  patient ||--o{ patient_allergy : has
  patient ||--o{ patient_condition : has
  patient ||--o{ patient_coverage : has
  visit ||--o{ queue_entry : queues
  department ||--o{ queue_entry : serves
  patient ||--o{ emergency_access : "accessed under"
  user ||--o{ emergency_access : invokes
  patient ||--o{ service_request : for
  service ||--o{ service_request : requests
  service_request o|--o{ work_item : creates
  routing_rule o|--o{ service_request : "routed using"
  work_item ||--o{ work_item_document : needs
  team o|--o{ work_item : "assigned team"
  patient ||--o{ work_item : concerns
  visit o|--o{ work_item : within
  encounter o|--o{ work_item : raises
  department ||--o{ work_item : "sends and receives"
  service ||--o{ work_item : requests
  service_department o|--o{ work_item : "performer chosen by"
  work_item ||--o{ work_item_dependency : "waits on"
  work_item ||--o{ work_item_event : records
  user o|--o{ work_item : "assigned to"
  user o|--o{ audit_log : performs
```

`outbox_event` has no foreign keys by design.

## 3. Conventions

- Primary key `id uuid` (version 7, time-ordered). Human-readable numbers are separate unique columns.
- All timestamps are `timestamptz` in UTC (the current draft uses plain `timestamp` and must change).
  Display uses `branch.timezone`.
- Standard columns, not repeated below: `createdAt`, `updatedAt`, `createdById`, `updatedById`.
  Editable records also have `version int` to reject stale saves.
- Foreign keys use `ON DELETE RESTRICT`. Records are deactivated, not deleted.
- Fixed state lists are enums. Anything a hospital configures is a row.
- CHECK constraints and triggers are hand-written SQL inside migrations (Prisma does not model
  them). Partial indexes use Prisma's `partialIndexes` preview feature.

### Keeping branches and patients consistent

`visit` is unique on `(id, patientId, branchId)`. `encounter`, `service_request` and `work_item` reference it with
that composite key, so the database rejects an encounter or task that names a different
patient or branch. `department` is unique on `(id, branchId)` and is referenced the same way.
Where the link is optional, a CHECK constraint requires all its columns to be set together.

## 4. Table specifications

Notation: PK primary key, FK foreign key, U unique, I index, `?` nullable.

### Organisation

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| hospital | code, name, isActive | U(code) |
| branch | hospitalId FK, code, name, address?, timezone (default Asia/Kolkata), isActive | U(hospitalId, code) |
| department | branchId FK, parentId? FK, code, name, type, isActive | U(branchId, code); U(id, branchId); I(parentId); parent in same branch; no cycles (service check) |

| location | branchId FK, parentId? FK, departmentId?, type (BUILDING, FLOOR, WARD, ROOM, COUNTER, OTHER), code, name, isActive | U(branchId, code); U(id, branchId); parent and department in the same branch; no cycles |
| team | departmentId FK, code, name, isActive | U(departmentId, code) |
| team_member | teamId FK, userId FK, validFrom, validTo? | U(teamId, userId, validFrom) |

Appointments, encounters and queue entries carry an optional `locationId`. Beds are added with
IPD as their own table under a location.

`type` is a code such as CLINICAL, DIAGNOSTIC, SUPPORT or ADMINISTRATIVE. 100 departments are
100 rows. The handoff's list is in [DEPARTMENT_CATALOGUE.md](DEPARTMENT_CATALOGUE.md).

### Catalogue and routing

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| module | code (stable, e.g. `laboratory.lis`), name, category, isCore, isActive | U(code). Seeded from the code registry |
| service | code, name, moduleId FK, category, requiresEncounter, defaultPriority, defaultTurnaroundMinutes?, isActive | U(code); I(moduleId) |
| department_module | departmentId FK, moduleId FK, isEnabled, settings json? | U(departmentId, moduleId) |
| service_department | serviceId FK, branchId, departmentId, rank, visitType?, priority?, effectiveFrom, effectiveTo?, isActive | FK(departmentId, branchId); I(serviceId, branchId, isActive, rank); U(serviceId, branchId, departmentId, visitType, priority, effectiveFrom) with nulls not distinct; effectiveTo > effectiveFrom |

| routing_rule | code, serviceId FK, branchId, visitType?, priority?, effectiveFrom, effectiveTo?, isActive | U(branchId, code); I(serviceId, branchId, isActive) |
| routing_rule_step | ruleId FK, stepKey, serviceId FK, teamId?, condition (ALWAYS, IF_INSURED), isMandatory, dependsOnStepKeys, dueWithinMinutes? | U(ruleId, stepKey); no cycles (service check) |
| service_document_requirement | serviceId FK, documentType, isMandatory | U(serviceId, documentType) |

Departments and modules are separate tables joined many-to-many. A **service** is something
that can be requested (for example a blood count or a chest X-ray). `service_department` says
which departments can perform it, per branch. `routing_rule` says which further tasks one request
sets off, for example pre-operative assessment, anaesthesia and insurance preauthorisation for
a theatre booking.

### Identity and access

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| user | employeeId, username, name, email, emailIsPlaceholder, status (ACTIVE, LOCKED, DEACTIVATED), mustChangePassword, patientId? FK, lastLoginAt? | U(employeeId); U(username); U(email); U(patientId) |
| session | userId FK, tokenHash or token, expiresAt, absoluteExpiresAt, ipAddress?, userAgent? | U(token); I(userId); I(expiresAt) |
| account | userId FK, providerId, accountId, passwordHash | U(providerId, accountId); I(userId) |
| verification | identifier, value, expiresAt | I(identifier) |
| two_factor | userId FK, secret (encrypted), backupCodes (encrypted) | U(userId) |
| role | code, name, isSystem, isActive | U(code) |
| permission | resource, action | U(resource, action) |
| role_permission | roleId FK, permissionId FK, scope (INSTALLATION, HOSPITAL, BRANCH, DEPARTMENT, ASSIGNED, SELF) | U(roleId, permissionId) |
| user_role | userId FK, roleId FK, hospitalId? FK, branchId? FK, departmentId?, validFrom, validTo?, revokedAt? | I(userId, revokedAt); partial U on the active combination |
| user_department | userId FK, departmentId FK, position (MEMBER, MANAGER), isPrimary, validFrom, validTo? | U(userId, departmentId, validFrom); one active primary per user (partial U) |

Exact column names in the four Better Auth tables follow the library's generated schema.

### Patient

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| patient | uhid, givenName, familyName?, sex, dateOfBirth?, dobEstimated, mobile?, noMobileReason?, email?, address fields?, status (ACTIVE, TEMPORARY, INACTIVE, MERGED, DECEASED), allergyStatus (NOT_ASKED, NONE_KNOWN, RECORDED), mergedIntoId? FK, registeredBranchId FK | U(uhid); I(mobile); trigram I on full name; I(dateOfBirth); I(mergedIntoId); mergedIntoId set exactly when status is MERGED; never self |
| patient_identifier | patientId FK, type (ABHA, EXTERNAL_MRN, OTHER), value, issuer (default ''), isActive | partial U(type, issuer, value) where active; I(patientId) |
| patient_contact | patientId FK, relationship, name, phone, isGuardian, isEmergency | I(patientId) |
| patient_history | patientId FK, changedAt, changedById, changedFields, previousValues json, reason? | I(patientId, changedAt). Append-only |
| patient_merge | sourceId FK, survivorId FK, status (REQUESTED, APPROVED, REJECTED, REVERSED), reason, requestedById, approvedById?, approvedAt?, reversedById?, reversedAt? | source differs from survivor; approver differs from requester; partial U(sourceId) where approved |
| patient_consent | patientId FK, purpose, noticeVersion, status (GIVEN, DECLINED, WITHDRAWN, UNAVAILABLE), givenBy?, contactId? FK, note?, recordedById, recordedAt, branchId | I(patientId, purpose, recordedAt). Append-only |

| patient_allergy | patientId FK, substance, reaction?, severity?, status (ACTIVE, RESOLVED, ENTERED_IN_ERROR), verifiedById?, verifiedAt?, recordedById | I(patientId, status) |
| patient_condition | patientId FK, description, status (ACTIVE, RESOLVED, ENTERED_IN_ERROR), sinceDate?, verifiedById?, recordedById | I(patientId, status). Relevant history as reported |
| patient_coverage | patientId FK, payerName, tpaName?, policyNumber, memberId?, relationshipToHolder, validFrom?, validTo?, isActive | I(patientId, isActive); validTo not before validFrom |

An empty allergy list never means "no allergies": only `allergyStatus = NONE_KNOWN` does.
Entries recorded at reception are unverified until a clinician confirms them.

The UHID lives only on `patient`; `patient_identifier` holds other systems' numbers.

### Appointment, visit, encounter

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| appointment | number, patientId FK, branchId, departmentId, providerId?, serviceId?, scheduledStart, scheduledEnd, status (BOOKED shown as Scheduled, CONFIRMED, CHECKED_IN, IN_PROGRESS, COMPLETED, CANCELLED, NO_SHOW), cancelReason?, reason?, followUpOfId?, requestKey? | U(number); FK(departmentId, branchId); end after start; I(branchId, departmentId, scheduledStart); I(patientId, scheduledStart); no overlapping active slot per provider or patient (exclusion constraints); U(requestKey) |
| visit | visitNumber, patientId FK, branchId FK, type (OUTPATIENT, INPATIENT, EMERGENCY), status (OPEN, CLOSED, CANCELLED), appointmentId? FK, departmentId?, providerId?, walkIn, startedAt, endedAt? | U(visitNumber); U(appointmentId); U(id, patientId, branchId); I(patientId, startedAt); I(branchId, status) |
| encounter | encounterNumber, visitId, patientId, branchId, departmentId, providerId?, status (PLANNED, IN_PROGRESS, COMPLETED, CANCELLED), startedAt, endedAt? | U(encounterNumber); FK(visitId, patientId, branchId); FK(departmentId, branchId); U(id, visitId); I(visitId); I(departmentId, startedAt) |

| queue_entry | visitId, patientId, branchId, departmentId, providerId?, appointmentId?, locationId?, queueDate, tokenNumber, tokenPrefix, encounterId?, priority, prioritySetById?, status (WAITING, CALLED, IN_SERVICE, ON_HOLD, DONE, CANCELLED; SKIPPED and LEFT unused), calledAt?, completedAt? | U(branchId, departmentId, queueDate, tokenNumber); FK(visitId, patientId, branchId); I(departmentId, queueDate, status) |

Added in step 2g: `doctor_schedule` (one session per weekday row, with break and slot length),
`doctor_leave`, `queue_setting` (token prefix and first number per department), and the append-only
`appointment_event` and `encounter_event`. A closed encounter cannot be changed (trigger).

### Work and routing

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| service_request | number, patientId, branchId, visitId?, encounterId?, serviceId FK, sourceDepartmentId, requestedById, priority, status (ROUTED, UNROUTED, COMPLETED, CANCELLED), routingRuleId?, idempotencyKey | U(number); U(idempotencyKey); I(status); I(patientId, createdAt) |
| work_item_document | workItemId FK, documentType, isMandatory, satisfiedById?, satisfiedAt?, note? | U(workItemId, documentType). Checklist only; no file storage in Phase 2 |
| work_item | requestId? FK, stepKey?, number, patientId, branchId, visitId?, encounterId?, serviceId FK, sourceDepartmentId, destinationDepartmentId, serviceDepartmentId? FK, requestedById, pendingOn (DEPARTMENT, ROLE, USER, DEPENDENCY, PATIENT, EXTERNAL, NONE), pendingRoleId?, assignedUserId?, assignedTeamId?, priority (ROUTINE, URGENT, EMERGENCY), status, dueAt?, acceptedAt?, completedAt?, completedById?, outcome?, completionNote?, rejectionReason?, cancelReason? | U(number); U(requestId, stepKey); composite FKs to patient, visit, encounter and both departments; I(destinationDepartmentId, status, priority, dueAt); I(assignedUserId, status); I(patientId, createdAt); I(encounterId); completion fields set exactly when COMPLETED; rejectionReason required when REJECTED; assigned team belongs to the destination department |
| work_item_dependency | workItemId FK, dependsOnId FK, type (MUST_COMPLETE) | U(workItemId, dependsOnId); never self; cycle check in service |
| work_item_event | workItemId FK, occurredAt, actorId, type, fromStatus?, toStatus?, details json? | I(workItemId, occurredAt). Append-only |
| outbox_event | name, payload json (IDs only), occurredAt, processedAt?, attempts, lastError? | partial I(occurredAt) where unprocessed |

### Audit

| Table | Fields | Constraints and indexes |
| --- | --- | --- |
| audit_log | occurredAt, actorId?, sessionId?, action, outcome (SUCCESS, DENIED, FAILED), entityType, entityId?, patientId?, branchId?, ipAddress?, requestId, metadata json? | I(entityType, entityId, occurredAt); I(patientId, occurredAt); I(actorId, occurredAt). Append-only by trigger and grants |

| emergency_access | userId FK, patientId FK, branchId, reason, startedAt, expiresAt, endedAt?, reviewedById?, reviewedAt?, reviewOutcome? (JUSTIFIED, NOT_JUSTIFIED), reviewNote? | I(patientId); I(reviewedAt, startedAt); reviewer differs from user; expiresAt after startedAt |

`work_item_event` is the business history of a task; `audit_log` is the security record.

## 5. Patient identity

| ID | Example format (illustrative) | Rule |
| --- | --- | --- |
| Patient ID (UHID) | `HSP-000125`: prefix and sequence, at least 6 digits, as in the handoff | Assigned once; never changed or reused |
| Visit ID | `V26-0000042` | New for every visit |
| Encounter ID | `E26-0000107` | New for every clinical encounter |

Numbers come from PostgreSQL sequences, so simultaneous desks cannot collide. Gaps are normal.
The handoff format has no check digit, so screens show name and age beside the ID to catch typing
errors.

**Returning patients:** registration starts with a search; "new patient" is offered only after it.

**Duplicate detection:** exact identifier match, then same mobile, then similar name
(`pg_trgm`) with same or near date of birth. Candidates are shown with the reason. Creating
anyway requires a reason, which is audited. Nothing merges automatically. A per-mobile
transaction lock stops two desks creating the same person at the same moment.

**Merging (recommended: link, do not move):**

1. A user with merge-request permission picks source and survivor and gives a reason.
2. A different user with merge-approval permission reviews them side by side and approves.
3. The source becomes MERGED with `mergedIntoId` set. Its visits and records are **not**
   rewritten, so signed records stay intact and the merge can be reversed.
4. The patient service resolves any old ID to the survivor and reads across the whole group.
   New activity can only be created against the survivor.


Approval is refused while the source has an open visit or unfinished work item.
Earlier merges into the source are re-pointed to the final survivor, so chains never exceed
one step. Modules store `patientId` only and never copy demographics.

## 6. Routing engine foundation

**Routing a request**, in one transaction with whatever created it:

1. Save the `service_request`.
2. Find the most specific active `routing_rule` for the service and branch. Without one, there is
   a single step: the requested service itself.
3. Drop steps whose condition does not apply.
4. For each step, pick the performing department from active `service_department` rows: matching
   visit type and priority, most specific, then lowest `rank`. The department and its module must
   be active.
5. Create one work item per step, with its team, document checklist and dependencies, then write
   the event, audit and outbox rows.
6. If any mandatory step has no department, the request is saved as **UNROUTED**, no tasks are
   created, and it is shown to an administrator to fix. Nothing is dropped or guessed.

The idempotency key makes a double-clicked order produce one request and one set of tasks. A
work item with an unsatisfied mandatory document cannot be completed. A request is COMPLETED
when all its mandatory items are.

Routing is within one branch; referrals between branches are a later feature.

**Work item status flow**

```mermaid
stateDiagram-v2
  [*] --> BLOCKED : has unmet dependency
  [*] --> PENDING
  BLOCKED --> PENDING : dependencies completed
  PENDING --> ACCEPTED
  PENDING --> REJECTED
  ACCEPTED --> IN_PROGRESS
  IN_PROGRESS --> ON_HOLD
  ON_HOLD --> IN_PROGRESS
  IN_PROGRESS --> COMPLETED
  BLOCKED --> CANCELLED
  PENDING --> CANCELLED
  ACCEPTED --> CANCELLED
  IN_PROGRESS --> CANCELLED
  ON_HOLD --> CANCELLED
```

A rejected item returns to the requester with a reason; re-sending creates a new item. If a
dependency is cancelled, the dependent item stays BLOCKED and is flagged for a person to decide.
Overdue is calculated from `dueAt`, not stored as a status.

## 7. Emergency ("break-glass") access

For a clinician who must see a patient outside their normal scope in an emergency.

1. The user picks the patient and types a reason. Access starts at once, without waiting.
2. It is **read-only**, covers that one patient, and expires after 4 hours (proposed).
3. Every view under it is audited and marked. The Hospital Admin is notified.
4. A reviewer, never the user themselves, records whether it was justified. Unreviewed entries
   stay on a list.

It does not grant write access, export or merge, and is not available to patients or
non-clinical roles.

## 8. Signed clinical records (pattern for Phase 4)

No clinical tables are created in Phase 2. When they are, every clinical document follows:

- `clinical_record` (patient, visit, encounter, type) with numbered `clinical_record_version` rows.
- A draft version may be edited by its author. Signing records signer, time and content hash.
- Signed versions are immutable, enforced by database trigger.
- A correction is a new version with a reason (amendment or addendum); earlier versions remain visible.
