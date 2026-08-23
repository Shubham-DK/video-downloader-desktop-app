import { cn } from "@/lib/utils";

function Kbd({ className, ...props }) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "bg-inset border-border text-muted-foreground pointer-events-none inline-flex h-5 items-center justify-center rounded-sm border px-1.5 py-0.5 font-mono text-[10px] font-semibold select-none",
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };
