import { cn } from "@clyra/ui/lib/utils";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { type Editor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  Bold,
  Check,
  ChevronDown,
  Code,
  Ellipsis,
  Highlighter,
  Info,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  Quote,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Unlink,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

/** Accept web, mail and in-app links only; a bare domain gets https://. */
export function normalizeLink(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^(https?:|mailto:)/i.test(value) || value.startsWith("/")) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null; // javascript:, data:, …
  return `https://${value}`;
}

type Menu = "style" | "list" | "more" | null;

function formatState(e: Editor) {
  return {
    bold: e.isActive("bold"),
    italic: e.isActive("italic"),
    underline: e.isActive("underline"),
    strike: e.isActive("strike"),
    code: e.isActive("code"),
    highlight: e.isActive("highlight"),
    link: e.isActive("link"),
    href: (e.getAttributes("link").href as string | undefined) ?? "",
    h1: e.isActive("heading", { level: 1 }),
    h2: e.isActive("heading", { level: 2 }),
    h3: e.isActive("heading", { level: 3 }),
    bullet: e.isActive("bulletList"),
    ordered: e.isActive("orderedList"),
    task: e.isActive("taskList"),
    quote: e.isActive("blockquote"),
  };
}

type FormatState = ReturnType<typeof formatState>;
/** A focused command chain on the editor. */
type Chain = () => ReturnType<Editor["chain"]>;
/** Wraps a menu action so it closes the menu after running. */
type Act = (run: () => unknown) => () => void;

function textStyle(s: FormatState): string {
  if (s.h1) return "Heading 1";
  if (s.h2) return "Heading 2";
  if (s.h3) return "Heading 3";
  return "Text";
}

/** Formatting toolbar over a text selection. Buttons keep focus in the editor (mousedown). */
export function EditorBubbleMenu({
  editor,
  linkRequest,
  onComment,
}: {
  editor: Editor;
  linkRequest: number;
  /** Documents (DOC17): start an inline comment thread on the selection. */
  onComment?: () => void;
}) {
  const [menu, setMenu] = useState<Menu>(null);
  const [linking, setLinking] = useState(false);
  const s = useEditorState({ editor, selector: ({ editor: e }) => formatState(e) });

  // A new selection starts with the menus closed.
  const { from, to } = editor.state.selection;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on selection change only
  useEffect(() => {
    setMenu(null);
    setLinking(false);
  }, [from, to]);

  useEffect(() => {
    if (linkRequest > 0) setLinking(true);
  }, [linkRequest]);

  const chain = () => editor.chain().focus();
  const act: Act = (run) => () => {
    run();
    setMenu(null);
  };

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top-start", offset: 8, flip: true }}
      shouldShow={({ editor: e, state, from: f, to: t }) => {
        if (!e.isEditable || f === t) return false;
        // Node and table-cell selections have their own controls.
        if (state.selection instanceof NodeSelection || state.selection instanceof CellSelection)
          return false;
        return !state.selection.$from.parent.type.spec.code;
      }}
      className="rich-text-bubble"
    >
      <div
        role="toolbar"
        aria-label="Formatting"
        className="relative flex items-center gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
      >
        {linking ? (
          <LinkInput
            initial={s.href}
            onDone={(href) => {
              setLinking(false);
              if (href === null) return;
              if (href === "") chain().extendMarkRange("link").unsetLink().run();
              else chain().extendMarkRange("link").setLink({ href }).run();
            }}
          />
        ) : (
          <FormattingButtons
            s={s}
            chain={chain}
            onToggleMenu={(m) => setMenu(menu === m ? null : m)}
            onLink={() => setLinking(true)}
            onComment={onComment}
          />
        )}

        {menu === "style" && <StyleDropdown s={s} chain={chain} act={act} />}
        {menu === "list" && <ListDropdown s={s} chain={chain} act={act} />}
        {menu === "more" && <MoreDropdown s={s} chain={chain} act={act} />}
      </div>
    </BubbleMenu>
  );
}

function FormattingButtons({
  s,
  chain,
  onToggleMenu,
  onLink,
  onComment,
}: {
  s: FormatState;
  chain: Chain;
  onToggleMenu: (menu: Exclude<Menu, null>) => void;
  onLink: () => void;
  onComment?: () => void;
}) {
  const style = textStyle(s);
  return (
    <>
      <MenuButton label="Text style" onClick={() => onToggleMenu("style")} wide>
        <span className="text-[12px]">
          {style === "Text" ? "Aa" : style.replace("Heading ", "H")}
        </span>
        <ChevronDown className="size-3" />
      </MenuButton>
      <MenuButton label="List" onClick={() => onToggleMenu("list")} wide>
        {s.ordered ? <ListOrdered /> : s.task ? <ListChecks /> : <List />}
        <ChevronDown className="size-3" />
      </MenuButton>
      <MenuDivider />
      <MenuButton
        label={`Bold (${mod}B)`}
        active={s.bold}
        onClick={() => chain().toggleBold().run()}
      >
        <Bold />
      </MenuButton>
      <MenuButton
        label={`Italic (${mod}I)`}
        active={s.italic}
        onClick={() => chain().toggleItalic().run()}
      >
        <Italic />
      </MenuButton>
      <MenuButton
        label={`Strikethrough (${mod}Shift+S)`}
        active={s.strike}
        onClick={() => chain().toggleStrike().run()}
      >
        <Strikethrough />
      </MenuButton>
      <MenuButton
        label={`Code (${mod}E)`}
        active={s.code}
        onClick={() => chain().toggleCode().run()}
      >
        <Code />
      </MenuButton>
      <MenuButton
        label={`Highlight (${mod}Shift+H)`}
        active={s.highlight}
        onClick={() => chain().toggleHighlight().run()}
      >
        <Highlighter />
      </MenuButton>
      <MenuButton label={s.link ? "Edit link" : `Link (${mod}K)`} active={s.link} onClick={onLink}>
        <Link2 />
      </MenuButton>
      {onComment && (
        <MenuButton label={`Comment (${mod}Alt+M)`} onClick={onComment}>
          <MessageSquarePlus />
        </MenuButton>
      )}
      <MenuButton label="More" onClick={() => onToggleMenu("more")}>
        <Ellipsis />
      </MenuButton>
    </>
  );
}

type DropdownProps = { s: FormatState; chain: Chain; act: Act };

function StyleDropdown({ s, chain, act }: DropdownProps) {
  return (
    <Dropdown>
      {(
        [
          ["Text", !s.h1 && !s.h2 && !s.h3, () => chain().setParagraph().run()],
          ["Heading 1", s.h1, () => chain().setHeading({ level: 1 }).run()],
          ["Heading 2", s.h2, () => chain().setHeading({ level: 2 }).run()],
          ["Heading 3", s.h3, () => chain().setHeading({ level: 3 }).run()],
        ] as const
      ).map(([label, active, run]) => (
        <DropdownItem key={label} active={active} onClick={act(() => run())}>
          {label}
        </DropdownItem>
      ))}
    </Dropdown>
  );
}

function ListDropdown({ s, chain, act }: DropdownProps) {
  return (
    <Dropdown offset={36}>
      <DropdownItem
        icon={<List />}
        active={s.bullet}
        onClick={act(() => chain().toggleBulletList().run())}
      >
        Bulleted list
      </DropdownItem>
      <DropdownItem
        icon={<ListOrdered />}
        active={s.ordered}
        onClick={act(() => chain().toggleOrderedList().run())}
      >
        Numbered list
      </DropdownItem>
      <DropdownItem
        icon={<ListChecks />}
        active={s.task}
        onClick={act(() => chain().toggleTaskList().run())}
      >
        Checklist
      </DropdownItem>
    </Dropdown>
  );
}

function MoreDropdown({ s, chain, act }: DropdownProps) {
  return (
    <Dropdown align="end">
      <DropdownItem
        icon={<Underline />}
        active={s.underline}
        onClick={act(() => chain().toggleUnderline().run())}
      >
        Underline
      </DropdownItem>
      <DropdownItem
        icon={<Quote />}
        active={s.quote}
        onClick={act(() => chain().toggleBlockquote().run())}
      >
        Quote
      </DropdownItem>
      <DropdownItem icon={<Info />} onClick={act(() => chain().wrapIn("callout").run())}>
        Callout
      </DropdownItem>
      {s.link && (
        <DropdownItem
          icon={<Unlink />}
          onClick={act(() => chain().extendMarkRange("link").unsetLink().run())}
        >
          Remove link
        </DropdownItem>
      )}
      <DropdownItem
        icon={<RemoveFormatting />}
        onClick={act(() => chain().unsetAllMarks().clearNodes().run())}
      >
        Clear formatting
      </DropdownItem>
    </Dropdown>
  );
}

function LinkInput({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (href: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const submit = () => {
    if (!value.trim()) return onDone("");
    const href = normalizeLink(value);
    if (!href) return setInvalid(true);
    onDone(href);
  };
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        ref={ref}
        aria-label="Link URL"
        aria-invalid={invalid}
        placeholder="Paste a link…"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onDone(null);
          }
        }}
        className={cn(
          "h-7 w-60 rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground",
          invalid && "text-destructive",
        )}
      />
      <MenuButton label="Apply link" onClick={submit}>
        <Check />
      </MenuButton>
    </form>
  );
}

export function MenuButton({
  label,
  active,
  wide,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  wide?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-7 items-center justify-center gap-0.5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4",
        wide ? "px-1.5" : "w-7",
        active && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function MenuDivider() {
  return <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />;
}

function Dropdown({
  children,
  align = "start",
  offset = 0,
}: {
  children: ReactNode;
  align?: "start" | "end";
  offset?: number;
}) {
  return (
    <div
      role="menu"
      style={align === "start" ? { left: offset } : undefined}
      className={cn(
        "absolute top-full z-10 mt-1 w-44 rounded-lg border bg-popover p-1 shadow-lg",
        align === "end" && "right-0",
      )}
    >
      {children}
    </div>
  );
}

function DropdownItem({
  icon,
  active,
  onClick,
  children,
}: {
  icon?: ReactNode;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={Boolean(active)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground"
    >
      {icon}
      <span className="flex-1">{children}</span>
      {active && <Check className="size-3.5" />}
    </button>
  );
}
