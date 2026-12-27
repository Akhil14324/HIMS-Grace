"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface Notice { title: string; count: number; href: string }

/** What waits for the person at the chosen branch. Asked when a page loads fully and when the menu is opened. */
export function NotificationsMenu({ branchId }: { branchId?: string }) {
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const ask = useCallback(async () => {
    if (!branchId) return [];
    const answer = await fetch(`/api/notices?branch=${branchId}`).catch(() => null);
    return answer?.ok ? ((await answer.json()) as { notices: Notice[] }).notices : null;
  }, [branchId]);
  useEffect(() => {
    let shown = true;
    void ask().then((n) => { if (shown) setNotices(n); });
    return () => { shown = false; };
  }, [ask]);
  const total = notices?.reduce((t, n) => t + n.count, 0) ?? 0;

  return (
    <DropdownMenu onOpenChange={(open) => { if (open) void ask().then(setNotices); }}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${total} waiting`}>
          <Bell />
          {total > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-white">
              {total > 99 ? "99+" : total}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Waiting for you</DropdownMenuLabel>
        {!notices?.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">{notices ? "Nothing is waiting." : "Not available just now."}</p>}
        {notices?.map((n) => (
          <DropdownMenuItem key={n.title} asChild><Link href={n.href} className="flex justify-between gap-3"><span>{n.title}</span><span className="font-medium">{n.count}</span></Link></DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
