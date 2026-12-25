import { Command as CommandPrimitive } from "cmdk";
import { Check, ChevronRight } from "lucide-react";
import { type ReactNode, useContext, useEffect, useRef } from "react";
import { cn } from "../../lib/utils.ts";
import { PickerSubTriggerContext, usePicker } from "./context.ts";
import { RowPreview } from "./preview.tsx";

export type PickerItemProps = {
  /** The value this row picks. Unique within the picker. */
  value: string;
  /** The label. */
  children: ReactNode;
  icon?: ReactNode;
  /** Right after the label: a badge or a short code ("Lead", "NUR"). */
  suffix?: ReactNode;
  /** At the right, before the check: a count or a note ("1 issue"). */
  meta?: ReactNode;
  /** A digit that picks this row while the search is empty; shown at the far right. */
  shortcut?: string;
  /** Extra words the search matches ("p1", an email…). */
  keywords?: string[];
  /** The words to search by when the label isn't plain text. */
  textValue?: string;
  disabled?: boolean;
  /** Runs after the pick, e.g. for analytics or a follow-up action. */
  onSelect?: (value: string) => void;
  /** Overrides the picker's closeOnSelect for this row. */
  closeOnSelect?: boolean;
  /** A card shown beside the row while it is active (a profile, a description). */
  preview?: ReactNode;
  previewClassName?: string;
  className?: string;
};

/** The words cmdk filters a row by: its text plus any keywords. */
export function rowWords(children: ReactNode, textValue?: string, keywords: string[] = []) {
  const text = textValue ?? (typeof children === "string" ? children : "");
  return [text, ...keywords].filter(Boolean);
}

export const rowClass =
  "group/picker-item relative flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

/** A choice. Single choice shows a check when picked; multiple shows a checkbox. */
export function PickerItem({
  value,
  children,
  icon,
  suffix,
  meta,
  shortcut,
  keywords,
  textValue,
  disabled,
  onSelect,
  closeOnSelect,
  preview,
  previewClassName,
  className,
}: PickerItemProps) {
  const picker = usePicker("PickerItem");
  const checked = picker.isSelected(value);

  const pick = () => {
    picker.select(value);
    onSelect?.(value);
    if (closeOnSelect ?? picker.closeOnSelect) picker.setOpen(false);
  };
  // The registered handler must see the latest props without re-registering every render.
  const pickRef = useRef(pick);
  pickRef.current = pick;

  const { registerShortcut, registerRowText } = picker;
  useEffect(() => {
    if (!shortcut || disabled) return;
    return registerShortcut(shortcut, () => pickRef.current());
  }, [shortcut, disabled, registerShortcut]);

  const text = textValue ?? (typeof children === "string" ? children : "");
  useEffect(() => (text ? registerRowText(text) : undefined), [text, registerRowText]);

  // Inside a PickerSub's trigger: ArrowRight or the ▸ opens the submenu.
  const sub = useContext(PickerSubTriggerContext);
  const subRef = useRef(sub);
  subRef.current = sub;
  const hasSub = sub !== null;
  const { registerSub } = picker;
  useEffect(() => {
    if (!hasSub || disabled) return;
    return registerSub(value, () => subRef.current?.setOpen(true));
  }, [hasSub, disabled, value, registerSub]);

  const row = (
    <CommandPrimitive.Item
      data-slot="picker-item"
      data-checked={checked || undefined}
      aria-checked={picker.multiple ? checked : undefined}
      aria-haspopup={sub ? "listbox" : undefined}
      aria-expanded={sub ? sub.open : undefined}
      value={value}
      keywords={rowWords(children, textValue, keywords)}
      disabled={disabled}
      onSelect={pick}
      className={cn(rowClass, className)}
    >
      {picker.multiple && <Checkbox checked={checked} />}
      {icon && (
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          {icon}
        </span>
      )}
      <span className="min-w-0 truncate font-medium">{children}</span>
      {suffix && <span className="shrink-0 text-xs text-muted-foreground">{suffix}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
        {!picker.multiple && checked && <Check className="size-3.5" aria-hidden="true" />}
        {shortcut && (
          <span className="w-3 text-center font-mono text-xs text-muted-foreground tabular-nums">
            {shortcut}
          </span>
        )}
        {sub && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Open submenu"
            data-slot="picker-sub-chevron"
            // The row picks on click; the ▸ only opens the submenu.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              sub.setOpen(!sub.open);
            }}
            className="-mr-1 flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground"
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </span>
    </CommandPrimitive.Item>
  );
  if (!preview) return row;
  return (
    <RowPreview value={value} preview={preview} className={previewClassName}>
      {row}
    </RowPreview>
  );
}

/** Unchecked boxes stay hidden until their row is active, so the list reads as plain options. */
function Checkbox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground/50 transition-opacity",
        checked
          ? "border-primary bg-primary text-primary-foreground"
          : "opacity-0 group-data-[selected=true]/picker-item:opacity-100",
      )}
    >
      {checked && <Check className="size-2.5" strokeWidth={3} />}
    </span>
  );
}
