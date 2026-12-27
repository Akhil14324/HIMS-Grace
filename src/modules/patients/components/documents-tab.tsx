import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { permits, type Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { UploadField } from "@/modules/images/components/upload-field";

import * as actions from "../actions";
import { listDocuments } from "../documents";

/** Reports, scans and prescriptions from elsewhere. */
export async function DocumentsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  const mayAdd = permits(actor, "clinical-history", "create");
  if (!mayAdd && !permits(actor, "clinical-history", "read")) return <p className="text-sm">Your role does not show papers a patient brought.</p>;
  const { rows, onlyOwn } = await listDocuments(actor, patientId);
  return (
    <>
      {mayAdd && (
        <Card>
          <CardHeader><CardTitle>Add a paper</CardTitle><CardDescription>A report, scan or prescription from elsewhere. A pregnancy scan from outside must not show or tell the sex of the child.</CardDescription></CardHeader>
          <CardContent>
            <ActionForm action={actions.addDocument} hidden={{ patientId }} submit="Add paper" keep="until-saved" className="flex flex-wrap items-end gap-3">
              <TextField label="What it is" name="title" required maxLength={120} placeholder="CT abdomen, City Scans" className="w-72 max-w-full" />
              <TextField label="Date on the paper" name="date" type="date" className="w-40" />
              <UploadField label="File" hint="PDF, JPEG or PNG, up to 2.5 MB" accept="application/pdf,image/jpeg,image/png" />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Papers brought ({rows.length})</CardTitle>{onlyOwn && <CardDescription>You see the papers you added. Doctors and nurses see them all.</CardDescription>}</CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Papers brought">
            {rows.map((d) => (
              <li key={d.id} className="flex flex-col gap-1 py-2">
                <p><a className="font-medium underline" href={`/api/images/${d.id}`} target="_blank" rel="noopener">{d.title}</a>{d.contentType === "application/pdf" && " (PDF)"}
                  <span className="text-muted-foreground">{d.documentDate && ` · dated ${dayText(d.documentDate.toISOString().slice(0, 10))}`} · added {dateTimeIn(d.createdAt, d.branch!.timezone)}{d.by && ` by ${d.by}`}, {d.branch!.name}</span></p>
                {d.mayRemove && (
                  <details><summary className="w-fit cursor-pointer text-muted-foreground underline">Added by mistake</summary>
                    <ActionForm action={actions.removeDocument} hidden={{ patientId, documentId: d.id }} submit="Remove" variant="outline" className="mt-2 flex flex-wrap items-end gap-2"><TextField label={`Why ${d.title} is removed`} name="reason" required maxLength={300} /></ActionForm></details>
                )}
              </li>
            ))}
            {!rows.length && <li className="py-2 text-muted-foreground">None added yet.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
