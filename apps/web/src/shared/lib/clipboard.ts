import { toast } from "@clyra/ui/components/sonner";

// Browsers refuse the clipboard outside https and localhost, or without a user gesture, so a
// failure is told too instead of a "copied" that didn't happen.
async function attempt(write: () => Promise<void>, success: string): Promise<boolean> {
  try {
    await write();
    if (success) toast(success);
    return true;
  } catch {
    toast.error(
      "Couldn't copy: your browser blocked it here. Select the text and copy it yourself.",
    );
    return false;
  }
}

/** Copy text and toast `success` ("" when the caller says so itself). Resolves to whether it copied. */
export const copyText = (text: string, success = "Copied"): Promise<boolean> =>
  attempt(() => navigator.clipboard.writeText(text), success);

/** Copy rich content (several formats in one item), like a link named by a title. */
export const copyItem = (item: ClipboardItem, success = "Copied"): Promise<boolean> =>
  attempt(() => navigator.clipboard.write([item]), success);
