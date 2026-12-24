"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Building2, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BRANCH_COOKIE } from "@/modules/organization/policy";

export interface BranchOption {
  id: string;
  name: string;
  hospital: { id: string; name: string };
}

export function BranchSelector({ branches, branchId }: { branches: BranchOption[]; branchId?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const selected = branches.find((b) => b.id === branchId);
  if (!selected) return <span className="text-sm text-muted-foreground">No branch yet</span>;

  const hospitals = [...new Map(branches.map((b) => [b.hospital.id, b.hospital])).values()];

  function select(id: string) {
    document.cookie = `${BRANCH_COOKIE}=${id}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => router.refresh());
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={pending} aria-label={`Hospital and branch: ${selected.hospital.name}, ${selected.name}`}>
          <Building2 />
          <span className="hidden max-w-56 truncate xl:inline">{selected.hospital.name} · </span>
          <span className="hidden max-w-32 truncate sm:inline">{selected.name}</span>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuRadioGroup value={selected.id} onValueChange={select}>
          {hospitals.map((h) => (
            <DropdownMenuGroup key={h.id}>
              <DropdownMenuLabel>{h.name}</DropdownMenuLabel>
              {branches.filter((b) => b.hospital.id === h.id).map((b) => (
                <DropdownMenuRadioItem key={b.id} value={b.id}>{b.name}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
