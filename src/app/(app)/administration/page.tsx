import type { Metadata } from "next";
import Link from "next/link";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Administration" };

export default async function AdministrationPage() {
  await requireUser();
  const actor = await requireActor();
  const links = [
    { href: "/administration/users", title: "Users and roles", show: permits(actor, "user", "read") },
    { href: "/administration/organisation", title: "Hospitals, branches and departments", show: permits(actor, "organisation", "create") },
    { href: "/administration/modules", title: "Modules", show: permits(actor, "catalogue", "create") },
    { href: "/administration/services", title: "Services", show: permits(actor, "catalogue", "create") },
    { href: "/administration/routing", title: "Department routes", show: permits(actor, "catalogue", "update") },
    { href: "/administration/requests", title: "Requests not routed", show: permits(actor, "catalogue", "update") },
    { href: "/administration/consent", title: "Consent wording", show: permits(actor, "organisation", "create") },
  ].filter((l) => l.show);

  if (!links.length) return <SectionPlaceholder slug="administration" title="Administration" />;
  return (
    <SectionPlaceholder slug="administration" title="Administration" description="Organisation and user setup work. The rest is planned." badge="Partly built">
      <Card>
        <CardHeader><CardTitle>Setup</CardTitle></CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2 text-sm">
            {links.map((l) => <li key={l.href}><Link className="underline" href={l.href}>{l.title}</Link></li>)}
          </ul>
        </CardContent>
      </Card>
    </SectionPlaceholder>
  );
}
