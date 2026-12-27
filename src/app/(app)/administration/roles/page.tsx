import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, param } from "@/components/shared/admin";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { ACTION_LETTERS, RESOURCES } from "@/modules/access/catalogue";
import { roleMatrix } from "@/modules/access/roles";
import { words } from "@/modules/settings/catalogue";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import * as actions from "@/modules/users/role-actions";

export const metadata: Metadata = { title: "Role permissions" };
const ACTIONS: Record<string, string> = { R: "See", C: "Add", U: "Change", A: "Approve" };

export default async function RolesPage({ searchParams }: PageProps<"/administration/roles">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "user", "update", {})) return <AccessDenied title="Role permissions" needs="Only a Super Admin sees and changes what each role may do." />;
  const roles = await roleMatrix(actor);
  const asked = param(await searchParams, "role");
  const role = roles.find((r) => r.code === asked && r.editable);
  return (
    <>
      <PageHeader title="Role permissions" description="A change applies at once to everyone with the role, and is recorded."><Back /></PageHeader>
      {role ? (
        <Card>
          <CardHeader>
            <CardTitle>{role.name}</CardTitle>
            <CardDescription>{role.people} people hold it. The place it covers (hospital, branch, department or own patients) stays the same. <Link className="underline" href="/administration/roles">All roles</Link></CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {role.changed && <p>Changed by an administrator. Updating the system leaves these permissions as they are, so a new kind of permission has to be given here by hand.</p>}
            <ActionForm keep key={role.code} action={actions.setRolePermissions} hidden={{ code: role.code, version: role.version }} submit="Save permissions" className="flex flex-col items-start gap-3">
              <table className="text-left" key={JSON.stringify(role.cells)}>
                <thead><tr><th className="py-1 pr-6 font-medium">What</th>{Object.keys(ACTION_LETTERS).map((l) => <th key={l} className="px-3 font-medium">{ACTIONS[l]}</th>)}</tr></thead>
                <tbody>
                  {RESOURCES.map((r) => (
                    <tr key={r} className="border-t">
                      <th className="py-1 pr-6 font-normal">{words(r.replaceAll("-", "_"))}</th>
                      {Object.keys(ACTION_LETTERS).map((l) => <td key={l} className="px-3"><input type="checkbox" className="size-4" name="cell" value={`${r}:${l}`} defaultChecked={role.cells[r].includes(l)} aria-label={`${ACTIONS[l]}: ${words(r.replaceAll("-", "_"))}`} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ActionForm>
            {role.changed && <ActionForm action={actions.resetRolePermissions} hidden={{ code: role.code, version: role.version }} submit="Back to the starting permissions" variant="outline" />}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader><CardTitle>Roles</CardTitle><CardDescription>R see, C add, U change, A approve. The Super Admin&apos;s own role cannot be changed: it never opens patients or bills.</CardDescription></CardHeader>
          <CardContent>
            <Table aria-label="Role permissions">
              <TableHeader><TableRow><TableHead>What</TableHead>{roles.map((r) => <TableHead key={r.code} className="h-auto whitespace-normal py-2 align-bottom">{r.editable ? <Link className="underline" href={`/administration/roles?role=${r.code}`}>{r.name}</Link> : r.name}{r.changed && <span className="block text-xs font-normal">changed</span>}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{RESOURCES.map((resource) => <TableRow key={resource}><TableHead scope="row" className="font-normal">{words(resource.replaceAll("-", "_"))}</TableHead>{roles.map((r) => <TableCell key={r.code} className="font-mono text-xs">{r.cells[resource] || "–"}</TableCell>)}</TableRow>)}</TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
