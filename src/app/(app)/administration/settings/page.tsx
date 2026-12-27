import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, ChooseForm, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { found } from "@/modules/administration/links";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/settings/actions";
import { showSetting, words } from "@/modules/settings/catalogue";
import { settingHistory, settingsAt, type SettingView } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Settings" };

const ORIGIN = { branch: "Set for this branch", hospital: "Set for the hospital", installation: "Set for the whole installation", default: "Starting value" };

/** The right box for the kind of value. Its key changes with the value, so it shows what is in force. */
function ValueField({ setting: s }: { setting: SettingView }) {
  const d = s.definition;
  const label = `New value: ${d.label}`;
  const key = JSON.stringify(s.value);
  if (d.type === "boolean" || d.type === "choice") {
    const choices = d.type === "boolean" ? [["true", "Yes"], ["false", "No"]] : d.choices!.map((c) => [c, words(c)]);
    return <SelectField key={key} label={label} name="value" defaultValue={String(s.value)}>{choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>;
  }
  if (d.type === "list" && d.allowed) {
    return (
      <fieldset key={key} className="flex max-w-xl flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-sm font-medium">{label}</legend>
        {d.allowed.map((a) => (
          <label key={a} className="flex items-center gap-2"><input type="checkbox" name="value" value={a} defaultChecked={(s.value as string[]).includes(a)} /> {words(a)}</label>
        ))}
      </fieldset>
    );
  }
  if (d.type === "list") {
    const lines = s.value as string[];
    return (
      <label key={key} className="flex w-96 max-w-full flex-col gap-1 text-sm font-medium">
        {label} (one on each line)
        <Textarea name="value" defaultValue={lines.join("\n")} rows={Math.min(12, lines.length + 2)} className="font-normal" />
      </label>
    );
  }
  return <TextField key={key} label={label} name="value" required defaultValue={String(s.value)} {...(d.type === "text" ? { maxLength: 200 } : { type: "number", min: d.min, max: d.max, step: d.type === "integer" ? 1 : "0.01" })} />;
}

export default async function SettingsPage({ searchParams }: PageProps<"/administration/settings">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "setting", "update")) return <AccessDenied title="Settings" needs="Settings are changed by a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "setting", "update");
  const installation = permits(actor, "setting", "update", {});
  const places = [
    ...(installation ? [{ id: "all", label: "Whole installation", hospitalId: "", branchId: "", timezone: "Asia/Kolkata" }] : []),
    ...hospitals.flatMap((h) => [
      { id: h.id, label: h.name, hospitalId: h.id, branchId: "", timezone: h.timezone },
      ...h.branches.map((b) => ({ id: b.id, label: `${h.name}: ${b.name}`, hospitalId: h.id, branchId: b.id, timezone: b.timezone })),
    ]),
  ];
  const place = places.find((p) => p.id === param(raw, "place")) ?? places[0];
  if (!place) return <AccessDenied title="Settings" needs="No hospital you administer is switched on." />;
  const q = param(raw, "q").slice(0, 80);
  const open = param(raw, "history");
  const at = { hospitalId: place.hospitalId || null, branchId: place.branchId || null };
  const all = await settingsAt(actor, at);
  const shown = all.filter((s) => !q || found(q, s.definition.group, s.definition.label, s.definition.help, s.key));
  const history = shown.some((s) => s.key === open) ? await settingHistory(actor, open, at) : [];
  const keep = { place: place.id, q };
  const groups = [...Map.groupBy(shown, (s) => s.definition.group)];

  return (
    <>
      <PageHeader title="Settings" description="A change applies to new work at once, or from the day you choose. Earlier values are kept."><Back /></PageHeader>
      <ChooseForm>
        <SelectField label="Settings for" name="place" defaultValue={place.id} key={place.id}>
          {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </SelectField>
        <TextField label="Find a setting" name="q" defaultValue={q} key={q} />
      </ChooseForm>
      {place.branchId && <p className="text-sm text-muted-foreground">Only the settings a branch may have of its own are here. The others are set for the hospital.</p>}
      {groups.map(([group, settings]) => (
        <Card key={group}>
          <CardHeader><CardTitle>{group}</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label={`${group} settings`}>
              {settings.map((s) => (
                <li key={s.key} id={s.key} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="font-medium">{s.definition.label}</span>
                    <span className="max-w-xl break-words">{showSetting(s.key, s.value)}</span>
                  </div>
                  {s.definition.help && <p className="text-muted-foreground">{s.definition.help}</p>}
                  <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    <Badge variant={s.origin === "default" ? "outline" : "secondary"}>{ORIGIN[s.origin]}</Badge>
                    {s.changedAt && <span>{s.changedBy ?? "Unknown"}, {dateTimeIn(s.changedAt, place.timezone)}</span>}
                    {s.origin !== "default" && <span>Starting value: {showSetting(s.key, s.definition.default)}</span>}
                    {s.next && <span className="font-medium text-foreground">From {dateTimeIn(s.next.from, place.timezone)}: {showSetting(s.key, s.next.value)}</span>}
                  </p>
                  <details>
                    <summary className="w-fit cursor-pointer underline">Change</summary>
                    <div className="mt-2 flex flex-col gap-3">
                      <ActionForm keep action={actions.saveSetting} hidden={{ key: s.key, hospitalId: place.hospitalId, branchId: place.branchId }} submit="Save" className="flex flex-wrap items-end gap-3">
                        <ValueField setting={s} />
                        <TextField label="From (empty means now)" name="from" type="date" />
                      </ActionForm>
                      {s.origin !== "default" && <ActionForm action={actions.resetSetting} hidden={{ key: s.key, hospitalId: place.hospitalId, branchId: place.branchId }} submit="Back to the starting value" variant="outline" />}
                    </div>
                  </details>
                  {open === s.key ? (
                    <div className="mt-1 rounded-md border p-3">
                      <p className="font-medium">Earlier values here <Link className="font-normal underline" href={withParams("/administration/settings", keep)} scroll={false}>Hide</Link></p>
                      <ul className="divide-y" aria-label={`History of ${s.definition.label}`}>
                        {history.map((h) => <li key={h.id} className="py-1">{showSetting(s.key, h.value)} · from {dateTimeIn(h.from, place.timezone)} · {h.changedBy ?? "Unknown"}, {dateTimeIn(h.changedAt, place.timezone)}</li>)}
                        {!history.length && <li className="py-1 text-muted-foreground">Never changed here.</li>}
                      </ul>
                    </div>
                  ) : <Link className="w-fit underline" href={withParams("/administration/settings", keep, { history: s.key })} scroll={false}>History</Link>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
      {!groups.length && <p className="text-sm">No setting matches. Clear the search box to see them all.</p>}
    </>
  );
}
