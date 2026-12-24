import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

/** A figure the system cannot work out yet. It never shows a number. */
export function MetricCard({ label, icon: Icon }: { label: string; icon: LucideIcon }) {
  return (
    <Card size="sm">
      <CardContent className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold text-muted-foreground" aria-hidden>—</p>
          <p className="text-xs text-muted-foreground">Not available</p>
        </div>
        <Icon aria-hidden className="size-5 shrink-0 text-primary" />
      </CardContent>
    </Card>
  );
}
