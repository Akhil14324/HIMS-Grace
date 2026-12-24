import type { Metadata } from "next";
import Link from "next/link";
import {
  Ambulance, BedDouble, CalendarDays, CalendarPlus, ClipboardList, FlaskConical,
  Receipt, Stethoscope, UserPlus, Users, BedSingle,
} from "lucide-react";

import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricCard } from "@/modules/dashboard/components/metric-card";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Dashboard" };

const quickActions = [
  { label: "Register patient", href: "/patients/new", icon: UserPlus },
  { label: "Book appointment", href: "/appointments", icon: CalendarPlus },
  { label: "Admit patient", href: "/ipd", icon: BedDouble },
  { label: "Emergency case", href: "/emergency", icon: Ambulance },
  { label: "Lab order", href: "/laboratory", icon: FlaskConical },
  { label: "New bill", href: "/billing", icon: Receipt },
];

export default async function DashboardPage() {
  await requireUser();
  // Without the permission, the button leads to the page that explains who has it.
  const canRegister = permits(await requireActor(), "patient", "create");
  const actions = quickActions.map((a) => (a.href === "/patients/new" && !canRegister ? { ...a, href: "/patients" } : a));

  return (
    <>
      <PageHeader title="Dashboard" description="Hospital activity will appear here" />

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <MetricCard label="Registered patients" icon={Users} />
        <MetricCard label="Today's appointments" icon={CalendarDays} />
        <MetricCard label="OPD patients" icon={Stethoscope} />
        <MetricCard label="Admitted patients" icon={BedDouble} />
        <MetricCard label="Available beds" icon={BedSingle} />
        <MetricCard label="Emergency cases" icon={Ambulance} />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Quick actions</CardTitle>
          <CardDescription>Register patient is built, for reception. The others open placeholder pages.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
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
