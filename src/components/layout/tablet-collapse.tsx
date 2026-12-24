"use client";

import { useEffect } from "react";
import { useSidebar } from "@/components/ui/sidebar";

/** Starts the sidebar as an icon rail on tablet widths, unless the user already chose. */
export function TabletCollapse() {
  const { setOpen } = useSidebar();

  useEffect(() => {
    const chosen = document.cookie.includes("sidebar_state=");
    if (!chosen && window.matchMedia("(min-width: 768px) and (max-width: 1023px)").matches) {
      setOpen(false);
    }
    // Run once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
