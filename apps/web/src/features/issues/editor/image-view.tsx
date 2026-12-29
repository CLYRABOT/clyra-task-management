import { Dialog, DialogContent, DialogTitle } from "@clyra/ui/components/dialog";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { Copy, Download, Maximize2, Trash2 } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import { copyText } from "#/shared/lib/clipboard.ts";

const MIN_WIDTH = 80;

async function copyImage(src: string) {
  const url = new URL(src, window.location.href).toString();
  try {
    const blob = await (await fetch(url, { credentials: "include" })).blob();
    // Browsers only put PNG on the clipboard reliably; other types fall back to the link.
    if (blob.type !== "image/png" || typeof ClipboardItem === "undefined") throw new Error("type");
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    toast("Image copied");
  } catch {
    await copyText(url, "Image link copied");
  }
}

/**
 * An image in rich text: centered, resizable from either side (the width is stored on the node,
 * so everyone sees the same size), with a toolbar on hover.
 */
export function ImageView({ node, selected, editor, updateAttributes, deleteNode }: NodeViewProps) {
  const { src, alt, width } = node.attrs as {
    src: string;
    alt: string | null;
    width: number | null;
  };
  const frame = useRef<HTMLDivElement>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const editable = editor.isEditable;

  const startResize = (side: "left" | "right") => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = frame.current;
    const max = el?.parentElement?.clientWidth ?? 800;
    if (!el) return;
    const startX = e.clientX;
    const startWidth = el.getBoundingClientRect().width;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let next = startWidth;
    const move = (ev: globalThis.PointerEvent) => {
      // Centered: dragging one edge by d grows the image by 2d.
      const delta = (ev.clientX - startX) * (side === "right" ? 2 : -2);
      next = Math.round(Math.min(max, Math.max(MIN_WIDTH, startWidth + delta)));
      setDragWidth(next);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      setDragWidth(null);
      updateAttributes({ width: next >= max ? null : next });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const shown = dragWidth ?? width;

  return (
    <NodeViewWrapper className="rich-image my-3 flex justify-center" data-drag-handle="">
      <div
        ref={frame}
        className={cn(
          "group/image relative max-w-full rounded-lg",
          selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
        )}
        style={{ width: shown ? `${shown}px` : undefined }}
      >
        <img src={src} alt={alt ?? ""} draggable={false} className="block w-full" />

        <div
          className={cn(
            "absolute top-2 right-2 flex items-center gap-0.5 rounded-lg border bg-popover/95 p-0.5 opacity-0 shadow-md backdrop-blur transition-opacity group-hover/image:opacity-100",
            selected && "opacity-100",
          )}
          contentEditable={false}
        >
          <ImageButton label="Copy image" onClick={() => void copyImage(src)}>
            <Copy />
          </ImageButton>
          <ImageButton label="Open full size" onClick={() => setZoomed(true)}>
            <Maximize2 />
          </ImageButton>
          <a
            href={src}
            download={alt ?? "image"}
            aria-label="Download image"
            title="Download image"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3.5"
          >
            <Download />
          </a>
          {editable && (
            <ImageButton label="Delete image" onClick={deleteNode}>
              <Trash2 />
            </ImageButton>
          )}
        </div>

        {editable &&
          (["left", "right"] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-label={`Resize image from the ${side}`}
              contentEditable={false}
              onPointerDown={startResize(side)}
              className={cn(
                "absolute top-1/2 h-10 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full border border-background bg-foreground/60 opacity-0 transition-opacity group-hover/image:opacity-100",
                side === "left" ? "left-1.5" : "right-1.5",
                (selected || dragWidth !== null) && "opacity-100",
              )}
            />
          ))}
      </div>

      <Dialog open={zoomed} onOpenChange={setZoomed}>
        <DialogContent className="max-h-[92vh] w-auto max-w-[92vw] p-2 sm:max-w-[92vw]">
          <DialogTitle className="sr-only">{alt || "Image"}</DialogTitle>
          <img
            src={src}
            alt={alt ?? ""}
            className="max-h-[86vh] max-w-full rounded-md object-contain"
          />
        </DialogContent>
      </Dialog>
    </NodeViewWrapper>
  );
}

function ImageButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3.5"
    >
      {children}
    </button>
  );
}
