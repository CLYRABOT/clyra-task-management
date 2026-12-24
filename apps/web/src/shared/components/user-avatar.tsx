import { Avatar, AvatarFallback, AvatarImage } from "@clyra/ui/components/avatar";
import { cn } from "@clyra/ui/lib/utils";
import { initials } from "#/shared/lib/queries.ts";

/** Stable per-person hue so the same teammate always gets the same color. */
function hueOf(seed: string): number {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function userColor(seed: string): string {
  return `oklch(0.62 0.13 ${hueOf(seed)})`;
}

/**
 * The person's hue as `#rrggbb`, for places that accept only hex (the editor caret sanitizes the
 * color other people's browsers send it). Close to the avatar color.
 */
export function userHexColor(seed: string): string {
  const h = hueOf(seed);
  const s = 0.55;
  const l = 0.5;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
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
  return (
    <Avatar className={cn("size-5", className)} title={name}>
      {image && <AvatarImage src={image} alt="" />}
      <AvatarFallback
        className="text-[9px] font-semibold text-white"
        style={{ backgroundColor: userColor(name) }}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
