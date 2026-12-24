/** First run: the workspace has no initiatives yet. */
import { Button } from "@clyra/ui/components/button";
import { Target } from "lucide-react";

export function NoInitiatives({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle shadow-xs">
        <Target className="size-5 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="max-w-sm">
        <h2 className="text-sm font-semibold">Initiatives</h2>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Initiatives group projects around a company goal, so you can follow how the work behind it
          is going. Nest them to break a big goal into smaller ones.
        </p>
      </div>
      <Button size="sm" className="h-8" onClick={onCreate}>
        Create new initiative
      </Button>
    </div>
  );
}
