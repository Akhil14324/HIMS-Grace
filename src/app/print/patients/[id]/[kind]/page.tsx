import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { HospitalMark } from "@/modules/patients/components/hospital-mark";
import { PrintButton } from "@/modules/patients/components/print-button";
import { printDetails } from "@/modules/patients/print";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Registration print" };

export default async function PrintPage({ params }: PageProps<"/print/patients/[id]/[kind]">) {
  await requireUser();
  const actor = await requireActor();
  const { id, kind } = await params;
  if (kind !== "card" && kind !== "acknowledgement") notFound();
  const denied = (needs: string) => (
    <main className="p-6"><AccessDenied title="Registration print" needs={needs} /></main>
  );
  // Decided from the role alone, before anything is looked up.
  if (!permits(actor, "patient", "update")) return denied("Printing needs the Receptionist or Nurse role.");
  const unavailable = "This record does not exist, or your role does not open it.";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return denied(unavailable);

  let details: Awaited<ReturnType<typeof printDetails>>;
  try {
    details = await printDetails(actor, id, kind);
  } catch (error) {
    if (error instanceof Refused) return denied(unavailable);
    if (!(error instanceof Invalid)) throw error;
    return (
      <main className="p-6 text-sm">
        <p>{error.message}</p>
        <Link className="underline" href="/patients">Back to search</Link>
      </main>
    );
  }
  const date = details.registeredOn.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const rows = [
    ["Patient ID", details.uhid], ["Name", details.name], ["Registered at", details.branch], ["Registered on", date],
  ];

  return (
    <main className="min-h-screen bg-white p-6 text-black print:min-h-0 print:p-0">
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm print:hidden">
        <PrintButton />
        <Link className="underline" href={`/patients/${id}`}>Back to patient</Link>
        <span>To save a file, choose &quot;Save as PDF&quot; as the printer. Fictional data only.</span>
      </div>
      {kind === "card" ? (
        // The size of a bank card.
        <section aria-label="Patient ID card" className="flex h-[54mm] w-[86mm] flex-col justify-between rounded-lg border border-black p-3">
          <header className="flex items-center gap-2">
            <HospitalMark code={details.hospitalCode} name={details.hospital} />
            <div>
              <p className="text-sm font-semibold leading-tight">{details.hospital}</p>
              <p className="text-[10px]">Patient ID card</p>
            </div>
          </header>
          <div>
            <p className="truncate text-sm font-medium">{details.name}</p>
            <p className="font-mono text-xl font-bold">{details.uhid}</p>
          </div>
          <p className="text-[10px]">{details.branch} · Registered {date}</p>
        </section>
      ) : (
        <section aria-label="Registration acknowledgement" className="max-w-[170mm] space-y-4">
          <header className="flex items-center gap-3 border-b border-black pb-3">
            <HospitalMark code={details.hospitalCode} name={details.hospital} />
            <div>
              <p className="text-lg font-semibold">{details.hospital}</p>
              <p className="text-sm">Patient registration acknowledgement</p>
            </div>
          </header>
          <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="font-medium">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm">Please bring this Patient ID on every visit. This acknowledges registration only; it is not a consent, a bill or a medical record.</p>
        </section>
      )}
    </main>
  );
}
