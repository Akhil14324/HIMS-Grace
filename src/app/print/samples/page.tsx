import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { barcodePath } from "@/modules/laboratory/barcode";
import { ageInDays } from "@/modules/laboratory/policy";
import { sampleLabels } from "@/modules/laboratory/service";
import { PrintButton } from "@/modules/patients/components/print-button";
import { ageText } from "@/modules/results/policy";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Sample labels" };

const HEIGHT = 34;

export default async function SampleLabelsPage({ searchParams }: PageProps<"/print/samples">) {
  await requireUser();
  const actor = await requireActor();
  const { id = [], order } = await searchParams;
  const labels = await orRefused(sampleLabels(actor, [id].flat()));
  if (!labels) return <main className="p-6"><AccessDenied title="Sample labels" needs="These samples do not exist, were rejected, or are not for your laboratory or department." /></main>;
  return (
    <main className="min-h-screen bg-white p-6 text-black print:min-h-0 print:p-0">
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm print:hidden">
        <PrintButton />
        <Link className="underline" href={typeof order === "string" && /^[0-9a-f-]{36}$/i.test(order) ? `/laboratory/collect/${order}` : "/laboratory"}>Back</Link>
        <span>Label size 70 × 35 mm. Fictional data only.</span>
      </div>
      {labels.map((s) => {
        const { path, width } = barcodePath(s.number, HEIGHT);
        const age = ageText(s.patient.dateOfBirth ? ageInDays(s.patient.dateOfBirth, localParts(s.createdAt, s.branch.timezone).date) : null);
        const requests = s.sampleRequests.map((r) => r.serviceRequest);
        return (
          <section key={s.id} aria-label={`Label ${s.number}`} className="mb-4 flex h-[35mm] w-[70mm] break-after-page flex-col justify-between overflow-hidden border border-dashed border-black/40 p-[1.5mm] text-[8pt] leading-tight print:mb-0 print:border-0">
            <p className="truncate font-bold">{s.patient.givenName} {s.patient.familyName}</p>
            <p className="truncate">{s.patient.uhid} · {age} · {s.patient.sex.toLowerCase()}{requests.some((r) => r.priority !== "ROUTINE") ? " · URGENT" : ""}</p>
            {/* As wide as the label, so that the thinnest bar is a quarter of a millimetre. */}
            <svg role="img" aria-label={`Barcode of ${s.number}`} viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" className="h-[11mm] w-full" shapeRendering="crispEdges"><path d={path} fill="black" /></svg>
            <p className="font-mono font-bold">{s.number}{s.copy > 1 ? " (copy)" : ""}</p>
            <p className="truncate">{s.sampleType} · {dateTimeIn(s.createdAt, s.branch.timezone)}</p>
            <p className="truncate">{requests.map((r) => r.service.name).join(", ")}</p>
          </section>
        );
      })}
    </main>
  );
}
