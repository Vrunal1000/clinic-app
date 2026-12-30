import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const wrap = "block space-y-1.5 text-sm font-medium";

export function Field({ label, hint, ...props }: React.ComponentProps<typeof Input> & { label: string; hint?: string }) {
  return (
    <label className={wrap}>
      <span>{label}</span>
      <Input {...props} />
      {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function Area({ label, ...props }: React.ComponentProps<typeof Textarea> & { label: string }) {
  return <label className={wrap}><span>{label}</span><Textarea {...props} /></label>;
}

export function Choice({ label, options, ...props }: React.ComponentProps<"select"> & { label: string; options: Record<string, string> }) {
  return (
    <label className={wrap}>
      <span>{label}</span>
      <select {...props} className="h-9 w-full rounded-md border bg-background px-3 font-normal">
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
}

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 space-y-1">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children && <p className="max-w-2xl text-muted-foreground">{children}</p>}
    </div>
  );
}
