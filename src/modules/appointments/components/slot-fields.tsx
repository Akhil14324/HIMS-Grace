import type { Slot } from "../policy";

/** The free times as radio buttons. */
export function SlotFields({ slots }: { slots: Slot[] }) {
  if (!slots.length) {
    return <p className="basis-full text-sm text-muted-foreground">No free time that day. The doctor may not consult then, be on leave, or be fully booked.</p>;
  }
  return (
    <fieldset className="basis-full">
      <legend className="mb-1 text-sm font-medium">Free times</legend>
      <div className="flex flex-wrap gap-2">
        {slots.map((s) => (
          <label key={s.time} className="flex items-center gap-1 rounded-md border px-2 py-1 text-sm">
            <input type="radio" name="time" value={s.time} required /> {s.time}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
