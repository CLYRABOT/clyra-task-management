import { Avatar, AvatarFallback, AvatarImage } from "@clyra/ui/components/avatar";
import { cn } from "@clyra/ui/lib/utils";
import { initials } from "#/shared/lib/queries.ts";

/** Stable per-person hue so the same teammate always gets the same color. */
function hueOf(seed: string): number {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** Person avatar: image when set, otherwise initials on a color derived from the name. */
export function UserAvatar({
  name,
  image,
  className,
}: {
  name: string;
  image?: string | null;
  className?: string;
}) {
  const hue = hueOf(name);
  return (
    <Avatar className={cn("size-5", className)} title={name}>
      {image && <AvatarImage src={image} alt="" />}
      <AvatarFallback
        className="text-[9px] font-semibold text-white"
        style={{ backgroundColor: `oklch(0.62 0.13 ${hue})` }}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
