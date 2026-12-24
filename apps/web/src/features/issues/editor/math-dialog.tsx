import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Textarea } from "@clyra/ui/components/textarea";
import katex from "katex";
import { useEffect, useMemo, useState } from "react";

export type MathEdit = { kind: "inline" | "block"; latex: string; pos: number | null };

/** Edit a LaTeX formula with a live preview. Empty and saved removes an existing formula. */
export function MathDialog({
  edit,
  onClose,
  onSave,
}: {
  edit: MathEdit | null;
  onClose: () => void;
  onSave: (edit: MathEdit) => void;
}) {
  const [latex, setLatex] = useState("");
  useEffect(() => setLatex(edit?.latex ?? ""), [edit]);
  const preview = useMemo(() => {
    try {
      return {
        html: katex.renderToString(latex || "\\;", { throwOnError: true, displayMode: true }),
      };
    } catch (err) {
      return { error: (err as Error).message.replace(/^KaTeX parse error: /, "") };
    }
  }, [latex]);

  return (
    <Dialog open={edit !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{edit?.pos === null ? "Insert formula" : "Edit formula"}</DialogTitle>
          <DialogDescription>LaTeX, rendered with KaTeX.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (edit && !("error" in preview)) onSave({ ...edit, latex: latex.trim() });
          }}
        >
          <Textarea
            aria-label="Formula"
            autoFocus
            value={latex}
            onChange={(e) => setLatex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
                e.currentTarget.form?.requestSubmit();
            }}
            placeholder="E = mc^2"
            className="font-mono text-[13px]"
          />
          <div
            className="min-h-14 overflow-x-auto rounded-md border bg-subtle px-3 py-2 text-center"
            aria-live="polite"
          >
            {"error" in preview ? (
              <p className="text-left text-[12px] text-destructive">{preview.error}</p>
            ) : (
              // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX output (trust: false)
              <div dangerouslySetInnerHTML={{ __html: preview.html }} />
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={"error" in preview}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
