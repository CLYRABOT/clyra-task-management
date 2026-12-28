import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { toast } from "@clyra/ui/components/sonner";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

export type InviteLink = { email: string; url: string };

/** Links to pass on by chat, for servers that don't email invitations. Shown only once. */
export function InviteLinks({ links }: { links: InviteLink[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(link: InviteLink) {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(link.url);
    } catch {
      // Browsers only allow copying on https and localhost.
      toast.info("Select the link and copy it yourself: your browser blocked copying here.");
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted-foreground">
        Send each person their link, for example in a chat. It works for 7 days and only with their
        email address. People who already have an account also see the invitation in their inbox.
      </p>
      <ul className="flex max-h-72 flex-col gap-3 overflow-y-auto">
        {links.map((link) => (
          <li key={link.url} className="flex flex-col gap-1.5">
            <span className="truncate text-[13px] font-medium">{link.email}</span>
            <div className="flex gap-2">
              <Input
                readOnly
                value={link.url}
                aria-label={`Invitation link for ${link.email}`}
                className="min-w-0 flex-1 font-mono text-[12px]"
                onFocus={(e) => e.target.select()}
              />
              <Button
                type="button"
                variant="outline"
                aria-label={`Copy link for ${link.email}`}
                onClick={() => void copy(link)}
              >
                {copied === link.url ? <Check /> : <Copy />}
                {copied === link.url ? "Copied" : "Copy"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
