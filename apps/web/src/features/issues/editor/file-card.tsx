import { cn } from "@clyra/ui/lib/utils";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { Download, FileArchive, FileCode, FileText, Paperclip } from "lucide-react";
import { formatBytes } from "./uploads.ts";

function iconFor(mime: string | null, name: string) {
  if (/zip|tar|gzip|7z|rar/.test(mime ?? "") || /\.(zip|tgz|gz|7z|rar)$/i.test(name))
    return FileArchive;
  if (
    /json|javascript|typescript|xml|x-sh/.test(mime ?? "") ||
    /\.(json|ts|js|sh|ya?ml)$/i.test(name)
  )
    return FileCode;
  if (/pdf|text|word|document/.test(mime ?? "")) return FileText;
  return Paperclip;
}

/** An uploaded file in rich text: name, size, and a download link. */
export function FileCard({ node, selected }: NodeViewProps) {
  const { href, name, size, mime } = node.attrs as {
    href: string | null;
    name: string;
    size: number | null;
    mime: string | null;
  };
  const Icon = iconFor(mime, name);
  return (
    <NodeViewWrapper
      data-drag-handle=""
      className={cn(
        "not-prose my-2 flex max-w-md items-center gap-3 rounded-lg border bg-subtle px-3 py-2",
        selected && "ring-2 ring-ring",
      )}
    >
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{name}</span>
        {size != null && (
          <span className="block text-[12px] text-muted-foreground">{formatBytes(size)}</span>
        )}
      </span>
      {href && (
        <a
          href={href}
          download={name}
          contentEditable={false}
          aria-label={`Download ${name}`}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Download className="size-4" aria-hidden="true" />
        </a>
      )}
    </NodeViewWrapper>
  );
}
