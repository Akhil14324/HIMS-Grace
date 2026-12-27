/** Who was told about a critical value or urgent finding, and the form to record it. */
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import type { ActionState } from "@/modules/access/action";
import { dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";

export function Notices({ rows, zone, requestId, action, needed, open }: {
  rows: { id: string; toldName: string; toldAt: Date; readBack: boolean }[];
  zone: string;
  requestId: string;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  /** Shown while somebody still has to be told. */
  needed: string | null;
  open: boolean;
}) {
  if (!rows.length && !needed) return null;
  const now = new Date();
  return (
    <section aria-label="Told to the doctor" className={`flex flex-col gap-2 rounded-lg border p-3 text-sm ${needed ? "border-red-600/50" : ""}`}>
      {needed && <p role="alert" className="font-medium text-red-900 dark:text-red-200">{needed}</p>}
      <ul>
        {rows.map((r) => <li key={r.id}>Told {r.toldName}, {dateTimeIn(r.toldAt, zone)} · {r.readBack ? "read back" : "not read back"}</li>)}
      </ul>
      {open && needed && (
        <ActionForm action={action} hidden={{ id: requestId }} submit="Record who was told" className="flex flex-wrap items-end gap-3">
          <TextField label="Told to (doctor or nurse)" name="toldName" required maxLength={120} />
          <TextField label="When" name="toldAt" type="datetime-local" required defaultValue={`${localParts(now, zone).date}T${timeIn(now, zone)}`} className="w-52" />
          <label className="flex h-8 items-center gap-2"><input type="checkbox" name="readBack" /> They read it back</label>
        </ActionForm>
      )}
    </section>
  );
}
