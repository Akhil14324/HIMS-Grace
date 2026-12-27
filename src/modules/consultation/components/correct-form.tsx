"use client";

import { useState, useTransition } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/modules/access/action";

import { correctNote } from "../actions";
import { NOTE_KEYS, type Note } from "../policy";
import { DiagnosisRows, NoteText } from "./note-fields";

/** Corrects a signed note as a new version, or signs a draft left open. */
export function CorrectForm({ encounterId, initial, version, mode }: { encounterId: string; initial: Note; version: number; mode: "correct" | "sign" }) {
  const [note, setNote] = useState(initial);
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <form className="mt-3 flex flex-col gap-3" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      form.set("note", JSON.stringify(note));
      start(async () => setState(await correctNote(form)));
    }}>
      {Object.entries({ encounterId, mode, noteVersion: version, medicines: "[]" }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {NOTE_KEYS.map((k) => <NoteText key={k} name={k} note={note} onChange={setNote} />)}
      <DiagnosisRows rows={note.diagnoses} onChange={(diagnoses) => setNote({ ...note, diagnoses })} />
      {mode === "correct" && <TextField label="Reason for the correction" name="reason" required maxLength={300} className="w-96 max-w-full" />}
      <Button type="submit" size="sm" className="self-start" disabled={pending}>{mode === "correct" ? "Sign the correction" : "Sign note"}</Button>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
