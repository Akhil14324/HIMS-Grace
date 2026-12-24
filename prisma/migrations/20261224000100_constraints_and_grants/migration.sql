-- Hand-written rules that Prisma cannot express. See docs/PHASE_2_DATA_MODEL.md.
-- The role "hims_app" must exist before this runs (scripts/setup-local-db.ps1 creates it).

-- ───── Extensions ─────
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ───── Sequences for human-readable numbers (gaps are normal) ─────
CREATE SEQUENCE patient_uhid_seq;
CREATE SEQUENCE visit_number_seq;
CREATE SEQUENCE encounter_number_seq;
CREATE SEQUENCE appointment_number_seq;
CREATE SEQUENCE service_request_number_seq;
CREATE SEQUENCE work_item_number_seq;

-- ───── Indexes ─────
-- "Nulls not distinct": two empty values count as the same, so duplicates are refused.
DROP INDEX "service_department_rule_key";
CREATE UNIQUE INDEX "service_department_rule_key" ON "service_department"
  ("serviceId", "branchId", "departmentId", "visitType", "priority", "effectiveFrom") NULLS NOT DISTINCT;

DROP INDEX "user_role_active_key";
CREATE UNIQUE INDEX "user_role_active_key" ON "user_role"
  ("userId", "roleId", "hospitalId", "branchId", "departmentId") NULLS NOT DISTINCT
  WHERE ("revokedAt" IS NULL);

-- Similar-name search for duplicate detection.
CREATE INDEX "patient_full_name_trgm_idx" ON "patient"
  USING gin ((lower("givenName" || ' ' || coalesce("familyName", ''))) gin_trgm_ops);

-- ───── Rules on single rows ─────
ALTER TABLE "department" ADD CONSTRAINT "department_not_own_parent" CHECK ("parentId" <> "id");
ALTER TABLE "location" ADD CONSTRAINT "location_not_own_parent" CHECK ("parentId" <> "id");

ALTER TABLE "service_department" ADD CONSTRAINT "service_department_period"
  CHECK ("effectiveTo" > "effectiveFrom");
ALTER TABLE "routing_rule" ADD CONSTRAINT "routing_rule_period"
  CHECK ("effectiveTo" > "effectiveFrom");

ALTER TABLE "patient" ADD CONSTRAINT "patient_merged_has_target"
  CHECK (("status" = 'MERGED') = ("mergedIntoId" IS NOT NULL));
ALTER TABLE "patient" ADD CONSTRAINT "patient_not_merged_into_self" CHECK ("mergedIntoId" <> "id");

ALTER TABLE "patient_merge" ADD CONSTRAINT "patient_merge_two_patients" CHECK ("sourceId" <> "survivorId");
ALTER TABLE "patient_merge" ADD CONSTRAINT "patient_merge_second_person"
  CHECK ("approvedById" <> "requestedById");
ALTER TABLE "patient_merge" ADD CONSTRAINT "patient_merge_approval_recorded"
  CHECK ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL));

ALTER TABLE "patient_coverage" ADD CONSTRAINT "patient_coverage_period" CHECK ("validTo" >= "validFrom");
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_period" CHECK ("scheduledEnd" > "scheduledStart");
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_no_provider_overlap"
  EXCLUDE USING gist ("providerId" WITH =, tstzrange("scheduledStart", "scheduledEnd") WITH &&)
  WHERE ("providerId" IS NOT NULL AND "status" IN ('BOOKED', 'CHECKED_IN'));

-- A composite key is only checked when every column is set, so an encounter needs its visit.
ALTER TABLE "service_request" ADD CONSTRAINT "service_request_encounter_needs_visit"
  CHECK ("encounterId" IS NULL OR "visitId" IS NOT NULL);
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_encounter_needs_visit"
  CHECK ("encounterId" IS NULL OR "visitId" IS NOT NULL);

ALTER TABLE "work_item" ADD CONSTRAINT "work_item_completion_fields" CHECK (
  ("status" = 'COMPLETED') = ("completedAt" IS NOT NULL)
  AND ("status" = 'COMPLETED') = ("completedById" IS NOT NULL)
);
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_rejection_reason"
  CHECK ("status" <> 'REJECTED' OR length(trim(coalesce("rejectionReason", ''))) > 0);
ALTER TABLE "work_item_dependency" ADD CONSTRAINT "work_item_dependency_not_self"
  CHECK ("workItemId" <> "dependsOnId");

ALTER TABLE "emergency_access" ADD CONSTRAINT "emergency_access_period" CHECK ("expiresAt" > "startedAt");
ALTER TABLE "emergency_access" ADD CONSTRAINT "emergency_access_independent_review"
  CHECK ("reviewedById" <> "userId");

-- ───── Append-only tables ─────
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table "%" is append-only', TG_TABLE_NAME;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log', 'patient_history', 'patient_consent', 'work_item_event'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t || '_no_truncate', t);
  END LOOP;
END;
$$;

-- ───── What the application user may do ─────
-- No schema changes. No deletes, except rows the sign-in library and role editing remove.
GRANT USAGE ON SCHEMA public TO hims_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO hims_app;
GRANT DELETE ON "session", "account", "verification", "two_factor", "role_permission" TO hims_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO hims_app;
REVOKE UPDATE ON "audit_log", "patient_history", "patient_consent", "work_item_event" FROM hims_app;
-- Prisma's own table is absent when migrations are replayed on the shadow database.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON "_prisma_migrations" FROM hims_app;
  END IF;
END;
$$;

-- Tables added by later migrations. Append-only ones must revoke UPDATE themselves.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO hims_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO hims_app;
