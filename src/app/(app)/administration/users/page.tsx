import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { OpenLogin } from "@/modules/identity/components/open-login";
import { mayOpenLogins, requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/users/actions";
import { listPendingRoles, listUsers } from "@/modules/users/service";

export const metadata: Metadata = { title: "Users and roles" };

export default async function UsersPage({ searchParams }: PageProps<"/administration/users">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "user", "read")) notFound();
  const { q, status } = await searchParams;
  const me = await requireUser();
  const opens = await mayOpenLogins(me);
  const query = typeof q === "string" ? q : "";
  const state = typeof status === "string" ? status : "";
  const users = await listUsers(actor, query, state);
  const pending = permits(actor, "user", "update") ? await listPendingRoles(actor) : [];

  return (
    <>
      <PageHeader title="Users and roles" description="Accounts are created here. There is no public sign-up." />
      {pending.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Roles waiting for your approval</CardTitle>
            <CardDescription>Check the person and the place before approving.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {pending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <Link className="underline" href={`/administration/users/${r.user.id}`}>{r.user.name}</Link> ({r.user.employeeId}) · {r.role.name}
                    {" · "}{[r.hospital?.name, r.branch?.name, r.department?.name].filter(Boolean).join(", ") || "whole installation"}
                  </span>
                  <ActionForm action={actions.approveRole} hidden={{ id: r.id }} submit="Approve" />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {permits(actor, "user", "create") && (
        <Card>
          <CardHeader><CardTitle>New account</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.createUser} submit="Create account">
              <TextField label="Employee ID" name="employeeId" required maxLength={40} />
              <TextField label="Full name" name="name" required maxLength={120} />
              <TextField label="Email (optional)" name="email" type="email" maxLength={200} />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Accounts</CardTitle>
          <CardDescription>Newest first, up to 100.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form className="flex gap-2">
            <Input name="q" aria-label="Find by name or employee ID" placeholder="Name or employee ID" defaultValue={query} className="max-w-xs" />
            <select name="status" aria-label="Account status" defaultValue={state} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All accounts</option>
              <option value="active">Active</option>
              <option value="off">Deactivated</option>
            </select>
            <Button type="submit" variant="outline">Find</Button>
          </form>
          <ul className="divide-y" aria-label="Accounts">
            {users.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <Link className="underline" href={`/administration/users/${u.id}`}>{u.name}</Link>
                <span className="flex flex-wrap items-center gap-3 text-muted-foreground">{u.employeeId} · {u.status.toLowerCase()}{opens && u.status === "ACTIVE" && u.id !== me.id && <OpenLogin userId={u.id} name={u.name} />}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
