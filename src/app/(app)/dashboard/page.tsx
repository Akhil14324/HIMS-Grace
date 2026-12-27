import type { Metadata } from "next";
import Link from "next/link";
import {
  Ambulance, BedDouble, BedSingle, CalendarDays, CalendarPlus, FlaskConical, IndianRupee, ListOrdered, PackageOpen, Pill, Receipt, ScanLine,
  ShieldCheck, Stethoscope, UserPlus, Users, type LucideIcon,
} from "lucide-react";

import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Action, Resource } from "@/modules/access/catalogue";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { MetricCard } from "@/modules/dashboard/components/metric-card";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { todaysFigures, type FigureKey } from "@/modules/reports/dashboard";

export const metadata: Metadata = { title: "Dashboard" };

const CARDS: [FigureKey, string, LucideIcon][] = [
  ["patients", "Registered patients", Users], ["appointments", "Today's appointments", CalendarDays], ["outpatients", "OPD patients", Stethoscope], ["waiting", "Waiting in queue", ListOrdered],
  ["admitted", "Admitted patients", BedDouble], ["beds", "Available beds", BedSingle], ["emergency", "Emergency cases", Ambulance],
  ["collections", "Collections", IndianRupee], ["laboratory", "Laboratory tests", FlaskConical], ["radiology", "Scans", ScanLine], ["prescriptions", "Prescriptions waiting", Pill], ["stock", "Stock alerts", PackageOpen], ["approvals", "Approvals waiting", ShieldCheck],
];
/** Shown to someone without a role, so that the screen is not blank. */
const FIRST = 7;

/** Shown to those who may do it. */
const ACTIONS: { label: string; href: string; icon: LucideIcon; needs: [Resource, Action]; without?: string }[] = [
  { label: "Register patient", href: "/patients/new", icon: UserPlus, needs: ["patient", "create"], without: "/patients" },
  { label: "Book appointment", href: "/appointments/new", icon: CalendarPlus, needs: ["appointment", "create"], without: "/appointments" },
  { label: "Patient queue", href: "/appointments/queue", icon: ListOrdered, needs: ["queue", "update"] },
  { label: "Admit patient", href: "/ipd", icon: BedDouble, needs: ["admission", "create"] },
  { label: "Emergency case", href: "/emergency", icon: Ambulance, needs: ["visit", "create"] },
  { label: "Lab order", href: "/laboratory", icon: FlaskConical, needs: ["result", "read"] },
  { label: "New bill", href: "/billing", icon: Receipt, needs: ["billing", "create"] },
];

export default async function DashboardPage() {
  await requireUser();
  const actor = await requireActor();
  // Counted for the branch in the header, and only what the role may read.
  const branch = await shownBranch(await myBranches(actor));
  const figures = new Map(branch ? (await todaysFigures(actor, branch)).map((f) => [f.key, f]) : []);
  const cards = figures.size ? CARDS.filter(([key]) => figures.has(key)) : CARDS.slice(0, FIRST);
  const may = ACTIONS.filter((a) => permits(actor, ...a.needs));
  // Without a role, each button leads to the page that explains who may use it.
  const actions = figures.size ? may : ACTIONS.map((a) => ({ ...a, href: a.without ?? a.href }));

  return (
    <>
      <PageHeader title="Dashboard" description={branch ? `${branch.name}, ${branch.hospital.name}` : "Today at the branch chosen above"} />
      <section aria-label="Key figures" className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 lg:grid-cols-4">
        {cards.map(([key, label, icon]) => <MetricCard key={key} label={label} icon={icon} figure={figures.get(key)} />)}
      </section>
      {actions.length > 0 && <Card>
        <CardHeader><CardTitle>Quick actions</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
          {actions.map((action) => (
            <Button key={action.href} variant="outline" asChild className="justify-start">
              <Link href={action.href}><action.icon aria-hidden />{action.label}</Link>
            </Button>
          ))}
        </CardContent>
      </Card>}
    </>
  );
}
