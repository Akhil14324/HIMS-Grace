import { cookies } from "next/headers";

import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { TabletCollapse } from "@/components/layout/tablet-collapse";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { getSelectedBranchId } from "@/server/branch";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  const branchId = await getSelectedBranchId();

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <TabletCollapse />
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <AppHeader branchId={branchId} />
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
