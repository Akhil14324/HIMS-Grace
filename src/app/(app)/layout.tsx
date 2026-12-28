import { cookies } from "next/headers";

import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { TabletCollapse } from "@/components/layout/tablet-collapse";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { signOutAction } from "@/modules/identity/actions";
import { DEMO_PASSWORD_ONLY } from "@/modules/identity/policy";
import { requireUser, secondFactorRequired } from "@/modules/identity/service";
import { BRANCH_COOKIE, pickBranch } from "@/modules/organization/policy";
import { myBranches } from "@/modules/organization/service";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Each page checks again: layouts are not re-run on every navigation.
  const user = await requireUser();
  const actor = await requireActor();
  const emergencyAccess = permits(actor, "emergency-access", "create") || permits(actor, "emergency-access", "approve");
  const jar = await cookies();
  const sidebarOpen = jar.get("sidebar_state")?.value !== "false";
  const branches = await myBranches(actor);
  const branchId = pickBranch(branches, jar.get(BRANCH_COOKIE)?.value)?.id;

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <TabletCollapse />
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <AppHeader
          branches={branches}
          branchId={branchId}
          patientSearch={permits(actor, "patient", "read")}
          user={{ name: user.name, employeeId: user.employeeId, emergencyAccess,
            opened: !!user.openedBy,
            twoStep: user.openedBy || !secondFactorRequired() ? undefined : user.twoFactorEnabled ? "Switch to a passkey" : user.hasPasskey ? "Add another passkey" : "Set up two-step verification" }}
          signOut={signOutAction}
        />
        {user.openedBy && (
          <div role="note" aria-label="Opened login" className="flex flex-wrap items-center justify-center gap-x-3 border-b bg-amber-100 px-4 py-1 text-center text-sm text-amber-950">
            <span>You are in the login of <strong>{user.name}</strong> ({user.employeeId}), opened by {user.openedBy.name}. What you save is saved in their name; the audit log shows both.</span>
            <form action={signOutAction}><button type="submit" className="underline">Close this login</button></form>
          </div>
        )}
        {process.env.HIMS_SECOND_FACTOR === DEMO_PASSWORD_ONLY && (
          <p className="border-b bg-muted px-4 py-1 text-center text-xs">
            Demo: two-step verification is off. Fictional data only.
          </p>
        )}
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
