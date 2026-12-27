/** A signed note for reading, with its earlier versions. */
import { dateTimeIn } from "@/modules/appointments/policy";

import { dayText, DIAGNOSIS_LABEL, NOTE_FIELDS, NOTE_KEYS, type Note } from "../policy";

export function NoteText({ note }: { note: Note }) {
  const written = NOTE_KEYS.filter((k) => note[k]);
  return (
    <dl className="flex flex-col gap-2 text-sm">
      {written.map((k) => (
        <div key={k}><dt className="font-medium">{NOTE_FIELDS[k].label}</dt><dd className="whitespace-pre-wrap">{note[k]}</dd></div>
      ))}
      {!!note.diagnoses.length && (
        <div>
          <dt className="font-medium">Diagnosis</dt>
          <dd><ol className="list-inside list-decimal">{note.diagnoses.map((d, i) => <li key={i}>{d.description}{d.code && ` (${d.code})`} · {DIAGNOSIS_LABEL[d.kind].toLowerCase()}</li>)}</ol></dd>
        </div>
      )}
      {note.followUpOn && <div><dt className="font-medium">Follow-up</dt><dd>{dayText(note.followUpOn)}</dd></div>}
    </dl>
  );
}

export function SignedNote({ versions, zone }: { versions: { number: number; note: Note; signedAt: Date; signedBy: string; reason: string | null }[]; zone: string }) {
  const [current, ...older] = versions;
  if (!current) return <p className="text-sm text-muted-foreground">No signed note.</p>;
  return (
    <div className="flex flex-col gap-3">
      <NoteText note={current.note} />
      <p className="text-sm text-muted-foreground">Signed by {current.signedBy}, {dateTimeIn(current.signedAt, zone)}{current.number > 1 && ` · corrected: ${current.reason}`}</p>
      {!!older.length && (
        <details className="text-sm">
          <summary className="cursor-pointer underline">Earlier versions ({older.length})</summary>
          {older.map((v) => (
            <div key={v.number} className="mt-2 border-l pl-3">
              <p className="text-muted-foreground">Version {v.number}, signed {dateTimeIn(v.signedAt, zone)}{v.reason && ` · ${v.reason}`}</p>
              <NoteText note={v.note} />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
