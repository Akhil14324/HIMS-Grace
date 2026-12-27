import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { isDate, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { BookingForm } from "@/modules/theatre/components/booking-form";
import { bookingChoices, mayBook, mayOpenTheatre, patientsToBook } from "@/modules/theatre/service";

export const metadata: Metadata = { title: "Book a surgery" };
const NEEDS = "Surgeries are booked by the doctors and nurses of a surgical department.";

export default async function NewBookingPage({ searchParams }: PageProps<"/operation-theatre/new">) {
  await requireUser();
  const actor = await requireActor();
  const query = await searchParams;
  const date = typeof query.date === "string" && isDate(query.date) ? query.date : undefined;
  if (!mayOpenTheatre(actor)) return <AccessDenied title="Book a surgery" needs={NEEDS} />;

  if (typeof query.visit !== "string") {
    const branch = await shownBranch(await myBranches(actor));
    if (!branch || !(await mayBook(actor, branch.id))) return <AccessDenied title="Book a surgery" needs={NEEDS} />;
    const visits = await patientsToBook(actor, branch.id);
    return (
      <>
        <PageHeader title="Book a surgery" description="Choose the patient: admitted, or here on a visit, and in your care." />
        <Card><CardContent>
          <ul className="divide-y text-sm" aria-label="Patients">
            {visits.map((v) => (
              <li key={v.id} className="flex flex-wrap gap-x-4 py-2">
                <Link className="font-medium underline" href={`/operation-theatre/new?visit=${v.id}${date ? `&date=${date}` : ""}`}>{v.patient.name}</Link>
                <span className="text-muted-foreground">{v.patient.uhid} · {v.admission ? `Admission ${v.admission.number}` : `Visit ${v.visitNumber}`}</span>
              </li>
            ))}
            {!visits.length && <li className="py-2 text-muted-foreground">No patient in your care is admitted or on a visit now.</li>}
          </ul>
        </CardContent></Card>
      </>
    );
  }

  let choices: Awaited<ReturnType<typeof bookingChoices>>;
  try {
    choices = await bookingChoices(actor, query.visit);
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return <AccessDenied title="Book a surgery" needs={error.message} />;
  }
  const { visit, patient, ...rest } = choices;
  if (!patient || !rest.departments.length) return <AccessDenied title="Book a surgery" needs={NEEDS} />;
  const today = localParts(new Date(), visit.branch.timezone).date;
  return (
    <>
      <PageHeader title="Book a surgery" description={`${patient.name} · ${patient.uhid}`}><Link className="text-sm underline" href="/operation-theatre">Theatre calendar</Link></PageHeader>
      <Card>
        <CardHeader><CardTitle>Booking</CardTitle><CardDescription>{visit.admission ? `Admission ${visit.admission.number}` : `Visit ${visit.visitNumber}, not admitted`}</CardDescription></CardHeader>
        <CardContent><BookingForm visitId={visit.id} requestKey={randomUUID()} me={actor.userId} today={today} date={date && date >= today ? date : undefined} {...rest} /></CardContent>
      </Card>
    </>
  );
}
