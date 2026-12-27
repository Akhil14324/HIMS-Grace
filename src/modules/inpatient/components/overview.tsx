import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { KIND_LABEL } from "../policy";
import { admissionHistory, changeChoices, type AdmissionDetail } from "../service";
import { dayIn } from "./board";
import { AttendantFields, BedOptions, DoctorOptions } from "./fields";

export async function Overview({ actor, admission: a }: { actor: Actor; admission: AdmissionDetail }) {
  const zone = a.branch.timezone;
  const [history, choices] = await Promise.all([admissionHistory(actor, a.id), a.mayUpdate ? changeChoices(actor, a.id) : null]);
  const hidden = { id: a.id, version: a.version };
  const known = (departmentId: string, doctorId: string) => choices?.doctors.some((d) => d.id === doctorId && d.departmentId === departmentId) ? `${departmentId}:${doctorId}` : "";
  const second = choices?.doctors.find((d) => d.id === a.secondDoctorId);
  const facts: [string, string][] = [
    ["Kind", KIND_LABEL[a.kind]], ["Provisional diagnosis", a.diagnosis ?? "—"], ["Department", a.department.name], ["Main doctor", a.mainDoctor.name], ["Second doctor", a.secondDoctor?.name ?? "None"],
    ["Admitted", dateTimeIn(a.admittedAt, zone)], [a.dischargedAt ? "Discharged" : "Expected discharge", a.dischargedAt ? dateTimeIn(a.dischargedAt, zone) : a.expectedDischargeOn ? dayIn(a.expectedDischargeOn) : "Not said"],
    ["Attendant", [a.attendantName, a.attendantRelation, a.attendantPhone].filter(Boolean).join(" · ") || "—"],
  ];
  return (
    <>
      <Card>
        <CardHeader><CardTitle>Admission</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            {facts.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {choices && (
            <div className="flex flex-col gap-2 border-t pt-3">
              <details>
                <summary className="cursor-pointer font-medium">Move to another bed</summary>
                <ActionForm action={actions.transferBed} hidden={hidden} submit="Move" className="mt-2 flex flex-wrap items-end gap-2">
                  <SelectField label="New bed" name="bedId" required defaultValue="" className="h-9 w-72 max-w-full rounded-md border border-input bg-background px-2 text-sm font-normal">
                    <option value="" disabled>{choices.beds.length ? "Choose a vacant bed…" : "No vacant bed"}</option><BedOptions beds={choices.beds} allowedRate={choices.allowedRate} />
                  </SelectField>
                  <TextField label="Reason" name="reason" required maxLength={300} />
                </ActionForm>
              </details>
              <details>
                <summary className="cursor-pointer font-medium">Change doctors</summary>
                <ActionForm keep action={actions.changeDoctors} hidden={hidden} submit="Change doctors" className="mt-2 flex flex-wrap items-end gap-2">
                  <SelectField key={`m${a.version}`} label="Main doctor" name="main" required defaultValue={known(a.departmentId, a.mainDoctorId)}><option value="" disabled>Choose…</option><DoctorOptions {...choices} /></SelectField>
                  <SelectField key={`s${a.version}`} label="Second doctor" name="second" defaultValue={second ? `${second.departmentId}:${second.id}` : ""}><option value="">None</option><DoctorOptions {...choices} /></SelectField>
                  <TextField label="Reason" name="reason" required maxLength={300} />
                </ActionForm>
              </details>
              <details>
                <summary className="cursor-pointer font-medium">Change attendant or expected discharge</summary>
                <ActionForm keep action={actions.changeDetails} hidden={hidden} submit="Save" className="mt-2 flex flex-wrap items-end gap-2">
                  <AttendantFields name={a.attendantName} relation={a.attendantRelation} phone={a.attendantPhone} />
                  <TextField label="Expected discharge" name="expectedDischargeOn" type="date" min={localParts(a.admittedAt, zone).date} defaultValue={a.expectedDischargeOn?.toISOString().slice(0, 10) ?? ""} className="w-40" />
                </ActionForm>
              </details>
            </div>
          )}
          {a.mayCancel && (
            <details className="border-t pt-3">
              <summary className="cursor-pointer font-medium">Cancel an admission made by mistake</summary>
              <p className="mt-2 text-muted-foreground">Only while nothing was done, ordered, billed or paid. Bed days are taken back. Otherwise discharge the patient.</p>
              <ActionForm action={actions.cancelAdmission} hidden={hidden} submit="Cancel admission" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                <TextField label="Reason" name="reason" required maxLength={300} className="w-72 max-w-full" />
              </ActionForm>
            </details>
          )}
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Beds</CardTitle></CardHeader>
          <CardContent>
            <ul aria-label="Beds" className="divide-y text-sm">
              {a.bedStays.map((s) => <li key={s.id} className="py-2">Bed {s.bed.code}, {s.bed.location.name} · {s.bed.bedType.name}<span className="block text-muted-foreground">{dateTimeIn(s.fromAt, zone)} to {s.toAt ? dateTimeIn(s.toAt, zone) : "now"}{s.reason ? ` · ${s.reason}` : ""}</span></li>)}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>What happened</CardTitle></CardHeader>
          <CardContent>
            <ul aria-label="History" className="divide-y text-sm">
              {history.map((e) => <li key={e.id} className="py-2">{e.text}<span className="block text-muted-foreground">{dateTimeIn(e.at, zone)} · {e.by}{e.note ? ` · ${e.note}` : ""}</span></li>)}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
