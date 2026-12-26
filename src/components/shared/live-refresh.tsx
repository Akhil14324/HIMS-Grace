"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Refreshes the page when something it shows has changed. It asks every two seconds while the
 * window is visible, and not while someone is typing, so that nothing typed is disturbed. It stops
 * when nobody has touched the page for five minutes, so that it cannot keep a session alive.
 */
const IDLE_MS = 5 * 60_000;

export function LiveRefresh({ topics, branch }: { topics: string[]; branch: string }) {
  const router = useRouter();
  const list = topics.join(",");
  useEffect(() => {
    let last: string | null | undefined;
    let stopped = false;
    let used = Date.now();
    const touch = () => { used = Date.now(); };
    for (const event of ["pointerdown", "keydown", "scroll"]) window.addEventListener(event, touch, { passive: true });
    const typing = () => document.activeElement?.matches("input:not([type=checkbox]):not([type=radio]), textarea, select") ?? false;
    const ask = async () => {
      if (stopped || document.hidden || typing() || Date.now() - used > IDLE_MS) return;
      try {
        const response = await fetch(`/api/live?topics=${list}&branch=${branch}`, { cache: "no-store" });
        if (!response.ok || stopped) return;
        const { last: now } = (await response.json()) as { last: string | null };
        if (last !== undefined && now !== last) router.refresh();
        last = now;
      } catch {
        // No connection: the next question tries again.
      }
    };
    void ask();
    const timer = setInterval(ask, 2_000);
    return () => {
      stopped = true;
      for (const event of ["pointerdown", "keydown", "scroll"]) window.removeEventListener(event, touch);
      clearInterval(timer);
    };
  }, [list, branch, router]);
  return null;
}
