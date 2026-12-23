import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { STEPS, type StepId, stepNumber } from "../steps.ts";
import { setDraft } from "../store.ts";

/** Header (counter, back, title) for one onboarding step. */
export function StepFrame({
  step,
  title,
  description,
  back,
  children,
}: {
  step: StepId;
  title: string;
  description: string;
  back?: string;
  children: ReactNode;
}) {
  useEffect(() => setDraft({ step }), [step]);

  return (
    <div className="flex w-full max-w-[440px] flex-1 flex-col">
      <div className="flex h-8 items-center gap-1 text-sm text-muted-foreground">
        {back && (
          <Link
            to={back}
            aria-label="Back"
            className="-ml-2 flex size-8 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </Link>
        )}
        <span className="tabular-nums">
          Step {stepNumber(step)} of {STEPS.length}
        </span>
        <ol aria-hidden="true" className="ml-auto flex gap-1.5">
          {STEPS.map((s, i) => (
            <li
              key={s}
              className={cn(
                "h-1 w-8 rounded-full bg-border transition-colors duration-300",
                i < stepNumber(step) && "bg-primary",
              )}
            />
          ))}
        </ol>
      </div>
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      <div className="mt-8 flex flex-1 flex-col">{children}</div>
    </div>
  );
}
