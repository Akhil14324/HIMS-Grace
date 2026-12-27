import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";

/** A figure from the database that opens its page, or "Not available" when the role has nothing to count. */
export function MetricCard({ label, icon: Icon, figure }: { label: string; icon: LucideIcon; figure?: { value: string; note: string; href: string } }) {
  return (
    <Card size="sm" className={figure && "relative transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-muted/50"}>
      <CardContent className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {figure ? (
            <>
              {/* The link covers the whole card. */}
              <Link href={figure.href} className="text-sm text-muted-foreground outline-none after:absolute after:inset-0">{label}</Link>
              <p className="text-lg font-semibold tabular-nums min-[480px]:text-2xl">{figure.value}</p>
              <p className="text-xs text-muted-foreground">{figure.note}</p>
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="text-2xl font-semibold text-muted-foreground" aria-hidden>—</p>
              <p className="text-xs text-muted-foreground">Not available</p>
            </>
          )}
        </div>
        <Icon aria-hidden className="size-5 shrink-0 text-primary" />
      </CardContent>
    </Card>
  );
}
