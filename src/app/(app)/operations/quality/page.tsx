import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Empty, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import * as actions from "@/modules/quality/actions";
import { InfectionFields, InfectionForm, QUALITY_ROLES, QualityNav } from "@/modules/quality/components/parts";
import { INFECTION_LABEL } from "@/modules/quality/policy";
import { antibioticsToReview, infections, keepsQuality } from "@/modules/quality/service";

export const metadata: Metadata = { title: "Quality" };
const on = (d: Date) => dayText(d.toISOString().slice(0, 10));

export default async function QualityPage({ searchParams }: PageProps<"/operations/quality">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "quality", "read") ? await shownBranch(await branchesWith(actor, "quality", "read")) : null;
  if (!branch) return <AccessDenied title="Quality" needs={QUALITY_ROLES} />;
  const closed = (await searchParams).closed === "1", keeps = keepsQuality(actor, branch), today = localParts(new Date(), branch.timezone).date;
  const [cases, review] = await Promise.all([infections(actor, branch.id, closed), keeps ? antibioticsToReview(actor, branch.id) : null]);
  const ward = permits(actor, "admission", "read");
  return (
    <>
      <PageHeader title="Infection control" description={branch.name}><QualityNav keeps={keeps} /></PageHeader>
      <Section title={`${closed ? "Closed" : "Open"} cases (${cases.length})`} note={keeps ? undefined : "What you reported, and what concerns your in-patients. Report a new one from the patient's admission, under Nursing."}>
        <Link className="w-fit underline" href={closed ? "/operations/quality" : "/operations/quality?closed=1"}>{closed ? "Open cases" : "Closed cases"}</Link>
        <ul className="divide-y" aria-label="Infections">
          {cases.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 py-3">
              <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{INFECTION_LABEL[c.kind]}</span><span>{c.patient ? `${c.patient.name} · ${c.patient.uhid}` : "Patient not open to your role"}</span>{c.isolation && <Badge variant="destructive">Nurse apart</Badge>}{c.multiResistant && <Badge variant="destructive">Resistant germ</Badge>}{c.notifiable && <Badge variant={c.authorityToldOn ? "outline" : "destructive"}>{c.authorityToldOn ? `Authority told ${on(c.authorityToldOn)}` : "Authority not told yet"}</Badge>}</p>
              <p className="whitespace-pre-wrap">{c.organism && <span className="font-medium">{c.organism}. </span>}{c.details}</p>
              <p className="text-muted-foreground">{[c.number, `began ${on(c.onsetOn)}`, c.department?.name, c.by && `reported by ${c.by}`].filter(Boolean).join(" · ")}{ward && c.admission && <> · <Link className="underline" href={`/ipd/admissions/${c.admission.id}`}>{c.admission.number}</Link></>}</p>
              {c.closeNote && <p>Closed by {c.closedBy}: {c.closeNote}</p>}
              {c.mayUpdate && <More label="Change"><ActionForm keep key={c.version} action={actions.updateInfection} hidden={{ id: c.id, version: c.version }} submit="Save" variant="outline" className={row}><InfectionFields of={c} today={today} /></ActionForm></More>}
              {c.mayClose && <More label="Close"><ActionForm action={actions.closeInfection} hidden={{ id: c.id, version: c.version }} submit="Close case" variant="outline" className={row}><TextField label="How it ended" name="note" required maxLength={1000} className="w-96 max-w-full" /></ActionForm></More>}
            </li>
          ))}
          {!cases.length && <li className="py-2 text-muted-foreground">None.</li>}
        </ul>
      </Section>
      {keeps && !closed && <Section title="Report an infection"><InfectionForm branchId={branch.id} today={today} /></Section>}
      {review && !closed && (
        <Section title={`Antibiotics to review (${review.rows.length})`} note={`In-patients on the same antibiotic for more than ${review.hours} hours. Ask their doctor whether it is still needed.`}>
          {review.rows.length ? <ul className="divide-y" aria-label="Antibiotics to review">{review.rows.map((r) => <li key={r.admissionId + r.medicine} className="flex flex-wrap gap-x-3 py-1.5"><span className="font-medium">{r.medicine}</span><span>{r.days} days</span><span className="text-muted-foreground">{r.patient ? `${r.patient.name} · ${r.patient.uhid}` : ""} · {r.number}</span></li>)}</ul> : <Empty>None.</Empty>}
        </Section>
      )}
    </>
  );
}
