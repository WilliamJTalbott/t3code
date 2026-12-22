import { useGT } from "gt-react";
import { FileDiffIcon } from "lucide-react";

import { cn } from "~/lib/utils";

/** Lanes (Maker fork): a lane's uncommitted changes, with the icon of the thread's Changes row. */
export function LaneChanges({ count, className }: { count: number; className?: string }) {
  const gt = useGT();
  if (count === 0) return null;
  return (
    <span
      role="img"
      aria-label={gt`${String(count)} uncommitted changes`}
      className={cn("inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums", className)}
    >
      <FileDiffIcon aria-hidden className="size-3" />
      {count}
    </span>
  );
}
