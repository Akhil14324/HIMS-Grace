import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/catalogue/actions";
import { listRoutes, MAX_STEPS, routableBranches, VISIT_TYPES } from "@/modules/catalogue/routes";
import { listCatalogue } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { PRIORITIES } from "@/modules/work/policy";

export const metadata: Metadata = { title: "Department routes" };

const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();
const stepNames = (keys: string[], steps: { key: string; service: string }[]) =>
  keys.map((k) => steps.find((s) => s.key === k)?.service ?? k).join(", ");

export default async function RoutingPage({ searchParams }: PageProps<"/administration/routing">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "update")) {
    return <AccessDenied title="Department routes" needs="This needs the Hospital Admin or Super Admin role." />;
  }
  const { branch: asked } = await searchParams;
  const branches = await routableBranches(actor);
  const branch = await shownBranch(branches, typeof asked === "string" ? asked : undefined);
  const [routes, { services }] = await Promise.all([branch ? listRoutes(actor, branch.id) : [], listCatalogue(actor)]);
  const options = services.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>);

  return (
    <>
      <PageHeader title="Department routes" description="The steps a service needs in one branch. A service without a route goes straight to the department that performs it.">
        <Link className="text-sm underline" href="/administration">Administration</Link>
      </PageHeader>
      <form className="flex flex-wrap items-end gap-2">
        <SelectField label="Branch" name="branch" key={branch?.id} defaultValue={branch?.id}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.hospital.name}: {b.name}</option>)}
        </SelectField>
        <Button type="submit" size="sm" variant="outline">Show</Button>
      </form>
      {!branch && <p className="text-sm text-muted-foreground">There is no branch you can set routes for.</p>}
      {branch && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Routes in {branch.name} ({routes.length})</CardTitle>
              <CardDescription>To change a route, switch it off and add the new one. Requests already sent keep their tasks.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm" aria-label="Routes">
                {routes.map((r) => (
                  <li key={r.id} className="flex flex-col gap-2 py-3" aria-label={`Route ${r.code}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-medium">{r.service}</span> ({r.code})
                        <span className="block text-muted-foreground">
                          {r.visitType ? label(r.visitType) : "Any visit"} · {r.priority ? label(r.priority) : "any priority"}
                        </span>
                      </span>
                      <ActionForm action={actions.switchOffRoute} hidden={{ id: r.id }} submit="Switch off" variant="outline" />
                    </div>
                    <ol className="ml-5 list-decimal">
                      {r.steps.map((s) => (
                        <li key={s.key}>
                          {s.service}: {s.departments.length ? s.departments.join(" or ") : <strong className="text-destructive">no department performs this</strong>}
                          <span className="text-muted-foreground">
                            {s.insuredOnly && " · insured patients only"}{!s.isMandatory && " · optional"}
                            {s.dueWithinMinutes && ` · within ${s.dueWithinMinutes} minutes`}
                            {s.after.length > 0 && ` · after ${stepNames(s.after, r.steps)}`}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
                {!routes.length && <li className="py-3 text-muted-foreground">No routes yet.</li>}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>New route</CardTitle>
              <CardDescription>Fill the steps from the top and leave the rest empty. Include the service itself as a step.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={actions.addRoute} hidden={{ branchId: branch.id }} submit="Add route" keep className="flex flex-col items-start gap-4">
                <div className="flex flex-wrap gap-2">
                  <SelectField label="When this is requested" name="serviceId" required defaultValue="">
                    <option value="" disabled>Choose a service</option>{options}
                  </SelectField>
                  <SelectField label="Visit type" name="visitType">
                    <option value="">Any</option>{VISIT_TYPES.map((v) => <option key={v} value={v}>{label(v)}</option>)}
                  </SelectField>
                  <SelectField label="Priority" name="priority">
                    <option value="">Any</option>{PRIORITIES.map((p) => <option key={p} value={p}>{label(p)}</option>)}
                  </SelectField>
                </div>
                {Array.from({ length: MAX_STEPS }, (_, i) => i + 1).map((n) => (
                  <fieldset key={n} className="flex flex-wrap gap-2">
                    <legend className="text-sm text-muted-foreground">Step {n}</legend>
                    <SelectField label={`Step ${n} service`} name={`service${n}`}><option value="">Not used</option>{options}</SelectField>
                    <SelectField label={`Step ${n} is needed`} name={`need${n}`}>
                      <option value="">Always</option><option value="insured">For insured patients</option><option value="optional">If a department performs it</option>
                    </SelectField>
                    <SelectField label={`Step ${n} waits for`} name={`after${n}`}>
                      <option value="">Nothing</option>
                      {n > 1 && <option value="all">All earlier steps</option>}
                      {Array.from({ length: n - 1 }, (_, i) => <option key={i} value={i + 1}>Step {i + 1}</option>)}
                    </SelectField>
                    <TextField label={`Step ${n} due in minutes`} name={`due${n}`} inputMode="numeric" maxLength={5} />
                  </fieldset>
                ))}
              </ActionForm>
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
