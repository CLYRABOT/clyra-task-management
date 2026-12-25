import { Command as CommandPrimitive } from "cmdk";
import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useId } from "react";
import { cn } from "../../lib/utils.ts";
import { usePicker } from "./context.ts";
import { rowClass, rowWords } from "./item.tsx";

export type PickerActionProps = {
  /** The label, e.g. "Invite and assign…". */
  children: ReactNode;
  onSelect: () => void;
  icon?: ReactNode;
  keywords?: string[];
  textValue?: string;
  disabled?: boolean;
  /** Defaults to true: an action usually opens something else. */
  closeOnSelect?: boolean;
  className?: string;
};

/** A row that does something instead of choosing a value ("Create new project…"). */
export function PickerAction({
  children,
  onSelect,
  icon,
  keywords,
  textValue,
  disabled,
  closeOnSelect = true,
  className,
}: PickerActionProps) {
  const picker = usePicker("PickerAction");
  const id = useId();
  return (
    <CommandPrimitive.Item
      data-slot="picker-action"
      value={`action:${id}`}
      keywords={rowWords(children, textValue, keywords)}
      disabled={disabled}
      onSelect={() => {
        onSelect();
        if (closeOnSelect) picker.setOpen(false);
      }}
      className={cn(rowClass, className)}
    >
      {icon && (
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          {icon}
        </span>
      )}
      <span className="min-w-0 truncate font-medium">{children}</span>
    </CommandPrimitive.Item>
  );
}

export type PickerCreateProps = {
  /** What it makes, e.g. "Create new label". The search text is shown after it. */
  children: ReactNode;
  /** Called with the trimmed search text. */
  onCreate: (text: string) => void;
  icon?: ReactNode;
  /**
   * Whether the text names something that exists. Defaults to an exact, case-insensitive match
   * with a row's label.
   */
  exists?: (text: string) => boolean;
  /** Defaults to the picker's closeOnSelect. */
  closeOnSelect?: boolean;
  className?: string;
};

/** Offers to create what was typed, when it doesn't match a row exactly. */
export function PickerCreate({
  children,
  onCreate,
  icon = <Plus />,
  exists,
  closeOnSelect,
  className,
}: PickerCreateProps) {
  const picker = usePicker("PickerCreate");
  const text = picker.query.trim();
  const shown = text.length > 0 && !(exists ?? picker.hasRowText)(text);

  const { setCreateShown } = picker;
  useEffect(() => {
    setCreateShown(shown);
    return () => setCreateShown(false);
  }, [shown, setCreateShown]);

  if (!shown) return null;
  return (
    <CommandPrimitive.Item
      data-slot="picker-create"
      // Always listed while shown: it matches the search by definition.
      forceMount
      value={`create:${text}`}
      onSelect={() => {
        onCreate(text);
        picker.setQuery("");
        if (closeOnSelect ?? picker.closeOnSelect) picker.setOpen(false);
      }}
      className={cn(rowClass, className)}
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 truncate font-medium">
        {children}: <span className="font-normal text-muted-foreground">“{text}”</span>
      </span>
    </CommandPrimitive.Item>
  );
}
