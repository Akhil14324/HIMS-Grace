import { Input } from "@/components/ui/input";

export function TextField({ label, ...props }: { label: string } & React.ComponentProps<typeof Input>) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <Input className="w-48" autoComplete="off" {...props} />
    </label>
  );
}

export function SelectField({ label, children, ...props }: { label: string } & React.ComponentProps<"select">) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select className="h-9 min-w-48 rounded-md border border-input bg-background px-2 text-sm font-normal" aria-label={label} {...props}>
        {children}
      </select>
    </label>
  );
}
