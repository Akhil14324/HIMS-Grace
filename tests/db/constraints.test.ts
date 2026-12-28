import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Connects as the schema owner; the application user is tested separately below. */
let owner: Client;

beforeAll(async () => {
  owner = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await owner.connect();
});
afterAll(() => owner.end());

// Every test is rolled back.
beforeEach(() => owner.query("BEGIN"));
afterEach(() => owner.query("ROLLBACK"));

const one = async (sql: string, values: unknown[] = []) => (await owner.query(sql, values)).rows[0];

async function insert(table: string, values: Record<string, unknown>) {
  const row = { id: randomUUID(), ...values };
  const columns = Object.keys(row);
  await owner.query(
    `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
  return row.id;
}

const now = new Date();
const patient = (uhid: string) => one(`SELECT id, "registeredBranchId" AS "branchId" FROM patient WHERE uhid = $1`, [uhid]);
const department = (branchId: string, code: string) =>
  one(`SELECT id FROM department WHERE "branchId" = $1 AND code = $2`, [branchId, code]);
const otherBranch = (branchId: string) =>
  one(`SELECT b.id FROM branch b JOIN hospital h ON h.id = b."hospitalId"
       WHERE b.id <> $1 AND h.code NOT LIKE 'T-%' LIMIT 1`, [branchId]); // Skip test hospitals.
const visit = (patientId: string, branchId: string) =>
  insert("visit", { visitNumber: randomUUID(), patientId, branchId, type: "OUTPATIENT", updatedAt: now });

describe("seed", () => {
  it("holds 45 modules, 9 capabilities and 8 patients, without duplicates", async () => {
    expect(await one(`SELECT count(*) FILTER (WHERE NOT "isCore")::int AS modules, count(*) FILTER (WHERE "isCore")::int AS core FROM module`))
      .toEqual({ modules: 45, core: 9 });
    expect(await one(`SELECT count(*)::int AS n, count(DISTINCT uhid)::int AS ids FROM patient
       WHERE uhid BETWEEN 'HSP-000101' AND 'HSP-000108'` /* Tests register more. */)).toEqual({ n: 8, ids: 8 });
  });
});

describe("departments", () => {
  it("has all 100 of the catalogue in every branch, 10 of them in use", async () => {
    const catalogue = [...readFileSync("docs/DEPARTMENT_CATALOGUE.md", "utf8").matchAll(/^\| \d+ \| (.+?) \|\r?$/gm)]
      .map((m) => m[1])
      .sort();
    expect(catalogue).toHaveLength(100);

    const { rows } = await owner.query(
      `SELECT array_agg(name) AS names, count(*) FILTER (WHERE "isActive")::int AS active FROM department
       WHERE "branchId" IN (SELECT b.id FROM branch b JOIN hospital h ON h.id = b."hospitalId" WHERE h.code NOT LIKE 'T-%') -- not test hospitals
       GROUP BY "branchId"`,
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect([...row.names].sort()).toEqual(catalogue);
      expect(row.active).toBe(10);
    }
  });
});

describe("hand-written database objects", () => {
  const names = async (sql: string) => (await owner.query(sql)).rows.map((r) => r.name as string);

  it("has its indexes, including the duplicate-refusing and similar-name ones", async () => {
    const found = await names(`SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public'`);
    expect(found).toEqual(expect.arrayContaining([
      "patient_full_name_trgm_idx", "service_department_rule_key", "user_role_active_key",
      "user_department_primary_key", "patient_identifier_active_key", "patient_merge_approved_key",
    ]));
  });

  it("protects the six append-only tables against update, delete and truncate", async () => {
    const found = await names(`SELECT tgname AS name FROM pg_trigger WHERE NOT tgisinternal`);
    for (const table of ["audit_log", "patient_history", "patient_consent", "work_item_event", "appointment_event", "encounter_event"]) {
      expect(found).toContain(`${table}_append_only`);
      expect(found).toContain(`${table}_no_truncate`);
    }
  });

  it("refuses two things at once in one place: bookings, beds, theatres, rooms and prices", async () => {
    const found = await names(`SELECT conname AS name FROM pg_constraint WHERE contype = 'x'`);
    expect(found.sort()).toEqual([
      "account_payer_no_overlap", "appointment_no_patient_overlap", "appointment_no_provider_overlap", "bed_stay_one_bed", "bed_stay_one_patient",
      "doctor_fee_no_overlap", "imaging_study_no_overlap", "leave_request_no_overlap", "price_no_overlap", "roster_entry_no_overlap", "surgery_booking_no_overlap",
    ]);
  });

  it("refuses a second identical routing entry even where values are empty", async () => {
    await expect(
      owner.query(
        `INSERT INTO service_department (id, "serviceId", "branchId", "departmentId", "effectiveFrom", "updatedAt")
         SELECT gen_random_uuid(), "serviceId", "branchId", "departmentId", "effectiveFrom", now() FROM service_department LIMIT 1`,
      ),
    ).rejects.toThrow(/service_department_rule_key/);
  });
});

describe("patients and branches stay consistent", () => {
  it("refuses an encounter that names another patient than its visit", async () => {
    const a = await patient("HSP-000101");
    const b = await patient("HSP-000102");
    const visitId = await visit(a.id, a.branchId);
    const { id: departmentId } = await department(a.branchId, "GENMED");
    await expect(
      insert("encounter", { encounterNumber: "E-T1", visitId, patientId: b.id, branchId: a.branchId, departmentId, updatedAt: now }),
    ).rejects.toThrow(/foreign key/);
  });

  it("refuses a department from another branch", async () => {
    const a = await patient("HSP-000101");
    const visitId = await visit(a.id, a.branchId);
    const { id: departmentId } = await department((await otherBranch(a.branchId)).id, "GENMED");
    await expect(
      insert("encounter", { encounterNumber: "E-T2", visitId, patientId: a.id, branchId: a.branchId, departmentId, updatedAt: now }),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("patient identity", () => {
  it("refuses a reused Patient ID", async () => {
    const a = await patient("HSP-000101");
    await expect(
      insert("patient", { uhid: "HSP-000101", givenName: "Test", registeredBranchId: a.branchId, updatedAt: now }),
    ).rejects.toThrow(/patient_uhid_key/);
  });

  it("requires a target when a patient is marked merged", async () => {
    await expect(owner.query(`UPDATE patient SET status = 'MERGED' WHERE uhid = 'HSP-000101'`))
      .rejects.toThrow(/patient_merged_has_target/);
  });
});

describe("work items", () => {
  async function workItem(extra: Record<string, unknown>) {
    const a = await patient("HSP-000101");
    const user = await insert("user", { name: "Test", email: "test@example.invalid", employeeId: "T-1", updatedAt: now });
    const { id: departmentId } = await department(a.branchId, "LAB");
    const { id: serviceId } = await one(`SELECT id FROM service WHERE code = 'LAB-CBC'`);
    return insert("work_item", {
      number: randomUUID(), patientId: a.id, branchId: a.branchId, serviceId,
      sourceDepartmentId: departmentId, destinationDepartmentId: departmentId,
      requestedById: user, updatedAt: now, ...extra,
    });
  }

  it("accepts a plain pending item", async () => {
    await expect(workItem({})).resolves.toBeTruthy();
  });

  it("cannot be completed without saying who and when", async () => {
    await expect(workItem({ status: "COMPLETED" })).rejects.toThrow(/work_item_completion_fields/);
  });

  it("needs a reason to be rejected", async () => {
    await expect(workItem({ status: "REJECTED" })).rejects.toThrow(/work_item_rejection_reason/);
  });
});

describe("append-only records", () => {
  const audit = () => insert("audit_log", { action: "test", outcome: "SUCCESS", entityType: "test", requestId: "test" });

  it.each(["UPDATE audit_log SET action = 'x'", "DELETE FROM audit_log", "TRUNCATE audit_log"])(
    "refuses, even for the owner: %s",
    async (sql) => {
      await audit();
      await expect(owner.query(sql)).rejects.toThrow(/append-only/);
    },
  );
});

describe("application user", () => {
  let app: Client;
  beforeAll(async () => {
    app = new Client({ connectionString: process.env.TEST_APP_DATABASE_URL });
    await app.connect();
  });
  afterAll(() => app.end());

  it("can read", async () => {
    await expect(app.query("SELECT count(*) FROM patient")).resolves.toBeTruthy();
  });

  it.each([
    "DELETE FROM patient",
    "UPDATE audit_log SET action = 'x'",
    "DELETE FROM audit_log",
    "CREATE TABLE intruder (id int)",
    "SELECT * FROM _prisma_migrations",
    "TRUNCATE audit_log",
    "ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only",
    "DROP TRIGGER audit_log_append_only ON audit_log",
    "SET session_replication_role = replica",
  ])("is refused: %s", async (sql) => {
    await expect(app.query(sql)).rejects.toThrow(/permission denied|must be owner/);
  });
});
