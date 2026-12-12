import { savedLength } from "@/lib/forms/text";
import { cn } from "cn";

/** "n / max" under a text box, counting what will be saved; red only when over. */
export function CharacterCount({ id, value, max, className }: { id?: string; value: string; max: number; className?: string }) {
  const count = savedLength(value);
  return (
    <p id={id} className={cn("self-end text-xs tabular-nums", count > max ? "text-destructive" : "text-muted-foreground", className)} data-testid="character-count">
      {count} / {max}
    </p>
  );
}
