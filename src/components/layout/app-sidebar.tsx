"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Hospital } from "lucide-react";

import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import { navigation } from "@/config/navigation";

export function AppSidebar() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="HIMS">
              <Link href="/dashboard" onClick={() => setOpenMobile(false)}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <Hospital />
                </span>
                <span className="font-semibold">HIMS</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      {/* Stays scrollable when collapsed to icons, so no item is cut off on short screens. */}
      <SidebarContent className="group-data-[collapsible=icon]:overflow-y-auto">
        <nav aria-label="Main">
          {navigation.map((group) => (
            <SidebarGroup key={group.title} className="py-1">
              <SidebarGroupLabel>{group.title}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => {
                    const href = `/${item.slug}`;
                    const active = pathname === href || pathname.startsWith(`${href}/`);
                    return (
                      <SidebarMenuItem key={item.slug}>
                        <SidebarMenuButton asChild isActive={active} tooltip={item.title}>
                          <Link href={href} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                            <item.icon />
                            <span>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}
