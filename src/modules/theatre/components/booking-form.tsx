"use client";

import { useState } from "react";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AnaesthesiaType } from "@/generated/prisma/enums";

import { book } from "../actions";
import { ANAESTHESIA_LABEL, needsAnaesthetist, SIDE_LABEL } from "../policy";

interface Named { id: string; name: string }
interface Person extends Named { department: string; isDoctor: boolean }

function PersonField({ label, name, people, required, value }: { label: string; name: string; people: Person[]; required?: boolean; value?: string }) {
  return (
    <SelectField label={label} name={name} required={required} defaultValue={value ?? ""}>
      <option value="">{required ? "Choose…" : "None"}</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.department && ` · ${p.department}`}</option>)}
    </SelectField>
  );
}

/** Nothing is chosen beforehand, so that nobody passes over it. */
export function SideField({ name, label = "Side", value = "" }: { name: string; label?: string; value?: string }) {
  return (
    <SelectField label={label} name={name} required defaultValue={value}>
      <option value="" disabled>Choose…</option>{Object.entries(SIDE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </SelectField>
  );
}

/** The length and the anaesthesia follow the chosen surgeries until someone types their own. */
export function BookingForm({ visitId, requestKey, me, today, theatreId, date, departments, theatres, surgeries, people, packages }: {
  visitId: string; requestKey: string; me: string; today: string; theatreId?: string; date?: string;
  departments: Named[]; theatres: Named[]; surgeries: (Named & { minutes: number; anaesthesia: AnaesthesiaType })[]; people: Person[]; packages: Named[];
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [length, setLength] = useState<string>();
  const [given, setGiven] = useState<AnaesthesiaType>();
  const [time, setTime] = useState("");
  const picked = surgeries.filter((s) => chosen.includes(s.id));
  const minutes = length ?? (picked.length ? String(picked.reduce((t, s) => t + s.minutes, 0)) : "");
  const anaesthesia = given ?? picked[0]?.anaesthesia ?? "GENERAL";
  const end = /^\d\d:\d\d$/.test(time) && Number(minutes) > 0 ? (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + Number(minutes)) : null;
  const doctors = people.filter((p) => p.isDoctor);
  const shown = surgeries.filter((s) => chosen.includes(s.id) || s.name.toLowerCase().includes(find.trim().toLowerCase()));

  return (
    <ActionForm action={book} hidden={{ visitId, key: requestKey }} submit="Book" keep className="flex flex-col items-start gap-5 text-sm">
      <fieldset className="w-full max-w-xl">
        <legend className="mb-1 font-medium">Surgeries</legend>
        {surgeries.length > 8 && <Input aria-label="Find a surgery" placeholder="Find a surgery" value={find} onChange={(e) => setFind(e.target.value)} className="mb-2" />}
        <div className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {shown.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2"><label className="flex flex-1 items-center gap-2">
              <input type="checkbox" name="surgeryId" value={s.id} checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((c) => c !== s.id))} />
              <span className="flex-1">{s.name}</span><span className="text-muted-foreground">{s.minutes} min</span>
            </label>
              {chosen.includes(s.id) && <SideField name={`side:${s.id}`} label={`Side of ${s.name}`} />}
            </div>
          ))}
          {!shown.length && <p className="px-3 py-2 text-muted-foreground">No surgery is set up with that name.</p>}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Theatre" name="theatreId" required defaultValue={theatreId ?? (theatres.length === 1 ? theatres[0].id : "")}>
          <option value="" disabled>Choose…</option>{theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </SelectField>
        <TextField label="Date" name="date" type="date" min={today} defaultValue={date ?? today} required className="w-40" />
        <TextField label="Start" name="time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required className="w-32" />
        <TextField label="Length in minutes" name="minutes" type="number" min={5} max={1440} value={minutes} onChange={(e) => setLength(e.target.value)} required className="w-36" />
        {end !== null && <p className="pb-2 text-muted-foreground">Ends {String(Math.floor(end / 60) % 24).padStart(2, "0")}:{String(end % 60).padStart(2, "0")}{end >= 1440 && " the next day"}</p>}
      </div>
      <label className="flex w-full max-w-xl flex-col gap-1 font-medium">Diagnosis before surgery<Textarea name="diagnosis" required maxLength={500} rows={2} className="font-normal" /></label>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Anaesthesia" name="anaesthesia" value={anaesthesia} onChange={(e) => setGiven(e.target.value as AnaesthesiaType)}>
          {Object.entries(ANAESTHESIA_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
        <PersonField label="Surgeon" name="SURGEON" people={doctors} required value={doctors.some((d) => d.id === me) ? me : undefined} />
        <PersonField label={needsAnaesthetist(anaesthesia) ? "Anaesthetist" : "Anaesthetist (if any)"} name="ANAESTHETIST" people={doctors} required={needsAnaesthetist(anaesthesia)} />
      </div>
      <details className="w-full">
        <summary className="cursor-pointer underline">More of the team</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <PersonField label="Second surgeon" name="SURGEON" people={doctors} />
          <PersonField label="Assistant surgeon" name="ASSISTANT" people={doctors} />
          <PersonField label="Scrub nurse" name="SCRUB_NURSE" people={people} />
          <PersonField label="Circulating nurse" name="CIRCULATING_NURSE" people={people} />
        </div>
      </details>
      <div className="flex flex-wrap items-end gap-3">
        {departments.length > 1
          ? <SelectField label="Surgical department" name="departmentId" required>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectField>
          : <input type="hidden" name="departmentId" value={departments[0]?.id ?? ""} />}
        <SelectField label="Package" name="packageId" defaultValue=""><option value="">No package</option>{packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
      </div>
    </ActionForm>
  );
}
