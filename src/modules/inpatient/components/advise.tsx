/** For the consultation page: advise admission, or see what was advised. Include as <AdviseAdmission actor={actor} encounterId={id} />. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { permits, type Actor } from "@/modules/access/service";

import * as actions from "../actions";
import { daysLabel } from "../policy";
import { adviceOf } from "../service";

export async function AdviseAdmission({ actor, encounterId }: { actor: Actor; encounterId: string }) {
  if (!permits(actor, "admission", "read")) return null;
  const found = await adviceOf(actor, encounterId);
  if (!found) return null;
  const { admission, request, bedTypes } = found;
  const mayAdvise = permits(actor, "admission", "create", { branchId: found.branchId }) && permits(actor, "encounter", "approve", { branchId: found.branchId });
  if (!admission && !request && !mayAdvise) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Admission</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {admission ? <p>Admitted: <Link className="underline" href={`/ipd/admissions/${admission.id}`}>{admission.number}</Link></p>
          : request ? (
            <>
              <p><Badge variant="secondary">Admission advised</Badge> {request.reason} · {request.department.name}, {request.doctor.name} · expected stay {daysLabel(request.expectedDays)}{request.bedType ? ` · ${request.bedType.name}` : ""}</p>
              {mayAdvise && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">Cancel this advice</summary>
                  <ActionForm action={actions.cancelAdvice} hidden={{ id: request.id, version: request.version }} submit="Cancel advice" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                    <TextField label="Reason" name="reason" required maxLength={300} />
                  </ActionForm>
                </details>
              )}
            </>
          ) : (
            <details>
              <summary className="cursor-pointer font-medium">Advise admission</summary>
              <ActionForm keep action={actions.adviseAdmission} hidden={{ encounterId }} submit="Advise admission" className="mt-2 flex flex-wrap items-end gap-2">
                <TextField label="Reason or provisional diagnosis" name="reason" required maxLength={300} className="w-72 max-w-full" />
                <TextField label="Expected days" name="expectedDays" type="number" min={1} max={365} className="w-28" />
                <SelectField label="Bed type" name="bedTypeId">
                  <option value="">Any</option>
                  {bedTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </SelectField>
                <SelectField label="How soon" name="priority">
                  <option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option>
                </SelectField>
              </ActionForm>
            </details>
          )}
      </CardContent>
    </Card>
  );
}
