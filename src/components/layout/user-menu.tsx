"use client";

import Link from "next/link";
import { useTransition } from "react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface MenuUser {
  name: string;
  employeeId: string;
  twoFactorEnabled: boolean;
  emergencyAccess: boolean;
}

export function UserMenu({ user, signOut }: { user: MenuUser; signOut: () => Promise<void> }) {
  const [, startTransition] = useTransition();
  const initials = user.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="User profile">
          <Avatar className="size-8">
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <span className="block text-foreground">{user.name}</span>
          <span className="font-normal">Employee ID {user.employeeId}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {user.emergencyAccess && (
          <DropdownMenuItem asChild><Link href="/emergency-access">Emergency access</Link></DropdownMenuItem>
        )}
        <DropdownMenuItem asChild><Link href="/change-password">Change password</Link></DropdownMenuItem>
        {!user.twoFactorEnabled && (
          <DropdownMenuItem asChild><Link href="/set-up-mfa">Set up two-step verification</Link></DropdownMenuItem>
        )}
        <DropdownMenuItem asChild><Link href="/settings">Settings (planned)</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => startTransition(signOut)}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
