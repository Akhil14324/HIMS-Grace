import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { BranchSelector, type BranchOption } from "./branch-selector";
import { NotificationsMenu } from "./notifications-menu";
import { PatientSearch } from "./patient-search";
import { UserMenu, type MenuUser } from "./user-menu";

export function AppHeader({ branches, branchId, user, signOut, patientSearch }: {
  patientSearch: boolean;
  branches: BranchOption[];
  branchId?: string;
  user: MenuUser;
  signOut: () => Promise<void>;
}) {
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-3 md:px-4">
      <SidebarTrigger />
      <Separator orientation="vertical" className="mr-1 h-5! self-center!" />
      <PatientSearch allowed={patientSearch} />
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <BranchSelector branches={branches} branchId={branchId} />
        <NotificationsMenu key={branchId} branchId={branchId} />
        <UserMenu user={user} signOut={signOut} />
      </div>
    </header>
  );
}
