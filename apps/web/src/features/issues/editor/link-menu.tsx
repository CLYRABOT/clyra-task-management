/**
 * Links in the editor: a pasted link to something in this workspace becomes a live chip, and a
 * small toolbar on a link (or a chip) opens, edits, comments on, converts or removes it.
 */
import { documentSlug } from "@clyra/domain";
import { useRouter } from "@tanstack/react-router";
import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { type Editor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { ExternalLink, Link2, MessageSquarePlus, PanelTop, Pencil, Trash2 } from "lucide-react";
import { issuesStore } from "../data/store.ts";
import { MenuButton, MenuDivider } from "./bubble-menu.tsx";
import { parseAppLink } from "./entity-search.ts";
import { choiceNode } from "./mention.tsx";

type MentionJson = ReturnType<typeof choiceNode>;

/** The chip a link to this workspace stands for, if the writer can see what it points at. */
export function appLinkNode(href: string, workspaceKey: string): MentionJson | null {
  if (typeof window === "undefined") return null;
  const link = parseAppLink(href, window.location.origin, workspaceKey);
  if (!link) return null;
  const s = issuesStore.state;
  if (link.kind === "document") {
    const doc = s.documents.find(
      (d) => !d.deletedAt && d.id.replace(/-/g, "").endsWith(link.shortId),
    );
    if (!doc) return null;
    return choiceNode({
      kind: "document",
      id: doc.id,
      label: doc.title || "Untitled",
      href: `/${workspaceKey}/document/${documentSlug(doc)}`,
    });
  }
  if (link.kind === "issue") {
    const dash = link.identifier.lastIndexOf("-");
    const key = link.identifier.slice(0, dash);
    const number = Number(link.identifier.slice(dash + 1));
    const team = s.teams.find((t) => t.key === key || t.previousKeys.includes(key));
    const issue = team && s.issues.find((i) => i.teamId === team.id && i.number === number);
    if (!team || !issue) return null;
    const identifier = `${team.key}-${issue.number}`;
    return choiceNode({
      kind: "issue",
      id: issue.id,
      label: identifier,
      href: `/${workspaceKey}/issue/${identifier}`,
    });
  }
  const item =
    link.kind === "project"
      ? s.projects.find((p) => p.id === link.id)
      : s.initiatives.find((i) => i.id === link.id);
  if (!item) return null;
  return choiceNode({
    kind: link.kind,
    id: item.id,
    label: item.name,
    href: `/${workspaceKey}/${link.kind}/${item.id}`,
  });
}

/** Pasting a lone link to a document, issue, project or initiative inserts its chip. */
export function appLinkPaste(workspaceKey: string | undefined) {
  return Extension.create({
    name: "appLinkPaste",
    // Ahead of the link extension, which would otherwise turn the URL into a plain link.
    priority: 1000,
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        new Plugin({
          key: new PluginKey("appLinkPaste"),
          props: {
            handlePaste: (view, event) => {
              if (!workspaceKey || !view.state.selection.empty) return false;
              const text = event.clipboardData?.getData("text/plain").trim() ?? "";
              if (!text || /\s/.test(text)) return false;
              const node = appLinkNode(text, workspaceKey);
              if (!node) return false;
              editor
                .chain()
                .focus()
                .insertContent([node, { type: "text", text: " " }])
                .run();
              return true;
            },
          },
        }),
      ];
    },
  });
}

const CHIPS = new Set(["documentMention", "entityMention"]);

/** The text a chip reads as, for turning it back into a plain link. */
function chipText(attrs: Record<string, unknown>, type: string): string {
  const s = issuesStore.state;
  if (type === "documentMention")
    return s.documents.find((d) => d.id === attrs.id)?.title || String(attrs.label || "Document");
  if (attrs.kind === "issue") {
    const issue = s.issues.find((i) => i.id === attrs.id);
    return issue ? `${attrs.label} ${issue.title}` : String(attrs.label || "Issue");
  }
  return String(attrs.label || "Link");
}

/**
 * The toolbar over a link under the cursor, or a selected chip: the address, open, edit, show as
 * a chip (links into this workspace) or as a link (chips), comment, and remove.
 */
export function LinkMenu({
  editor,
  workspaceKey,
  onEdit,
  onComment,
}: {
  editor: Editor;
  workspaceKey: string | undefined;
  /** Select the whole link and open the formatting bubble's link field. */
  onEdit: () => void;
  onComment?: () => void;
}) {
  const router = useRouter();
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const sel = e.state.selection;
      const chip = sel instanceof NodeSelection && CHIPS.has(sel.node.type.name) ? sel.node : null;
      const href = chip
        ? String(chip.attrs.href ?? "")
        : ((e.getAttributes("link").href as string | undefined) ?? "");
      return {
        chip: chip ? { type: chip.type.name, attrs: chip.attrs } : null,
        href,
        mention: !chip && href && workspaceKey ? appLinkNode(href, workspaceKey) : null,
      };
    },
  });

  const open = () => {
    if (!s.href) return;
    if (s.href.startsWith("/")) router.history.push(s.href);
    else window.open(s.href, "_blank", "noopener,noreferrer");
  };
  const chain = () => editor.chain().focus();
  const selectLink = () => chain().extendMarkRange("link").run();

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="linkMenu"
      options={{ placement: "top-start", offset: 8, flip: true }}
      shouldShow={({ editor: e, state }) => {
        if (!e.isEditable) return false;
        const sel = state.selection;
        if (sel instanceof NodeSelection) return CHIPS.has(sel.node.type.name);
        return sel.empty && e.isActive("link");
      }}
      className="rich-text-bubble"
    >
      <div
        role="toolbar"
        aria-label="Link"
        className="flex max-w-[min(28rem,90vw)] items-center gap-0.5 rounded-full border bg-popover py-1 pr-1 pl-3 text-popover-foreground shadow-lg"
      >
        <span className="min-w-0 flex-1 truncate pr-1 text-[13px] text-muted-foreground">
          {s.href.startsWith("/") ? `${window.location.origin}${s.href}` : s.href}
        </span>
        <MenuButton label="Open link" onClick={open}>
          <ExternalLink />
        </MenuButton>
        {!s.chip && (
          <MenuButton
            label="Edit link"
            onClick={() => {
              selectLink();
              onEdit();
            }}
          >
            <Pencil />
          </MenuButton>
        )}
        {s.mention && (
          <MenuButton
            label="Show as mention"
            onClick={() => {
              const node = s.mention;
              if (node) chain().extendMarkRange("link").insertContent(node).run();
            }}
          >
            <PanelTop />
          </MenuButton>
        )}
        {s.chip && (
          <MenuButton
            label="Show as link"
            onClick={() => {
              const chip = s.chip;
              if (!chip) return;
              chain()
                .insertContent({
                  type: "text",
                  text: chipText(chip.attrs, chip.type),
                  marks: [{ type: "link", attrs: { href: s.href } }],
                })
                .run();
            }}
          >
            <Link2 />
          </MenuButton>
        )}
        {onComment && !s.chip && (
          <MenuButton
            label="Comment"
            onClick={() => {
              selectLink();
              onComment();
            }}
          >
            <MessageSquarePlus />
          </MenuButton>
        )}
        <MenuDivider />
        <MenuButton
          label={s.chip ? "Remove" : "Remove link"}
          onClick={() =>
            s.chip
              ? chain().deleteSelection().run()
              : chain().extendMarkRange("link").unsetLink().run()
          }
        >
          <Trash2 />
        </MenuButton>
      </div>
    </BubbleMenu>
  );
}
