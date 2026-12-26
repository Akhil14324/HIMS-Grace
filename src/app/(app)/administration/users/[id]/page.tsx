import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ADMIN_ROLES, ROLES } from "@/modules/access/catalogue";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { listBranches, listDepartments } from "@/modules/organization/service";
import * as actions from "@/modules/users/actions";
import { getUser } from "@/modules/users/service";

export const metadata: Metadata = { title: "User" };

export default async function UserPage({ params }: PageProps<"/administration/users/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "user", "read") || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getUser(actor, id);
  if (!user) notFound();

  const installation = permits(actor, "user", "update", {});
  const branches = user.manageable ? await listBranches(actor) : [];
  const departments = (await Promise.all(branches.map(async (b) =>
    (await listDepartments(actor, b.id)).filter((d) => d.isActive).map((d) => ({ id: d.id, label: `${b.name}: ${d.name}` })),
  ))).flat();
  const hospitals = [...new Map(branches.map((b) => [b.hospitalId, b.hospital.name]))];
  const roles = ROLES.filter((r) => r.isActive !== false && (installation || !ADMIN_ROLES.includes(r.code)));

  return (
    <>
      <PageHeader title={user.name} description={`Employee ID ${user.employeeId} · ${user.status.toLowerCase()} · two-step verification ${user.twoFactorEnabled ? "authenticator app" : user._count.passkeys ? "passkey" : "off"}`}>
        <Link className="text-sm underline" href="/administration/users">All users</Link>
      </PageHeader>
      {!user.manageable && <p className="text-sm text-muted-foreground">You cannot change this account. Nobody can change their own, and an account with no role yet is changed only by the administrator who created it or a Super Admin.</p>}
      <Card>
        <CardHeader><CardTitle>Roles</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y" aria-label="Roles">
            {user.userRoles.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {r.role.name}
                  {" · "}{[r.hospital?.name, r.branch?.name, r.department?.name].filter(Boolean).join(", ") || "whole installation"}
                  {r.pendingApproval && " · waiting for approval"}
                </span>
                {user.manageable && <ActionForm action={actions.revokeRole} hidden={{ id: r.id }} submit="Remove role" variant="outline" />}
              </li>
            ))}
            {!user.userRoles.length && <li className="py-2 text-sm text-muted-foreground">No roles. This account can sign in but open no records.</li>}
          </ul>
        </CardContent>
      </Card>
      {user.manageable && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Give a role</CardTitle>
              <CardDescription>
                Fill in only what the role needs. Clinical and administrator roles wait for a second administrator.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={actions.assignRole} hidden={{ userId: id }} submit="Give role">
                <SelectField label="Role" name="roleCode">
                  {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                </SelectField>
                <SelectField label="Hospital" name="hospitalId" defaultValue="">
                  <option value="">—</option>
                  {hospitals.map(([h, name]) => <option key={h} value={h}>{name}</option>)}
                </SelectField>
                <SelectField label="Branch" name="branchId" defaultValue="">
                  <option value="">—</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </SelectField>
                <SelectField label="Department" name="departmentId" defaultValue="">
                  <option value="">—</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                </SelectField>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Account</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3">
              <ActionForm key={user.name} action={actions.updateUser} hidden={{ id }} submit="Save name" variant="outline">
                <TextField label="Full name" name="name" required maxLength={120} defaultValue={user.name} />
              </ActionForm>
              <ActionForm action={actions.resetPassword} hidden={{ id }} submit="Reset password" variant="outline" />
              {(user.twoFactorEnabled || user._count.passkeys > 0) && <ActionForm action={actions.resetSecondStep} hidden={{ id }} submit="Reset two-step verification" variant="outline" />}
              <ActionForm action={actions.setUserActive} hidden={{ id, active: String(user.status !== "ACTIVE") }} submit={user.status === "ACTIVE" ? "Deactivate account" : "Reactivate account"} variant="outline" />
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
