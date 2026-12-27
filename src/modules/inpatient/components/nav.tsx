import Link from "next/link";

import type { Actor } from "@/modules/access/service";
import { permits } from "@/modules/access/service";

/** Links between the in-patient screens. */
export function InpatientNav({ actor }: { actor: Actor }) {
  return (
    <nav aria-label="In-patient screens" className="flex flex-wrap gap-4 text-sm">
      <Link className="underline" href="/ipd">Bed board</Link>
      <Link className="underline" href="/ipd/admissions">In-patients</Link>
      {permits(actor, "clinical-history", "update") && <Link className="underline" href="/ipd/ward">My ward</Link>}
      {permits(actor, "admission", "create") && <Link className="underline" href="/ipd/admit">Admit a patient</Link>}
      <Link className="underline" href="/ipd/ward/discharges">Discharges</Link>
      {(permits(actor, "work-item", "update") || permits(actor, "admission", "approve")) && <Link className="underline" href="/ipd/ward/incidents">Incidents</Link>}
      <Link className="underline" href="/icu">Intensive care</Link>
    </nav>
  );
}
