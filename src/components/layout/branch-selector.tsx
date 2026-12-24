"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Building2, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BRANCH_COOKIE, demoHospitals } from "@/modules/organization/demo-data";

export function BranchSelector({ branchId }: { branchId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const hospital = demoHospitals.find((h) => h.branches.some((b) => b.id === branchId));
  const branch = hospital?.branches.find((b) => b.id === branchId);

  function select(id: string) {
    document.cookie = `${BRANCH_COOKIE}=${id}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => router.refresh());
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={pending} aria-label={`Hospital and branch: ${hospital?.name}, ${branch?.name}`}>
          <Building2 />
          <span className="hidden max-w-56 truncate xl:inline">{hospital?.name} · </span>
          <span className="hidden max-w-32 truncate sm:inline">{branch?.name}</span>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuRadioGroup value={branchId} onValueChange={select}>
          {demoHospitals.map((h) => (
            <DropdownMenuGroup key={h.name}>
              <DropdownMenuLabel>{h.name}</DropdownMenuLabel>
              {h.branches.map((b) => (
                <DropdownMenuRadioItem key={b.id} value={b.id}>{b.name}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
