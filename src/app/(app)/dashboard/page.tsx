import type { Metadata } from "next";
import Link from "next/link";
import {
  Ambulance, BedDouble, CalendarDays, CalendarPlus, ClipboardList, FlaskConical,
  Receipt, Stethoscope, UserPlus, Users, BedSingle, ListOrdered,
} from "lucide-react";

import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";
import { countAppointments } from "@/modules/appointments/service";
import { countVisits } from "@/modules/care/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { countWaiting } from "@/modules/queue/service";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricCard } from "@/modules/dashboard/components/metric-card";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Dashboard" };

const quickActions = [
  { label: "Register patient", href: "/patients/new", icon: UserPlus },
  { label: "Book appointment", href: "/appointments/new", icon: CalendarPlus },
  { label: "Patient queue", href: "/appointments/queue", icon: ListOrdered },
  { label: "Admit patient", href: "/ipd", icon: BedDouble },
  { label: "Emergency case", href: "/emergency", icon: Ambulance },
  { label: "Lab order", href: "/laboratory", icon: FlaskConical },
  { label: "New bill", href: "/billing", icon: Receipt },
];

export default async function DashboardPage() {
  await requireUser();
  const actor = await requireActor();
  // Without the permission, the button leads to the page that explains who has it.
  const fallback: Record<string, string> = {
    ...(permits(actor, "patient", "create") ? {} : { "/patients/new": "/patients" }),
    ...(permits(actor, "appointment", "create") ? {} : { "/appointments/new": "/appointments" }),
  };
  const actions = quickActions.map((a) => ({ ...a, href: fallback[a.href] ?? a.href }));

  // Counted for the branch in the header, and only what the role may read.
  const branch = await shownBranch(await myBranches(actor));
  let appointments: number | undefined, outpatients: number | undefined, waiting: number | undefined;
  if (branch) {
    const { date } = localParts(new Date(), branch.timezone);
    const from = zonedTime(date, 0, branch.timezone);
    const to = zonedTime(addDays(date, 1), 0, branch.timezone);
    if (permits(actor, "appointment", "read")) appointments = await countAppointments(actor, branch.id, from, to);
    if (permits(actor, "visit", "read")) {
      outpatients = await countVisits(actor, branch.id, "OUTPATIENT", from, to);
      waiting = await countWaiting(actor, branch.id, branch.timezone);
    }
  }
  const note = `Today · ${branch?.name}`;

  return (
    <>
      <PageHeader title="Dashboard" description="Today at the branch chosen above" />

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4 2xl:grid-cols-7">
        <MetricCard label="Registered patients" icon={Users} />
        <MetricCard label="Today's appointments" icon={CalendarDays} value={appointments} note={note} />
        <MetricCard label="OPD patients" icon={Stethoscope} value={outpatients} note={note} />
        <MetricCard label="Waiting in queue" icon={ListOrdered} value={waiting} note={note} />
        <MetricCard label="Admitted patients" icon={BedDouble} />
        <MetricCard label="Available beds" icon={BedSingle} />
        <MetricCard label="Emergency cases" icon={Ambulance} />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Quick actions</CardTitle>
          <CardDescription>Registration, appointments and the queue are built. The others open placeholder pages.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {actions.map((action) => (
            <Button key={action.href} variant="outline" asChild className="justify-start">
              <Link href={action.href}><action.icon />{action.label}</Link>
            </Button>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList aria-hidden className="size-4" />
              Pending department work
            </CardTitle>
            <CardDescription>Not available yet. Department work is not counted on this screen.</CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent patient activity</CardTitle>
            <CardDescription>Not available yet.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    </>
  );
}
