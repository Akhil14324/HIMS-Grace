-- An emergency access entry is evidence. What was done can never be rewritten; it can only be
-- ended once and reviewed once. Applies to every login, the owner included.
CREATE FUNCTION guard_emergency_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'emergency_access entries cannot be removed';
  END IF;
  IF (NEW."id", NEW."userId", NEW."patientId", NEW."branchId", NEW."reason", NEW."startedAt", NEW."expiresAt")
     IS DISTINCT FROM
     (OLD."id", OLD."userId", OLD."patientId", OLD."branchId", OLD."reason", OLD."startedAt", OLD."expiresAt") THEN
    RAISE EXCEPTION 'emergency_access: the original entry cannot be changed';
  END IF;
  IF OLD."endedAt" IS NOT NULL AND NEW."endedAt" IS DISTINCT FROM OLD."endedAt" THEN
    RAISE EXCEPTION 'emergency_access: an ended entry cannot be reopened';
  END IF;
  IF OLD."reviewedAt" IS NOT NULL AND
     (NEW."reviewedAt", NEW."reviewedById", NEW."reviewOutcome", NEW."reviewNote")
     IS DISTINCT FROM
     (OLD."reviewedAt", OLD."reviewedById", OLD."reviewOutcome", OLD."reviewNote") THEN
    RAISE EXCEPTION 'emergency_access: a review cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER emergency_access_guard BEFORE UPDATE OR DELETE ON "emergency_access"
  FOR EACH ROW EXECUTE FUNCTION guard_emergency_access();
CREATE TRIGGER emergency_access_no_truncate BEFORE TRUNCATE ON "emergency_access"
  FOR EACH STATEMENT EXECUTE FUNCTION guard_emergency_access();
