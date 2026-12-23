import { cn } from "@clyra/ui/lib/utils";
import { initials } from "#/shared/lib/queries.ts";

export function WorkspaceAvatar({
  name,
  logoUrl,
  className,
}: {
  name: string;
  logoUrl: string | null;
  className?: string;
}) {
  if (logoUrl)
    return (
      <img src={logoUrl} alt="" className={cn("size-10 rounded-lg object-cover", className)} />
    );
  return (
    <span
      className={cn(
        "flex size-10 items-center justify-center rounded-lg bg-foreground text-sm font-semibold text-background",
        className,
      )}
    >
      {initials(name).slice(0, 1)}
    </span>
  );
}
