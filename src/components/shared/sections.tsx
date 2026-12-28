/** Small parts shared by the screens under Operations. */
import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

export function Section({ title, note, children }: { title: React.ReactNode; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle>{note && <CardDescription>{note}</CardDescription>}</CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">{children}</CardContent>
    </Card>
  );
}
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
export const AreaField = ({ label, ...props }: { label: string } & React.ComponentProps<typeof Textarea>) => (
  <label className="flex w-full max-w-2xl flex-col gap-1 text-sm font-medium">{label}<Textarea rows={3} maxLength={2000} className="font-normal" {...props} /></label>
);
export const More = ({ label, open, children }: { label: React.ReactNode; open?: boolean; children: React.ReactNode }) => (
  <details open={open}><summary className="w-fit cursor-pointer text-sm underline">{label}</summary><div className="mt-2 flex flex-col gap-3">{children}</div></details>
);
export const Links = ({ label, links }: { label: string; links: (readonly [href: string, text: string] | false)[] }) => (
  <nav aria-label={label} className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{links.filter((l) => !!l).map(([href, text]) => <Link key={href} className="underline" href={href}>{text}</Link>)}</nav>
);
export const Choose = ({ first = "Choose…", rows }: { first?: string | null; rows: { id: string; name: string }[] }) => (
  <>{first !== null && <option value="">{first}</option>}{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</>
);
export const Labels = ({ of }: { of: Record<string, string> }) => <>{Object.entries(of).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</>;
export const row = "flex flex-wrap items-end gap-3";
