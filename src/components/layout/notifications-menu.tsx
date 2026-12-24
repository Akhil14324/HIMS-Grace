"use client";

import { useState } from "react";
import { Bell } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { demoNotifications } from "@/modules/notifications/demo-data";

export function NotificationsMenu() {
  const [unread, setUnread] = useState(demoNotifications.length);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${unread} unread`}>
          <Bell />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-medium text-white">
              {unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Notifications (demo)</DropdownMenuLabel>
        {demoNotifications.map((item) => (
          <DropdownMenuItem key={item.id} className="flex-col items-start gap-0">
            <span className="font-medium">{item.title}</span>
            <span className="text-xs text-muted-foreground">{item.detail} · {item.time}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={unread === 0} onSelect={() => setUnread(0)}>Mark all as read</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
