"use client";

import { useEffect, useRef, useState } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MedicineRows, type MedicineChoices } from "@/modules/prescribing/components/medicine-rows";
import { unanswered, type MedicineLine, type Warning } from "@/modules/prescribing/policy";

import { completeConsultation, copyPrevious, saveConsultation } from "../actions";
import type { Note } from "../policy";
import { DiagnosisRows, NoteText } from "./note-fields";

const AUTOSAVE_MS = 30_000;

/** The note, diagnoses, medicines and completing. `tests` sits between them and saves by itself. */
export function ConsultationForm({ encounterId, zone, initial, savedAt, choices, needs, today, lastDay, referred, tests }: {
  encounterId: string;
  zone: string;
  initial: { note: Note; noteVersion: number; medicines: MedicineLine[]; medicinesVersion: number };
  savedAt: string;
  choices: MedicineChoices;
  /** From the hospital's rule: complaint, diagnosis. */
  needs: string[];
  today: string;
  lastDay: string;
  /** A referral of this visit waits for an answer, so the visit stays open. */
  referred: boolean;
  tests: React.ReactNode;
}) {
  const [note, setNoteOnly] = useState(initial.note);
  const [lines, setLinesOnly] = useState(initial.medicines);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [saved, setSaved] = useState(savedAt);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState("");
  const [busy, setBusy] = useState(false);
  const [finishVisit, setFinishVisit] = useState(true);
  const versions = useRef({ note: initial.noteVersion, medicines: initial.medicinesVersion });
  // Counts changes, so that typing during a save still counts as unsaved afterwards.
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const dirty = edits !== savedEdits;
  const setNote = (value: Note) => { setNoteOnly(value); setEdits((n) => n + 1); };
  const setLines = (value: MedicineLine[]) => { setLinesOnly(value); setEdits((n) => n + 1); };
  const waiting = lines.filter((l) => l.copiedFrom).length;
  const open = unanswered(lines, warnings).length;

  const form = () => {
    const data = new FormData();
    data.set("encounterId", encounterId);
    data.set("zone", zone);
    data.set("note", JSON.stringify(note));
    data.set("noteVersion", String(versions.current.note));
    data.set("medicines", JSON.stringify(lines.filter((l) => !l.copiedFrom)));
    data.set("medicinesVersion", String(versions.current.medicines));
    return data;
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const at = edits;
    try {
      const result = await saveConsultation(form());
      setProblem(result.error ?? "");
      if (result.savedAt) {
        versions.current = { note: result.noteVersion!, medicines: result.medicinesVersion! };
        setSaved(result.savedAt);
        setSavedEdits(at);
      }
    } catch {
      setProblem("Not saved: no connection to the server. Your text is still here; try again.");
    }
    setBusy(false);
  };
  const complete = async () => {
    if (busy) return;
    setBusy(true);
    const data = form();
    if (finishVisit && !referred) data.set("finishVisit", "on");
    try {
      const result = await completeConsultation(data);
      setProblem(result.error ?? "");
      if (!result.error) setSavedEdits(edits);
    } catch {
      setProblem("Not completed: no connection to the server. Your text is still here; try again.");
    }
    setBusy(false);
  };

  const latest = useRef(save);
  useEffect(() => { latest.current = save; });
  useEffect(() => {
    if (!dirty) return;
    const timer = setInterval(() => void latest.current(), AUTOSAVE_MS);
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => { clearInterval(timer); window.removeEventListener("beforeunload", warn); };
  }, [dirty]);

  const copy = async () => {
    const { copied: from, error } = await copyPrevious(encounterId);
    setProblem(error ?? "");
    if (!from) return;
    // Adds to what is already written; it never overwrites it.
    const known = new Set(note.diagnoses.map((d) => d.description.toLowerCase()));
    setNote({
      ...note, advice: note.advice.trim() ? note.advice : from.advice,
      diagnoses: [...note.diagnoses.filter((d) => d.description.trim()), ...from.diagnoses.filter((d) => !known.has(d.description.toLowerCase()))],
    });
    setLines([...lines, ...from.medicines]);
    setCopied(from.day);
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Note</CardTitle>
          <Button type="button" size="sm" variant="outline" disabled={!!copied || busy} onClick={copy}>{copied ? `Copied from ${copied}` : "Copy previous visit"}</Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <NoteText name="complaint" note={note} onChange={setNote} required={needs.includes("complaint")} />
          <NoteText name="illness" note={note} onChange={setNote} />
          <div className="grid gap-3 sm:grid-cols-2">
            <NoteText name="generalExam" note={note} onChange={setNote} />
            <NoteText name="systemicExam" note={note} onChange={setNote} />
          </div>
          <DiagnosisRows rows={note.diagnoses} onChange={(diagnoses) => setNote({ ...note, diagnoses })} required={needs.includes("diagnosis")} />
        </CardContent>
      </Card>
      {tests}
      <Card>
        <CardHeader><CardTitle>Medicines</CardTitle></CardHeader>
        <CardContent>
          <MedicineRows place={{ encounterId }} value={lines} onChange={setLines} choices={choices} warnings={warnings} onWarnings={setWarnings} />
          {waiting > 0 && <p className="mt-2 text-sm">{waiting} copied {waiting === 1 ? "medicine is" : "medicines are"} not accepted yet, and not saved until you accept.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Plan and follow-up</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <NoteText name="plan" note={note} onChange={setNote} />
          <NoteText name="advice" note={note} onChange={setNote} />
          <TextField label="Follow-up date" type="date" value={note.followUpOn} min={today} max={lastDay} onChange={(e) => setNote({ ...note, followUpOn: e.target.value })} />
        </CardContent>
      </Card>
      <div className="sticky bottom-0 z-10 flex flex-col gap-2 rounded-lg border bg-background p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={save}>Save draft</Button>
          <Button type="button" size="sm" disabled={busy || waiting > 0 || open > 0} onClick={complete}>Complete consultation</Button>
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={finishVisit && !referred} disabled={referred} onChange={(e) => setFinishVisit(e.target.checked)} />
            {referred ? "The visit stays open: a referral waits for an answer" : "Also end the visit if nothing else is waiting"}
          </label>
          <span role="status" className="text-sm text-muted-foreground">{busy ? "Saving…" : dirty ? `Not saved yet${saved && `; last saved at ${saved}`}` : saved ? `Saved at ${saved}` : ""}</span>
        </div>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        {(waiting > 0 || open > 0) && <p className="text-sm text-muted-foreground">To complete: {waiting > 0 ? "accept or remove the copied medicines" : "answer the medicine warnings"}.</p>}
      </div>
    </div>
  );
}
