import { randomUUID } from "node:crypto";

import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { permits, type Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { scanCautions } from "@/modules/results/cautions";
import { Requests } from "@/modules/work/components/requests";
import { listVisitRequests } from "@/modules/work/service";

import * as actions from "../actions";
import { orderChoices, visitChoices, wardEntries, wardServices, type AdmissionDetail } from "../service";
import { DoctorOptions } from "./fields";

type Entries = Awaited<ReturnType<typeof wardEntries>>;

/** The ward's own entries, each with a way to take it back until it is billed. */
function EntryList({ rows, label, empty, admission: a }: { rows: Entries; label: string; empty: string; admission: AdmissionDetail }) {
  return (
    <ul aria-label={label} className="divide-y">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span className={r.cancelled ? "line-through" : "font-medium"}>{r.description}{r.quantity.eq(1) ? "" : ` × ${r.quantity}`}</span>
          <span className="text-muted-foreground">{dateTimeIn(r.occurredAt, a.branch.timezone)} · {r.by}</span>
          {r.cancelled ? <Badge variant="outline">Taken back: {r.cancelled}</Badge> : r.billed ? <Badge variant="outline">Billed</Badge> : a.mayUpdate && (
            <details className="basis-full">
              <summary className="cursor-pointer text-muted-foreground">Entered by mistake</summary>
              <ActionForm action={actions.cancelWardCharge} hidden={{ id: a.id, chargeId: r.id }} submit="Take back" variant="outline" className="mt-2 flex flex-wrap items-end gap-2"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm>
            </details>
          )}
        </li>
      ))}
      {!rows.length && <li className="py-2 text-muted-foreground">{empty}</li>}
    </ul>
  );
}

export async function Orders({ actor, admission: a }: { actor: Actor; admission: AdmissionDetail }) {
  const [entries, services, order, requests, cautions] = await Promise.all([
    wardEntries(actor, a.id, "ward_service"), a.mayUpdate ? wardServices() : [], a.mayUpdate ? orderChoices(actor, a.id) : null,
    permits(actor, "work-item", "read") ? listVisitRequests(actor, a.visitId) : null,
    a.mayUpdate && permits(actor, "clinical-history", "read") ? scanCautions(a.patientId) : [],
  ]);
  return (
    <>
      <Card>
        <CardHeader><CardTitle>Ward services</CardTitle><CardDescription>What the ward itself gives, such as oxygen. Each entry goes on the running bill.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {a.mayUpdate && (
            <ActionForm action={actions.giveWardService} hidden={{ id: a.id, key: randomUUID() }} submit="Add">
              <SelectField label="Service" name="serviceId" required defaultValue=""><option value="" disabled>Choose…</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
              <TextField label="Number or hours" name="quantity" type="number" min={0.001} step="any" max={1000} defaultValue={1} required className="w-32" />
            </ActionForm>
          )}
          <EntryList rows={entries} label="Ward services" empty="Nothing entered yet." admission={a} />
        </CardContent>
      </Card>
      {requests && (
        <Card>
          <CardHeader><CardTitle>Tests and scans</CardTitle><CardDescription>Each one goes to the department that does it.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {order && (
              <ActionForm action={actions.orderService} hidden={{ id: a.id, key: randomUUID() }} submit="Order">
                <SelectField label="Test or scan" name="serviceId" required defaultValue=""><option value="" disabled>Choose…</option>{order.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
                <SelectField label="Priority" name="priority"><option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option></SelectField>
                {!!order.doctors.length && <SelectField label="Doctor who asked for it" name="orderedById" required defaultValue=""><option value="" disabled>Choose…</option>{order.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectField>}
                <TextField label="Reason or question" name="note" maxLength={300} className="w-64 max-w-full" />
                {!!cautions.length && (
                  <div className="basis-full"><p className="font-medium text-destructive">Before ordering a scan: {cautions.map((c) => c.text).join(" ")}</p>
                    <label className="flex items-center gap-2"><input type="checkbox" name="cautionSeen" /> I have considered this warning, and the scan is still needed</label></div>
                )}
              </ActionForm>
            )}
            {permits(actor, "blood", "read") && <p className="flex flex-wrap gap-4">{a.mayUpdate && a.encounterId && permits(actor, "blood", "create") && <Link className="underline" href={`/laboratory/blood/new?encounter=${a.encounterId}`}>Ask for blood</Link>}<Link className="underline" href="/laboratory/blood">Blood requests</Link></p>}
            <Requests rows={requests} label="Tests and scans" empty="Nothing ordered during this stay." />
          </CardContent>
        </Card>
      )}
    </>
  );
}

export async function DoctorVisits({ actor, admission: a }: { actor: Actor; admission: AdmissionDetail }) {
  const [rows, choices] = await Promise.all([wardEntries(actor, a.id, "doctor_visit"), a.mayUpdate ? visitChoices(actor, a.id) : null]);
  const main = choices?.doctors.some((d) => d.id === a.mainDoctorId && d.departmentId === a.departmentId) ? `${a.departmentId}:${a.mainDoctorId}` : "";
  return (
    <Card>
      <CardHeader><CardTitle>Doctor&apos;s visits</CardTitle><CardDescription>Each visit is charged at that doctor&apos;s own fee.</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {choices && (
          <ActionForm action={actions.recordDoctorVisit} hidden={{ id: a.id, key: randomUUID() }} submit="Add visit">
            <SelectField label="Doctor" name="doctor" required defaultValue={main}><option value="" disabled>Choose…</option><DoctorOptions {...choices} /></SelectField>
            <SelectField label="Kind" name="kind"><option value="INPATIENT">Ward round</option><option value="CROSS">Visiting specialist</option></SelectField>
            <TextField label="Day" name="date" type="date" required defaultValue={choices.today} max={choices.today} className="w-40" />
            <label className="flex h-9 items-center gap-2"><input type="checkbox" name="again" /> Another visit the same day</label>
          </ActionForm>
        )}
        <EntryList rows={rows} label="Doctor's visits" empty="No visits entered yet." admission={a} />
      </CardContent>
    </Card>
  );
}
