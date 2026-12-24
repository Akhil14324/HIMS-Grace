import type { Metadata } from "next";
import Link from "next/link";
import {
  Ambulance, BedDouble, CalendarDays, CalendarPlus, ClipboardList, FlaskConical,
  Receipt, Stethoscope, UserPlus, Users, BedSingle,
} from "lucide-react";

import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MetricCard } from "@/modules/dashboard/components/metric-card";
import { getDashboard } from "@/modules/dashboard/service";
import { requireUser } from "@/modules/identity/service";
import { getSelectedBranchId } from "@/server/branch";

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
  const data = await getDashboard(await getSelectedBranchId());
  const { metrics } = data;

  return (
    <>
      <PageHeader title="Dashboard" description="Hospital activity at a glance">
        <Badge variant="outline" className="border-amber-500 bg-amber-50 text-amber-900">
          Fictional demonstration data
        </Badge>
      </PageHeader>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <MetricCard label="Registered patients" value={metrics.registeredPatients} icon={Users} />
        <MetricCard label="Today's appointments" value={metrics.todaysAppointments} icon={CalendarDays} />
        <MetricCard label="OPD patients" value={metrics.opdPatients} icon={Stethoscope} />
        <MetricCard label="Admitted patients" value={metrics.admittedPatients} icon={BedDouble} />
        <MetricCard label="Available beds" value={metrics.availableBeds} hint={`of ${metrics.totalBeds} beds`} icon={BedSingle} />
        <MetricCard label="Emergency cases" value={metrics.emergencyCases} icon={Ambulance} />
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
              Pending department work: {data.pendingWork}
            </CardTitle>
            <CardDescription>Department activity today</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.departments.map((department) => {
              const total = department.pending + department.completed;
              const percent = Math.round((department.completed / total) * 100);
              return (
                <div key={department.name}>
                  <div className="mb-1 flex flex-wrap justify-between gap-x-2 text-sm">
                    <span className="font-medium">{department.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {department.pending} pending · {department.completed} done
                    </span>
                  </div>
                  <Progress value={percent} aria-label={`${department.name}: ${percent}% complete`} />
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent patient activity</CardTitle>
            <CardDescription>Fictional patients</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>Activity</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recentActivity.map((row) => (
                  <TableRow key={row.uhid}>
                    <TableCell className="tabular-nums">{row.time}</TableCell>
                    <TableCell>
                      <span className="block font-medium">{row.patient}</span>
                      <span className="font-mono text-xs text-muted-foreground">{row.uhid}</span>
                    </TableCell>
                    <TableCell>{row.event}</TableCell>
                    <TableCell><Badge variant="secondary">{row.status}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
