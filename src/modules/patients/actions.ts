"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";

import * as consent from "./consent";
import * as documents from "./documents";
import * as merge from "./merge";
import type { Match } from "./repository";
import * as patients from "./service";

export interface RegisterState extends ActionState {
  matches?: Match[];
}

const registration = (f: (name: string) => string) => ({
  temporary: f("temporary") === "on",
  givenName: f("givenName"), familyName: f("familyName"), sex: f("sex"), dateOfBirth: f("dateOfBirth"), age: f("age"),
  mobile: f("mobile"), noMobileReason: f("noMobileReason"), email: f("email"), addressLine: f("addressLine"),
  city: f("city"), state: f("state"), postalCode: f("postalCode"), guardianName: f("guardianName"),
  guardianRelationship: f("guardianRelationship"), guardianPhone: f("guardianPhone"),
  title: f("title"), mandal: f("mandal"), district: f("district"), origin: f("origin"), preferredLanguage: f("preferredLanguage"),
  isVip: f("isVip") === "on", ageUnit: f("ageUnit"),
});

const allergy = (f: (name: string) => string) => ({ substance: f("substance"), reaction: f("reaction"), severity: f("severity") });
const coverage = (f: (name: string) => string) => ({
  payerId: f("payerId"), payerName: f("payerName"), tpaName: f("tpaName"), policyNumber: f("policyNumber"), memberId: f("memberId"), relationship: f("relationship"),
  validFrom: f("validFrom"), validTo: f("validTo"), letterNumber: f("letterNumber"), letterDate: f("letterDate"), employeeName: f("employeeName"), employeeNumber: f("employeeNumber"),
});

/** Refreshes the record that changed. A merge changes two, so it refreshes them all, and the requests. */
async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  const id = form.get("patientId") ?? form.get("id");
  if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) revalidatePath(`/patients/${id}`);
  return state;
}

async function changeMerge(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  revalidatePath("/patients/[id]", "page");
  revalidatePath("/patients/merges");
  return state;
}

export async function registerPatient(_: RegisterState, form: FormData): Promise<RegisterState> {
  let matches: Match[] | undefined;
  let id: string | undefined;
  const state = await runAction(form, async (actor, f) => {
    const result = await patients.registerPatient(actor, {
      ...registration(f), identifierType: f("identifierType"), identifierValue: f("identifierValue"), duplicateReason: f("duplicateReason"),
      requestKey: f("requestKey"), noKnownAllergies: f("noKnownAllergies") === "on", allergy: allergy(f), coverage: coverage(f),
    });
    if ("matches" in result) matches = result.matches;
    else id = result.patient.id;
  });
  if (id) redirect(`/patients/${id}?registered=1`);
  return matches ? { matches } : state;
}

export async function updateDemographics(_: ActionState, form: FormData) {
  return change(form, async (actor, f) =>
    void (await patients.updateDemographics(actor, f("id"), registration(f), { version: Number(f("version")), reason: f("reason") })));
}

export async function addContact(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.addContact(actor, f("patientId"), {
    name: f("name"), relationship: f("relationship"), phone: f("phone"), isGuardian: f("isGuardian") === "on",
  })));
}

export async function updateContact(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.updateContact(actor, f("patientId"), f("contactId"), {
    name: f("name"), relationship: f("relationship"), phone: f("phone"), isGuardian: f("isGuardian") === "on", isActive: f("isActive") === "on", version: Number(f("version")),
  })));
}

export async function markDeceased(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.markDeceased(actor, f("patientId"), { date: f("date"), time: f("time"), reason: f("reason"), version: Number(f("version")) })));
}

export async function setPatientActive(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.setPatientActive(actor, f("patientId"), f("active") === "true", { reason: f("reason"), version: Number(f("version")) })));
}

export async function addAllergy(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await patients.addAllergy(actor, f("patientId"), allergy(f));
    return "Allergy recorded.";
  });
}

export async function recordNoKnownAllergies(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.recordNoKnownAllergies(actor, f("patientId"))));
}

export async function addCondition(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await patients.addCondition(actor, f("patientId"), f("description"), f("kind") || undefined, f("since"));
    return "Condition recorded.";
  });
}

export async function reviewClinicalEntry(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.reviewClinicalEntry(
    actor, f("patientId"), f("kind") === "condition" ? "condition" : "allergy", f("entryId"), f("outcome") === "verify" ? "verify" : "error",
  )));
}

export async function addCoverage(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.addCoverage(actor, f("patientId"), coverage(f))));
}

export async function endCoverage(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.endCoverage(actor, f("patientId"), f("coverageId"))));
}

export async function requestMerge(_: ActionState, form: FormData) {
  return changeMerge(form, async (actor, f) => {
    await merge.requestMerge(actor, f("sourceId"), f("survivorUhid"), f("reason"));
    return "Merge requested. A Hospital Admin has to approve it.";
  });
}

export async function approveMerge(_: ActionState, form: FormData) {
  return changeMerge(form, async (actor, f) => void (await merge.approveMerge(actor, f("id"))));
}

export async function rejectMerge(_: ActionState, form: FormData) {
  return changeMerge(form, async (actor, f) => void (await merge.rejectMerge(actor, f("id"))));
}

export async function reverseMerge(_: ActionState, form: FormData) {
  return changeMerge(form, async (actor, f) => void (await merge.reverseMerge(actor, f("id"))));
}

export async function addIdentifier(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await patients.addIdentifier(actor, f("patientId"), { type: f("type"), value: f("value") })));
}

export async function recordConsent(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    // "PATIENT", or the ID of the guardian who answered.
    const answered = f("answeredBy");
    await consent.recordConsent(actor, f("patientId"), {
      purpose: f("purpose"), status: f("status"), note: f("note"),
      givenBy: answered === "PATIENT" || !answered ? answered : "GUARDIAN",
      contactId: answered === "PATIENT" ? "" : answered,
    });
    return "Consent recorded.";
  });
}

export async function draftPolicy(_: ActionState, form: FormData) {
  const state = await runAction(form, (actor, f) => consent.draftPolicy(actor, {
    purpose: f("purpose"), version: f("version"), title: f("title"), statement: f("statement"), isNotice: f("isNotice") === "on",
  }).then(() => "Draft saved. It needs a Hospital Admin's approval."));
  return state;
}

export async function changePolicy(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const change = f("change");
    await consent.changePolicy(actor, f("id"), change === "stop" || change === "resume" ? change : "approve");
  });
}

export interface PatientHit {
  id: string;
  uhid: string;
  name: string;
}

/** For the header search: no more than it shows. */
export async function findPatients(query: string): Promise<PatientHit[]> {
  const actor = await requireActor();
  if (!permits(actor, "patient", "read") || typeof query !== "string") return [];
  const rows = await patients.searchPatients(actor, query.slice(0, 80));
  return rows.map((p) => ({ id: p.id, uhid: p.uhid, name: [p.givenName, p.familyName].filter(Boolean).join(" ") }));
}

export type Directory = Awaited<ReturnType<typeof patients.browsePatients>>;

/** A server action rather than a URL, so that names and numbers never appear in addresses or logs. */
export async function browsePatients(filters: Directory["filters"], page: number): Promise<Directory> {
  return patients.browsePatients(await requireActor(), filters, page);
}

export async function addDocument(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await documents.addDocument(actor, f("patientId"), { title: f("title"), date: f("date"), file: form.get("file") }); return "Paper added."; });
}

export async function removeDocument(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await documents.removeDocument(actor, f("documentId"), f("reason")); return "Paper removed."; });
}
