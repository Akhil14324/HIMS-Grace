# Step 2h design: service requests and department routing

**Status: approved on 2026-12-26 with every recommendation (H1-H7), and built the same day.**
What differs from this design is listed in [PROGRESS.md](PROGRESS.md). Based on
[PHASE_2_PLAN.md](PHASE_2_PLAN.md), [PHASE_2_DATA_MODEL.md](PHASE_2_DATA_MODEL.md) section 6 and
handoff section 5. Fictional data only.

## 1. What it does

A member of staff asks for a **service** (a blood count, a chest X-ray, a theatre booking). HIMS
reads the branch's configuration, creates one trackable **task** per step in the department that
performs it, and follows each task to completion or refusal. A request is never silently lost.

## 2. Scope

| In 2h | Not in 2h |
| --- | --- |
| Raising, routing, the task life cycle, history, audit, tests | Screens to configure services, routing rules and teams (Phase 3) |
| Small working screens (section 7; decision H1) | Department queue dashboard with filters and workload (Phase 3) |
| Re-routing an unrouted request | Messaging between departments, notifications (Phase 3) |
| | Orders, results, specimens, prescriptions, billing (Phases 4 to 7) |
| | Referrals between branches; file uploads (documents are a checklist only) |

## 3. Data

The tables, constraints and number sequences already exist: `service`, `service_department`,
`routing_rule`, `routing_rule_step`, `service_document_requirement`, `service_request`, `work_item`,
`work_item_dependency`, `work_item_document`, `work_item_event`, `outbox_event`.

**Expected schema change: none.** If one turns out to be needed, it comes back for approval first.

| Number | Format |
| --- | --- |
| Service request | `SR26-0000001` |
| Task | `T26-0000001` |

## 4. Routing

One database transaction:

1. Check permission, that the patient is not merged or closed, and that visit and encounter belong
   to the patient and branch. A service with `requiresEncounter` needs one.
2. A repeated submission (same idempotency key) returns the first request.
3. Choose the most specific active rule for the service and branch: visit type and priority matches
   first, then the newest. No rule means one step, the requested service itself.
4. Drop steps whose condition fails. `IF_INSURED` means an active coverage valid today. A dependency
   on a dropped step is removed.
5. For each step choose the department: active `service_department` rows matching visit type and
   priority, most specific, then lowest rank. The department and its module must be switched on.
6. A **mandatory** step without a department saves the request as **UNROUTED** with no tasks. An
   optional one is skipped, and the skip is recorded (decision H5).
7. Create the tasks, documents, dependencies (refusing cycles), first history event, audit entry and
   outbox row. Due time is the step's `dueWithinMinutes`, else the service's turnaround.

**Unrouted requests** appear on a list. After fixing the configuration, a Hospital Admin presses
**Route again**. That needs routing configuration update, which only administrators hold.

**Source department** (required by the table): the encounter's department; otherwise the requester's
primary department; otherwise the requester chooses one they may act for (decision H4).

## 5. Task life cycle

```mermaid
stateDiagram-v2
  [*] --> BLOCKED : waits for another task
  [*] --> PENDING
  BLOCKED --> PENDING : those tasks completed
  PENDING --> ACCEPTED
  PENDING --> REJECTED : reason required
  ACCEPTED --> IN_PROGRESS
  IN_PROGRESS --> ON_HOLD : reason required
  ON_HOLD --> IN_PROGRESS
  IN_PROGRESS --> COMPLETED : mandatory documents ticked
  BLOCKED --> CANCELLED
  PENDING --> CANCELLED
  ACCEPTED --> CANCELLED
  IN_PROGRESS --> CANCELLED
  ON_HOLD --> CANCELLED
```

| Rule | Behaviour |
| --- | --- |
| Completion | Records who, when, outcome and note |
| Rejection | The task goes back to the requester with the reason; asking again is a new request |
| Cancelled prerequisite | The waiting task stays BLOCKED and is flagged for a person to decide |
| Request status | COMPLETED when every mandatory task is; CANCELLED when every task is cancelled; otherwise ROUTED, showing any rejection |
| Overdue | Calculated from the due time, not stored |
| Simultaneous edits | Each change checks the task's version; the second person is told to reload |
| Closing a visit | Allowed with tasks open: results often arrive later |

## 6. Who may do what

No change to the approved role matrix; the existing `work-item` and `catalogue` permissions are used.

| Action | Who | Permission |
| --- | --- | --- |
| Raise a request | Doctor, Nurse, Reception, Insurance Executive, Department Manager; clinical roles only for a patient under their care | work-item create |
| Accept, reject, start, hold, complete | The destination department | work-item update |
| Assign to someone else | Department Manager | work-item approve |
| Cancel before work starts | The requesting person or department (decision H3) | work-item update |
| Cancel work already started | Manager of the destination department | work-item approve |
| Route again | Hospital Admin | catalogue update |
| Read | As today: own and department's requests and tasks; Hospital Admin reads the hospital's | work-item read |

The Super Admin sees no tasks. Emergency access never opens work lists.

**Access to patients.** An unfinished or recently completed task already puts the patient "under the
care" of the destination department. So raising a request **grants that department access** to the
record. That is why routing comes only from configuration: the requester cannot pick the department.
Tasks untouched for 90 days stop counting.

Reception cannot change tasks (read and create only), so it cannot cancel its own request (H3).

Audit entries and history events hold IDs and status names. Typed reasons and notes stay on the task.

## 7. Screens (decision H1)

| Where | What |
| --- | --- |
| Encounter page | **Request a service**: service, priority; then each task's status and due time |
| My Work | My department's tasks with accept, reject, start, hold, complete; requests I raised |
| Patient record | The patient's requests and tasks, limited to what the viewer may see |
| Administration | Unrouted requests with **Route again** |

## 8. Code

`src/modules/work` gains `policy.ts` (status rules and rule choice, pure), `routing.ts`,
`service.ts`, `repository.ts`, `actions.ts` and components. Other modules call only `service.ts`.
No department code or name appears in the logic.

## 9. Tests

| Layer | Cases |
| --- | --- |
| Unit | Every allowed and refused status change; rule and department choice |
| Database | One request to several tasks; priority between rules; switched-off department or module; unrouted and re-routed; double submission; insured and uninsured; documents; dependencies and cycles; history cannot be edited; two people changing one task |
| Permission | Each role's allowed and refused actions; another department cannot act or see; no care relationship, no request |
| Browser | Doctor raises a theatre booking; Anaesthesia completes the assessment; the theatre task opens |

Then a short hand check by the owner.

## 10. Limits to know before approving

- Production bootstrap loads no departments' routing and no services. A hosted copy can route nothing
  until configuration exists, and its screens are Phase 3. Local demo data has five services and the
  theatre-booking rule.
- Outbox rows are written but nothing reads them until notifications exist.
- A lab or X-ray task records that the work was done, not the result (Phase 6).

## 11. Decisions needed

| # | Question | Recommendation |
| --- | --- | --- |
| H1 | Include the small screens in section 7, or services and tests only as the original plan said? | Include them, so it can be checked by hand |
| H2 | Who may request a service: as in the matrix, including Reception? | Keep the matrix |
| H3 | May the requester cancel before work starts? Reception would still need a Manager or the destination to refuse it | Yes, for roles that already have update; no matrix change |
| H4 | A requester with no department: choose one, or refuse? | Choose from active departments in their branch |
| H5 | An optional step with no department: skip it, or hold the whole request? | Skip it and show that it was skipped |
| H6 | When a task is rejected, is a new request enough, or should it be re-sendable in one click? | A new request |
| H7 | Keep the five demo services for the local check? | Yes; hospital management supplies the real catalogue |
