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
import { PASSWORD_MIN } from "@/modules/identity/policy";
import { OpenLogin } from "@/modules/identity/components/open-login";
import { mayOpenLogins, requireUser } from "@/modules/identity/service";
import { listBranches, listDepartments } from "@/modules/organization/service";
import * as actions from "@/modules/users/actions";
import { UploadField } from "@/modules/images/components/upload-field";
import { imageOf } from "@/modules/images/service";
import { getUser } from "@/modules/users/service";

export const metadata: Metadata = { title: "User" };

export default async function UserPage({ params }: PageProps<"/administration/users/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "user", "read") || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getUser(actor, id);
  if (!user) notFound();

  const me = await requireUser();
  const opens = user.status === "ACTIVE" && id !== me.id && await mayOpenLogins(me);
  const installation = permits(actor, "user", "update", {});
  const branches = user.manageable ? await listBranches(actor) : [];
  const signatureId = await imageOf({ userId: id });
  const departments = (await Promise.all(branches.map(async (b) =>
    (await listDepartments(actor, b.id)).filter((d) => d.isActive).map((d) => ({ id: d.id, label: `${b.name}: ${d.name}` })),
  ))).flat();
  const hospitals = [...new Map(branches.map((b) => [b.hospitalId, b.hospital.name]))];
  const roles = ROLES.filter((r) => r.isActive !== false && (installation || !ADMIN_ROLES.includes(r.code)));

  return (
    <>
      <PageHeader title={user.name} description={`Employee ID ${user.employeeId} · ${user.status.toLowerCase()} · two-step verification ${user.twoFactorEnabled ? "authenticator app" : user._count.passkeys ? "passkey" : "off"}`}>
        {opens && <OpenLogin userId={id} name={user.name} />}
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
              <ActionForm keep action={actions.updateContact} hidden={{ id }} submit="Save details" variant="outline">
                <TextField label="Employee ID" name="employeeId" required maxLength={40} defaultValue={user.employeeId} />
                <TextField label="Email (optional)" name="email" type="email" maxLength={200} defaultValue={user.emailIsPlaceholder ? "" : user.email} />
                <TextField label="Phone" name="phone" type="tel" maxLength={20} defaultValue={user.phone ?? ""} />
                <p className="basis-full text-sm text-muted-foreground">They sign in with the employee ID, so tell them when it changes.</p>
              </ActionForm>
              <ActionForm action={actions.resetPassword} hidden={{ id }} submit="Reset password" variant="outline" />
              <ActionForm keep="until-saved" action={actions.setTemporaryPassword} hidden={{ id }} submit="Set temporary password" variant="outline">
                <TextField label={`or type a temporary password (${PASSWORD_MIN} or more characters)`} name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={128} className="w-72 max-w-full" />
              </ActionForm>
              {(user.twoFactorEnabled || user._count.passkeys > 0) && <ActionForm action={actions.resetSecondStep} hidden={{ id }} submit="Reset two-step verification" variant="outline" />}
              <ActionForm action={actions.setUserActive} hidden={{ id, active: String(user.status !== "ACTIVE") }} submit={user.status === "ACTIVE" ? "Deactivate account" : "Reactivate account"} variant="outline" />
            </CardContent>
          </Card>
          {user.userRoles.some((r) => r.role.code === "DOCTOR") && (
            <Card>
              <CardHeader>
                <CardTitle>Doctor&apos;s details</CardTitle>
                <CardDescription>Printed on prescriptions and reports.{permits(actor, "price", "update") && <> Fees are <Link className="underline" href={`/administration/fees?q=${encodeURIComponent(user.employeeId)}`}>set separately</Link>.</>}</CardDescription>
              </CardHeader>
              <CardContent>
                <ActionForm keep action={actions.updateDoctorProfile} hidden={{ id, version: user.doctorProfile?.version ?? 0 }} submit="Save doctor's details" variant="outline">
                  <TextField label="Registration number" name="registrationNumber" maxLength={120} defaultValue={user.doctorProfile?.registrationNumber ?? ""} />
                  <TextField label="Qualification" name="qualification" maxLength={120} defaultValue={user.doctorProfile?.qualification ?? ""} />
                  <TextField label="Speciality" name="speciality" maxLength={120} defaultValue={user.doctorProfile?.speciality ?? ""} />
                </ActionForm>
                <div className="mt-4 flex flex-wrap items-center gap-4 border-t pt-4">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served to this person only */}
                  {signatureId ? <img src={`/api/images/${signatureId}`} alt="Signature" className="h-14 max-w-48 object-contain" /> : <p className="text-sm text-muted-foreground">No signature picture yet.</p>}
                  <ActionForm action={actions.setSignature} hidden={{ id }} submit={signatureId ? "Replace signature" : "Add signature"} variant="outline"><UploadField label="Signature" hint="PNG or JPEG, up to 0.3 MB. Papers already signed do not change." /></ActionForm>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  );
}
