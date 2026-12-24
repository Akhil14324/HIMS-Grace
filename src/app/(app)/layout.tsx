import { cookies } from "next/headers";

import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { TabletCollapse } from "@/components/layout/tablet-collapse";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { signOutAction } from "@/modules/identity/actions";
import { requireUser } from "@/modules/identity/service";
import { getSelectedBranchId } from "@/server/branch";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Each page checks again: layouts are not re-run on every navigation.
  const user = await requireUser();
  const actor = await requireActor();
  const emergencyAccess = permits(actor, "emergency-access", "create") || permits(actor, "emergency-access", "approve");
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  const branchId = await getSelectedBranchId();

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <TabletCollapse />
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <AppHeader
          branchId={branchId}
          patientSearch={permits(actor, "patient", "read")}
          user={{ name: user.name, employeeId: user.employeeId, twoFactorEnabled: user.twoFactorEnabled, emergencyAccess }}
          signOut={signOutAction}
        />
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
