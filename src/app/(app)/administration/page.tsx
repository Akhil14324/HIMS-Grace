import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ChooseForm, param } from "@/components/shared/admin";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { ADMIN_LINKS, found } from "@/modules/administration/links";
import { requireUser } from "@/modules/identity/service";
import { SETTINGS, type SettingDefinition, type SettingKey } from "@/modules/settings/catalogue";

export const metadata: Metadata = { title: "Administration" };

export default async function AdministrationPage({ searchParams }: PageProps<"/administration">) {
  await requireUser();
  const actor = await requireActor();
  const q = param(await searchParams, "q").slice(0, 80);
  const allowed = ADMIN_LINKS.map((g) => ({ ...g, links: g.links.filter((l) => permits(actor, ...l.needs, l.installation ? {} : undefined)) })).filter((g) => g.links.length);
  if (!allowed.length) return <AccessDenied title="Administration" needs="Names, prices, rules and access are changed by administrators and the Billing Head." />;

  const groups = q ? allowed.map((g) => ({ ...g, links: g.links.filter((l) => found(q, g.group, l.title, l.about, l.words)) })).filter((g) => g.links.length) : allowed;
  const installation = permits(actor, "setting", "update", {});
  const settings = q && permits(actor, "setting", "update")
    ? (Object.keys(SETTINGS) as SettingKey[]).filter((k) => (installation || SETTINGS[k].scope !== "installation") && found(q, SETTINGS[k].group, SETTINGS[k].label, (SETTINGS[k] as SettingDefinition).help, k))
    : [];

  return (
    <>
      <PageHeader title="Administration" description="Names, prices, rules and access. Every change is recorded." />
      <ChooseForm submit="Find">
        <TextField label="Find a setting" name="q" defaultValue={q} key={q} placeholder="fee, password, refund" className="w-72 max-w-full" />
        {q && <Link className="self-center text-sm underline" href="/administration">Show all</Link>}
      </ChooseForm>
      {settings.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Settings</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="Settings found">
              {settings.map((k) => (
                <li key={k} className="py-2">
                  <Link className="underline" href={`/administration/settings?q=${encodeURIComponent(SETTINGS[k].label)}`}>{SETTINGS[k].label}</Link>
                  <span className="text-muted-foreground"> · {SETTINGS[k].group}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map((g) => (
          <Card key={g.group}>
            <CardHeader><CardTitle>{g.group}</CardTitle></CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3 text-sm">
                {g.links.map((l) => (
                  <li key={l.href}>
                    <Link className="font-medium underline" href={l.href}>{l.title}</Link>
                    <span className="block text-muted-foreground">{l.about}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
      {!groups.length && !settings.length && <p className="text-sm">Nothing matches. Try another word, such as price, password or ward.</p>}
    </>
  );
}
