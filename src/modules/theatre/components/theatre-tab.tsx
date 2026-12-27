import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";

import { bookingsOf, mayBook } from "../service";
import { BookingTable } from "./lists";

/** An in-patient's surgeries, for the admission page. */
export async function TheatreTab({ actor, admission }: { actor: Actor; admission: { id: string; visitId: string; branchId: string; status: string; branch: { timezone: string } } }) {
  const [rows, book] = await Promise.all([bookingsOf(actor, { admissionId: admission.id }), admission.status === "ADMITTED" ? mayBook(actor, admission.branchId) : false]);
  return (
    <Card>
      <CardHeader><CardTitle>Surgeries</CardTitle><CardDescription>Open one for its consents, checklists, anaesthesia record and note.</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {book && <Link className="underline" href={`/operation-theatre/new?visit=${admission.visitId}`}>Book a surgery</Link>}
        <BookingTable rows={rows} zone={admission.branch.timezone} label="Surgeries of this admission" empty="No surgery in this admission." withDate />
      </CardContent>
    </Card>
  );
}
