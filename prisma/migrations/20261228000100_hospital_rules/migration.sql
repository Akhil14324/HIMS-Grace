-- Hand-written rules for prices, billing, stock, beds and clinical records. Prisma cannot express them.

-- ───── Prices: one value at a time ─────
ALTER TABLE "price" ADD CONSTRAINT "price_one_thing" CHECK (("serviceId" IS NULL) <> ("packageId" IS NULL));
ALTER TABLE "price" ADD CONSTRAINT "price_values" CHECK ("amount" >= 0 AND ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom"));
ALTER TABLE "price" ADD CONSTRAINT "price_no_overlap" EXCLUDE USING gist (
  "priceListId" WITH =, (coalesce("serviceId", "packageId")) WITH =,
  (coalesce("branchId", '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
  tstzrange("effectiveFrom", "effectiveTo") WITH &&);
ALTER TABLE "doctor_fee" ADD CONSTRAINT "doctor_fee_values" CHECK (
  "amount" >= 0 AND "sharePercent" BETWEEN 0 AND 100 AND ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom"));
ALTER TABLE "doctor_fee" ADD CONSTRAINT "doctor_fee_no_overlap" EXCLUDE USING gist (
  "doctorId" WITH =, "branchId" WITH =, "priceListId" WITH =, "kind" WITH =,
  tstzrange("effectiveFrom", "effectiveTo") WITH &&);
ALTER TABLE "payer" ADD CONSTRAINT "payer_percentages" CHECK ("discountPercent" BETWEEN 0 AND 100 AND "payerSharePercent" BETWEEN 0 AND 100);
ALTER TABLE "account_payer" ADD CONSTRAINT "account_payer_no_overlap" EXCLUDE USING gist (
  "accountId" WITH =, tstzrange("effectiveFrom", "effectiveTo") WITH &&);
ALTER TABLE "package_item" ADD CONSTRAINT "package_item_one_thing" CHECK (num_nonnulls("serviceId", "itemId", "heading") = 1);

-- ───── Money ─────
ALTER TABLE "patient_account" ADD CONSTRAINT "patient_account_whose" CHECK (
  ("visitId" IS NOT NULL AND "patientId" IS NOT NULL) OR ("visitId" IS NULL AND ("patientId" IS NOT NULL OR "customerName" IS NOT NULL)));
ALTER TABLE "charge" ADD CONSTRAINT "charge_adds_up" CHECK (
  "total" = "patientAmount" + "payerAmount"
  AND "total" = round("quantity" * "unitPrice", 2) - "discountAmount" - "coveredAmount" + CASE WHEN "taxIncluded" THEN 0 ELSE "taxAmount" END);
ALTER TABLE "charge" ADD CONSTRAINT "charge_reversal_needs_reason" CHECK ("reversesId" IS NULL OR length(trim(coalesce("reason", ''))) > 0);
ALTER TABLE "charge" ADD CONSTRAINT "charge_sign" CHECK (
  "quantity" <> 0 AND ("reversesId" IS NOT NULL OR "kind" = 'CONCESSION' OR "total" >= 0));
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_positive" CHECK ("amount" > 0);
ALTER TABLE "payment" ADD CONSTRAINT "payment_positive" CHECK ("amount" > 0);
ALTER TABLE "payment" ADD CONSTRAINT "payment_refund_approved" CHECK ("kind" <> 'REFUND' OR "approvalId" IS NOT NULL);
ALTER TABLE "payment" ADD CONSTRAINT "payment_reference" CHECK ("mode" = 'CASH' OR length(trim(coalesce("reference", ''))) > 0);
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_positive" CHECK ("amount" > 0);
ALTER TABLE "cash_entry" ADD CONSTRAINT "cash_entry_positive" CHECK ("amount" > 0);
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_second_person" CHECK ("decidedById" <> "requestedById");
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_decision" CHECK (
  "amount" >= 0 AND ("status" NOT IN ('APPROVED', 'REFUSED', 'USED') OR ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL)));
ALTER TABLE "approval_limit" ADD CONSTRAINT "approval_limit_values" CHECK (
  coalesce("maxPercent", 0) BETWEEN 0 AND 100 AND coalesce("maxAmount", 0) >= 0);
ALTER TABLE "cashier_session" ADD CONSTRAINT "cashier_session_closed" CHECK (
  "openingCash" >= 0 AND (("closedAt" IS NULL) = ("countedCash" IS NULL)) AND (("closedAt" IS NULL) = ("expectedCash" IS NULL)));
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_positive" CHECK ("nextNumber" > 0);

-- These three lock rows the application login may not update, so they run as the owner.
-- A charge may be reversed in parts, never by more than it was, and only within its account.
CREATE FUNCTION check_charge_reversal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE original "charge"%ROWTYPE; q numeric; t numeric;
BEGIN
  IF NEW."reversesId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO original FROM "charge" WHERE "id" = NEW."reversesId" FOR UPDATE;
  IF original."reversesId" IS NOT NULL THEN RAISE EXCEPTION 'charge: a reversal cannot be reversed'; END IF;
  IF original."accountId" <> NEW."accountId" THEN RAISE EXCEPTION 'charge: a reversal belongs to the same account'; END IF;
  SELECT coalesce(sum("quantity"), 0) + NEW."quantity", coalesce(sum("total"), 0) + NEW."total" INTO q, t
    FROM "charge" WHERE "reversesId" = NEW."reversesId";
  IF sign(NEW."quantity") = sign(original."quantity") OR abs(q) > abs(original."quantity") OR abs(t) > abs(original."total") THEN
    RAISE EXCEPTION 'charge: reversed by more than it was';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER charge_reversal BEFORE INSERT ON "charge" FOR EACH ROW EXECUTE FUNCTION check_charge_reversal();

CREATE FUNCTION check_credit_note() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE billed numeric; credited numeric;
BEGIN
  SELECT "total" INTO billed FROM "bill" WHERE "id" = NEW."billId" FOR UPDATE;
  SELECT coalesce(sum("amount"), 0) INTO credited FROM "credit_note" WHERE "billId" = NEW."billId";
  IF credited + NEW."amount" > billed THEN RAISE EXCEPTION 'credit_note: more than the bill'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER credit_note_limit BEFORE INSERT ON "credit_note" FOR EACH ROW EXECUTE FUNCTION check_credit_note();

CREATE FUNCTION check_allocation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE paid numeric; billed numeric; used numeric; settled numeric;
BEGIN
  SELECT "amount" INTO paid FROM "payment" WHERE "id" = NEW."paymentId" FOR UPDATE;
  SELECT "total" INTO billed FROM "bill" WHERE "id" = NEW."billId" FOR UPDATE;
  SELECT coalesce(sum("amount"), 0) INTO used FROM "payment_allocation" WHERE "paymentId" = NEW."paymentId";
  SELECT coalesce(sum("amount"), 0) INTO settled FROM "payment_allocation" WHERE "billId" = NEW."billId";
  IF used + NEW."amount" > paid THEN RAISE EXCEPTION 'payment_allocation: more than the payment'; END IF;
  IF settled + NEW."amount" > billed THEN RAISE EXCEPTION 'payment_allocation: more than the bill'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_allocation_limit BEFORE INSERT ON "payment_allocation" FOR EACH ROW EXECUTE FUNCTION check_allocation();

-- ───── Stock ─────
ALTER TABLE "item" ADD CONSTRAINT "item_values" CHECK ("packSize" > 0 AND "minimumQuantity" >= 0 AND "taxPercent" BETWEEN 0 AND 100);
ALTER TABLE "item_batch" ADD CONSTRAINT "item_batch_values" CHECK ("mrp" >= 0 AND "unitCost" >= 0);
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign" CHECK (
  ("kind" IN ('RECEIPT', 'ISSUE_IN', 'SALE_RETURN', 'CONSUMPTION_REVERSAL', 'COUNT_GAIN', 'OPENING') AND "quantity" > 0)
  OR ("kind" IN ('RECEIPT_REVERSAL', 'ISSUE_OUT', 'SALE', 'CONSUMPTION', 'VENDOR_RETURN', 'COUNT_LOSS') AND "quantity" < 0));
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_not_negative" CHECK ("quantity" >= 0);
ALTER TABLE "medicine_interaction" ADD CONSTRAINT "medicine_interaction_order" CHECK ("genericA" < "genericB" AND "genericA" = lower("genericA") AND "genericB" = lower("genericB"));

CREATE FUNCTION check_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."expiry" IS NULL AND (SELECT "hasExpiry" FROM "item" WHERE "id" = NEW."itemId") THEN
    RAISE EXCEPTION 'item_batch: this item needs an expiry date';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER item_batch_expiry BEFORE INSERT OR UPDATE ON "item_batch" FOR EACH ROW EXECUTE FUNCTION check_batch();

-- The balance is changed here and nowhere else. It runs as the owner, because the application
-- login may not write the table.
CREATE FUNCTION apply_stock_movement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."kind" IN ('SALE', 'ISSUE_OUT', 'CONSUMPTION') AND EXISTS (
    SELECT 1 FROM "item_batch" b JOIN "store" s ON s."id" = NEW."storeId"
    WHERE b."id" = NEW."batchId" AND s."kind" <> 'QUARANTINE'
      AND (b."recalledAt" IS NOT NULL OR (NEW."kind" <> 'ISSUE_OUT' AND b."expiry" < (now() AT TIME ZONE 'Asia/Kolkata')::date))) THEN
    RAISE EXCEPTION 'stock: this batch is expired or recalled';
  END IF;
  IF NEW."quantity" > 0 THEN
    INSERT INTO "stock_balance" ("id", "storeId", "batchId", "quantity")
      VALUES (gen_random_uuid(), NEW."storeId", NEW."batchId", NEW."quantity")
      ON CONFLICT ("storeId", "batchId") DO UPDATE SET "quantity" = "stock_balance"."quantity" + EXCLUDED."quantity";
  ELSE
    UPDATE "stock_balance" SET "quantity" = "quantity" + NEW."quantity"
      WHERE "storeId" = NEW."storeId" AND "batchId" = NEW."batchId";
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_balance_not_negative: nothing in this store'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_movement_apply AFTER INSERT ON "stock_movement" FOR EACH ROW EXECUTE FUNCTION apply_stock_movement();
REVOKE INSERT, UPDATE ON "stock_balance" FROM hims_app;
REVOKE EXECUTE ON FUNCTION apply_stock_movement() FROM PUBLIC;

-- ───── Beds and theatre ─────
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_period" CHECK ("toAt" IS NULL OR "toAt" >= "fromAt");
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_one_patient" EXCLUDE USING gist ("bedId" WITH =, tstzrange("fromAt", "toAt") WITH &&);
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_one_bed" EXCLUDE USING gist ("admissionId" WITH =, tstzrange("fromAt", "toAt") WITH &&);
ALTER TABLE "admission" ADD CONSTRAINT "admission_discharge" CHECK (
  ("status" = 'DISCHARGED') = ("dischargedAt" IS NOT NULL) AND ("status" <> 'DISCHARGED' OR "outcome" IS NOT NULL));
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_period" CHECK ("scheduledEnd" > "scheduledStart");
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_no_overlap" EXCLUDE USING gist (
  "theatreId" WITH =, tstzrange("scheduledStart", "scheduledEnd") WITH &&) WHERE ("status" <> 'CANCELLED');
ALTER TABLE "imaging_study" ADD CONSTRAINT "imaging_study_no_overlap" EXCLUDE USING gist (
  "roomId" WITH =, tstzrange("scheduledStart", "scheduledEnd") WITH &&)
  WHERE ("roomId" IS NOT NULL AND "scheduledStart" IS NOT NULL AND "status" <> 'CANCELLED');

-- ───── Clinical records ─────
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_values" CHECK (
  coalesce("spo2", 0) BETWEEN 0 AND 100 AND coalesce("painScore", 0) BETWEEN 0 AND 10
  AND coalesce("systolic", 1) BETWEEN 1 AND 350 AND coalesce("diastolic", 1) BETWEEN 1 AND 250
  AND coalesce("pulse", 0) BETWEEN 0 AND 350 AND coalesce("respiratoryRate", 0) BETWEEN 0 AND 150
  AND coalesce("temperatureC", 30) BETWEEN 20 AND 46 AND coalesce("weightKg", 1) > 0 AND coalesce("heightCm", 1) > 0);
ALTER TABLE "clinical_record_version" ADD CONSTRAINT "clinical_record_version_signed" CHECK (
  ("status" = 'SIGNED') = ("signedAt" IS NOT NULL) AND ("status" = 'SIGNED') = ("signedById" IS NOT NULL)
  AND ("number" = 1 OR length(trim(coalesce("reason", ''))) > 0));
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_timing" CHECK (
  "doseQuantity" > 0 AND ("whenNeeded" OR "everyHours" IS NOT NULL OR coalesce("morning", 0) + coalesce("afternoon", 0) + coalesce("evening", 0) + coalesce("night", 0) > 0));

CREATE FUNCTION guard_signed_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."status" = 'SIGNED' THEN RAISE EXCEPTION 'clinical_record_version: a signed version cannot be changed or removed'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER clinical_record_version_guard BEFORE UPDATE OR DELETE ON "clinical_record_version" FOR EACH ROW EXECUTE FUNCTION guard_signed_version();

CREATE FUNCTION guard_test_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "status" FROM "clinical_record_version" WHERE "id" = coalesce(NEW."recordVersionId", OLD."recordVersionId")) = 'SIGNED' THEN
    RAISE EXCEPTION 'test_result: the report is signed';
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;
CREATE TRIGGER test_result_guard BEFORE INSERT OR UPDATE OR DELETE ON "test_result" FOR EACH ROW EXECUTE FUNCTION guard_test_result();

CREATE FUNCTION guard_prescription_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent text;
BEGIN
  SELECT "status"::text INTO parent FROM "prescription" WHERE "id" = coalesce(NEW."prescriptionId", OLD."prescriptionId");
  IF parent = 'DRAFT' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD."stoppedAt" IS NULL
    AND to_jsonb(NEW) - 'stoppedAt' - 'stoppedById' - 'stopReason' = to_jsonb(OLD) - 'stoppedAt' - 'stoppedById' - 'stopReason' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'prescription_line: an issued prescription cannot be changed';
END;
$$;
CREATE TRIGGER prescription_line_guard BEFORE INSERT OR UPDATE OR DELETE ON "prescription_line" FOR EACH ROW EXECUTE FUNCTION guard_prescription_line();
-- A draft's lines and results are rewritten while it is edited.
GRANT DELETE ON "prescription_line", "test_result" TO hims_app;

CREATE FUNCTION guard_signed_form() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."signedAt" IS NOT NULL THEN RAISE EXCEPTION '%: a signed form cannot be changed or removed', TG_TABLE_NAME; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pcpndt_form_guard BEFORE UPDATE OR DELETE ON "pcpndt_form" FOR EACH ROW EXECUTE FUNCTION guard_signed_form();
CREATE TRIGGER anaesthesia_record_guard BEFORE UPDATE OR DELETE ON "anaesthesia_record" FOR EACH ROW EXECUTE FUNCTION guard_signed_form();

-- ───── Append-only tables ─────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['setting', 'charge', 'bill', 'bill_line', 'credit_note', 'credit_note_line', 'payment', 'payment_allocation',
    'cash_entry', 'printed_document', 'stock_movement', 'pharmacy_sale', 'pharmacy_sale_line', 'sale_return', 'sale_return_line',
    'vendor_return', 'vendor_return_line', 'medicine_administration', 'critical_notice', 'admission_event', 'fluid_entry',
    'procedure_consent', 'safety_checklist', 'estimate'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t || '_no_truncate', t);
    EXECUTE format('REVOKE UPDATE ON %I FROM hims_app', t);
  END LOOP;
END;
$$;
