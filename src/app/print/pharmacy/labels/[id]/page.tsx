import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { PrintButton } from "@/modules/patients/components/print-button";
import { atCounter } from "@/modules/pharmacy/components/parts";
import { labelsFor } from "@/modules/pharmacy/service";
import { countCopy } from "@/modules/printing/service";
import { amount, expiryText } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Medicine labels" };

export default async function LabelsPage({ params }: PageProps<"/print/pharmacy/labels/[id]">) {
  await requireUser();
  const { actor, dispenses } = await atCounter(), { id } = await params, data = dispenses ? await labelsFor(actor, id) : null;
  if (!data) return <main className="p-6"><AccessDenied title="Medicine labels" needs="This sale does not exist, or your role does not open it." /></main>;
  const { sale, name, labels } = data;
  await countCopy(actor, "label", id, { patientId: sale.patientId, branchId: sale.branchId });
  return (
    <main className="min-h-screen bg-white p-6 text-black print:min-h-0 print:p-0">
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm print:hidden"><PrintButton /><Link className="underline" href={`/pharmacy/sales/${id}`}>Back to sale</Link><span>One label for each medicine. Fictional data only.</span></div>
      {!labels.length && <p className="text-sm">There is no medicine on this sale.</p>}
      <div className="flex flex-wrap gap-3">{labels.map((l, i) => (
        <section key={i} aria-label={l.name} className="flex w-[80mm] max-w-full break-inside-avoid flex-col gap-1 rounded border border-black p-2 text-xs">
          <p className="font-semibold">{name}</p>
          <p className="text-sm font-bold">{l.name} · {amount(l.quantity)} {l.unit}</p>
          {l.how ? <p className="text-sm">{l.route ? `${l.route}: ` : ""}{l.how}</p> : <p className="border-b border-dotted border-black pt-4">How to take:</p>}
          {l.notes && <p>{l.notes}</p>}{l.cold && <p className="font-semibold">Keep in the refrigerator, not the freezer</p>}
          <p>{l.batches.map((b) => `Batch ${b.number}, use before ${expiryText(b.expiry)}`).join("; ")}</p>
          <p className="border-t pt-1">{sale.branch.hospital.name}, {sale.branch.name}{sale.branch.phone && ` · ${sale.branch.phone}`} · {dateTimeIn(sale.createdAt, sale.branch.timezone)}</p>
        </section>
      ))}</div>
    </main>
  );
}
