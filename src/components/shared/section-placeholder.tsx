import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { moduleRegistry, platformCapabilities } from "@/modules/registry";

/** A section that is not built yet. `children` sit above the list of planned modules. */
export function SectionPlaceholder({ slug, title, description = "Placeholder page. Nothing here is functional yet.", badge = "Not implemented", children }: {
  slug: string;
  title: string;
  description?: string;
  badge?: string;
  children?: React.ReactNode;
}) {
  const entries = [...moduleRegistry, ...platformCapabilities].filter((m) => m.section === slug);
  return (
    <>
      <PageHeader title={title} description={description}>
        <Badge variant="outline">{badge}</Badge>
      </PageHeader>
      {children}
      <Card>
        <CardHeader>
          <CardTitle>Planned modules</CardTitle>
          <CardDescription>Listed in docs/MODULE_REGISTRY.md</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {entries.map((m) => (
              <li key={m.code} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {m.name}
                  {m.features.length > 0 && (
                    <span className="block text-xs text-muted-foreground">{m.features.join(" · ")}</span>
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground">Phase {m.phase}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
