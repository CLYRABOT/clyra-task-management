import { Avatar, AvatarFallback, AvatarImage } from "@clyra/ui/components/avatar";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { cn } from "@clyra/ui/lib/utils";
import { ImageUp } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { uploadImage } from "#/shared/lib/api.ts";
import { squareImage } from "#/shared/lib/square-image.ts";

type Props = {
  value: string | null;
  onChange: (url: string | null) => void;
  fallback: ReactNode;
  /** circle for people, rounded square for workspaces */
  shape?: "circle" | "square";
  label: string;
  hint?: string;
};

/** Crops an image to a centered square, uploads it and reports its URL. */
export function ImagePicker({
  value,
  onChange,
  fallback,
  shape = "circle",
  label,
  hint = "PNG, JPEG or WebP, up to 10 MB",
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      onChange(await uploadImage(await squareImage(file)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const radius = shape === "circle" ? "rounded-full" : "rounded-lg";

  return (
    <div className="flex items-center gap-4">
      <Avatar className={cn("size-14 border", radius)}>
        {value && <AvatarImage src={value} alt="" />}
        <AvatarFallback className={cn("bg-subtle text-base font-medium", radius)}>
          {busy ? <Spinner /> : fallback}
        </AvatarFallback>
      </Avatar>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
            aria-describedby={`${id}-hint`}
          >
            <ImageUp />
            {value ? "Replace" : label}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onChange(null)}
            >
              Remove
            </Button>
          )}
        </div>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
    </div>
  );
}
