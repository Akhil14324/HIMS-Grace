import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { notFound } from "next/navigation";
import * as actions from "@/modules/catalogue/actions";
import { rangeText } from "@/modules/catalogue/ages";
import { getTest, LINE_KINDS } from "@/modules/catalogue/tests";

export const metadata: Metadata = { title: "Laboratory test" };

type Line = NonNullable<Awaited<ReturnType<typeof getTest>>>["testParameters"][number];

const LineFields = ({ of, rank }: { of?: Line; rank: number }) => (
  <>
    <TextField label="Line" name="name" required maxLength={120} defaultValue={of?.name} />
    <SelectField label="Result is" name="kind" defaultValue={of?.kind ?? "NUMBER"}>{Object.entries(LINE_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
    <TextField label="Unit" name="unit" maxLength={30} defaultValue={of?.unit ?? ""} className="w-28" />
    <TextField label="Order" name="rank" type="number" min={1} max={999} defaultValue={of?.rank ?? rank} className="w-20" />
    <TextField label="Second unit" name="secondUnit" maxLength={30} defaultValue={of?.secondUnit ?? ""} className="w-28" />
    <TextField label="Multiply by" name="secondFactor" inputMode="decimal" maxLength={14} defaultValue={of?.secondFactor?.toString() ?? ""} className="w-28" />
    <label className="flex flex-col gap-1 text-sm font-medium">Choices, one on each line<Textarea name="choices" rows={2} defaultValue={of?.choices.join("\n")} className="w-56 font-normal" /></label>
  </>
);

const UnitSelect = ({ name, label }: { name: string; label: string }) => (
  <SelectField label={label} name={name} defaultValue="years"><option value="years">years</option><option value="months">months</option><option value="days">days</option></SelectField>
);

export default async function TestPage({ params }: PageProps<"/administration/tests/[id]">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) return <AccessDenied title="Laboratory test" needs="Tests are set up by a Super Admin. A Hospital Admin may look at them." />;
  const test = await getTest(actor, (await params).id);
  if (!test) notFound();
  const edit = permits(actor, "catalogue", "update", {});
  const setup = test.labTestSetup;
  return (
    <>
      <PageHeader title={test.name} description={`${test.code} · signed reports keep the ranges they were made with`}><Link className="text-sm underline" href="/administration/tests">All tests</Link></PageHeader>
      {!edit && <p className="text-sm text-muted-foreground">Tests are shared by every hospital, so only a Super Admin changes them.</p>}
      <Card>
        <CardHeader><CardTitle>Sample</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {edit ? (
            <ActionForm keep action={actions.saveTestSetup} hidden={{ serviceId: test.id }} submit="Save sample" className="flex flex-wrap items-end gap-3">
              <TextField label="Sample" name="sampleType" required maxLength={60} defaultValue={setup?.sampleType} />
              <TextField label="Container" name="container" maxLength={60} defaultValue={setup?.container ?? ""} />
              <TextField label="Amount" name="volume" maxLength={60} defaultValue={setup?.volume ?? ""} />
              <TextField label="Told to the patient" name="instructions" maxLength={200} placeholder="8 hours without food" defaultValue={setup?.instructions ?? ""} className="w-72 max-w-full" />
              <TextField label="Sent to outside laboratory" name="outsideLab" maxLength={120} defaultValue={setup?.outsideLab ?? ""} />
            </ActionForm>
          ) : <p>{setup ? [setup.sampleType, setup.container, setup.volume, setup.instructions, setup.outsideLab].filter(Boolean).join(" · ") : "Not set up."}</p>}
        </CardContent>
      </Card>
      {test.testParameters.map((line) => (
        <Card key={line.id}>
          <CardHeader>
            <CardTitle>{line.name}{!line.isActive && <Badge variant="outline" className="ml-2">Switched off</Badge>}</CardTitle>
            <CardDescription>{LINE_KINDS[line.kind]}{line.unit && ` · ${line.unit}`}{line.secondUnit && ` · also in ${line.secondUnit}`}{line.choices.length > 0 && ` · ${line.choices.join(", ")}`}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ul className="divide-y" aria-label={`Normal ranges of ${line.name}`}>
              {line.referenceRanges.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                  <span>
                    {r.sex ? r.sex.toLowerCase() : "everyone"}, {rangeText(r.ageFromDays, r.ageToDays)}: {r.textValue ?? `${r.low?.toString() ?? "any"} to ${r.high?.toString() ?? "any"}`}
                    {(r.criticalLow || r.criticalHigh) && ` · dangerous${r.criticalLow ? ` below ${r.criticalLow.toString()}` : ""}${r.criticalLow && r.criticalHigh ? " or" : ""}${r.criticalHigh ? ` above ${r.criticalHigh.toString()}` : ""}`}
                  </span>
                  {edit && <ActionForm action={actions.endRange} hidden={{ id: r.id }} submit="Switch off" variant="outline" />}
                </li>
              ))}
              {!line.referenceRanges.length && <li className="py-1 text-muted-foreground">No normal range, so no result is marked high or low.</li>}
            </ul>
            {edit && (
              <>
                <details>
                  <summary className="w-fit cursor-pointer underline">Add a range</summary>
                  <ActionForm keep="until-saved" action={actions.addRange} hidden={{ parameterId: line.id }} submit="Add range" className="mt-2 flex flex-wrap items-end gap-3">
                    <SelectField label="For" name="sex" defaultValue=""><option value="">Everyone</option><option value="FEMALE">Female</option><option value="MALE">Male</option></SelectField>
                    <TextField label="From age (empty: birth)" name="from" inputMode="decimal" maxLength={6} className="w-40" /><UnitSelect name="fromUnit" label="From age in" />
                    <TextField label="Under age (empty: no limit)" name="to" inputMode="decimal" maxLength={6} className="w-44" /><UnitSelect name="toUnit" label="Under age in" />
                    {line.kind === "NUMBER" ? (
                      <>
                        <TextField label="Dangerously low" name="criticalLow" inputMode="decimal" maxLength={14} className="w-32" /><TextField label="Lowest normal" name="low" inputMode="decimal" maxLength={14} className="w-32" />
                        <TextField label="Highest normal" name="high" inputMode="decimal" maxLength={14} className="w-32" /><TextField label="Dangerously high" name="criticalHigh" inputMode="decimal" maxLength={14} className="w-32" />
                      </>
                    ) : <TextField label="Normal result" name="textValue" maxLength={200} />}
                  </ActionForm>
                </details>
                <details>
                  <summary className="w-fit cursor-pointer underline">Change this line</summary>
                  <ActionForm keep action={actions.updateTestLine} hidden={{ id: line.id, version: line.version }} submit="Save line" variant="outline" className="mt-2 flex flex-wrap items-end gap-3">
                    <LineFields of={line} rank={line.rank} /><CheckField label="In use" name="isActive" defaultChecked={line.isActive} />
                  </ActionForm>
                </details>
              </>
            )}
          </CardContent>
        </Card>
      ))}
      {!test.testParameters.length && <p className="text-sm text-muted-foreground">No lines yet. A result cannot be entered until there is one.</p>}
      {edit && (
        <Card>
          <CardHeader><CardTitle>Add a line</CardTitle></CardHeader>
          <CardContent><ActionForm keep="until-saved" action={actions.addTestLine} hidden={{ serviceId: test.id }} submit="Add line" className="flex flex-wrap items-end gap-3"><LineFields rank={test.testParameters.length + 1} /></ActionForm></CardContent>
        </Card>
      )}
    </>
  );
}
