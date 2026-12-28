import { cn } from "@clyra/ui/lib/utils";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Mail, X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { z } from "zod";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { type InvitablePerson, invitableQuery } from "../data/members.ts";

export type Invitee =
  { kind: "email"; email: string } | { kind: "person"; person: Omit<InvitablePerson, "status"> };

const email = z.email();
const keyOf = (i: Invitee) => (i.kind === "email" ? i.email : `@${i.person.username}`);
const STATUS = { member: "Already a member", invited: "Already invited" };

/** Splits "a@x.com, b@y.com\nc@z.com" into addresses, and reports the ones that aren't valid. */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  const parts = [...new Set(text.split(/[\s,;]+/).map((p) => p.trim().toLowerCase()))].filter(
    Boolean,
  );
  return {
    valid: parts.filter((p) => email.safeParse(p).success),
    invalid: parts.filter((p) => !email.safeParse(p).success),
  };
}

export function addInvitees(current: Invitee[], more: Invitee[]): Invitee[] {
  const seen = new Set(current.map(keyOf));
  return [...current, ...more.filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i)))];
}

/**
 * Who to invite: search people on this server by username or name, or type email addresses.
 * Choices become chips; the text still being typed stays with the caller, which submits it too.
 */
export function InviteePicker({
  id,
  workspaceId,
  value,
  onChange,
  text,
  onTextChange,
  onSubmit,
  errorId,
}: {
  id: string;
  workspaceId: string;
  value: Invitee[];
  onChange: (next: Invitee[]) => void;
  text: string;
  onTextChange: (text: string) => void;
  onSubmit: () => void;
  errorId?: string | undefined;
}) {
  const query = text.trim();
  const [debounced] = useDebouncedValue(query, { wait: 150 });
  // One word or a full name is a search; anything with an @ inside or a list is addresses.
  const searching = query.replace(/^@/, "").length >= 2 && !/.@|[,;\n]/.test(query);
  const people = useQuery({
    ...invitableQuery(workspaceId, debounced),
    enabled: searching && debounced.replace(/^@/, "").length >= 2,
    placeholderData: keepPreviousData,
  });
  const chosen = new Set(value.map(keyOf));
  const found = searching ? (people.data ?? []).filter((p) => !chosen.has(`@${p.username}`)) : [];
  const [active, setActive] = useState(0);
  const index = Math.min(active, Math.max(0, found.length - 1));
  const listId = `${id}-people`;
  const optionId = (p: InvitablePerson) => `${listId}-${p.id}`;

  const pick = (p: InvitablePerson) => {
    if (p.status) return;
    const { status: _, ...person } = p;
    onChange(addInvitees(value, [{ kind: "person", person }]));
    onTextChange("");
    setActive(0);
  };
  const takeEmails = () => {
    const { valid, invalid } = parseEmails(text);
    if (!valid.length) return false;
    onChange(
      addInvitees(
        value,
        valid.map((e) => ({ kind: "email", email: e })),
      ),
    );
    onTextChange(invalid.join(" "));
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) return onSubmit();
      const person = found[index];
      if (person) pick(person);
      else if (!takeEmails()) onSubmit();
    } else if (e.key === "," || e.key === ";" || e.key === " ") {
      if (takeEmails()) e.preventDefault();
    } else if (e.key === "ArrowDown" && found.length) {
      e.preventDefault();
      setActive((index + 1) % found.length);
    } else if (e.key === "ArrowUp" && found.length) {
      e.preventDefault();
      setActive((index - 1 + found.length) % found.length);
    } else if (e.key === "Backspace" && !text) {
      onChange(value.slice(0, -1));
    }
  };

  const activePerson = found[index];
  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          "flex max-h-36 min-h-10 flex-wrap items-center gap-1.5 overflow-y-auto rounded-md border bg-background px-2 py-1.5 shadow-xs focus-within:ring-2 focus-within:ring-ring/50",
          errorId && "border-destructive",
        )}
      >
        {value.map((i) => (
          <span
            key={keyOf(i)}
            className="flex h-6 max-w-full items-center gap-1.5 rounded bg-accent pr-0.5 pl-1.5 text-[12px]"
          >
            {i.kind === "person" ? (
              <UserAvatar
                id={i.person.id}
                name={i.person.name}
                image={i.person.image}
                className="size-4"
              />
            ) : (
              <Mail className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="truncate">{keyOf(i)}</span>
            <button
              type="button"
              aria-label={`Remove ${keyOf(i)}`}
              className="rounded p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => onChange(value.filter((v) => v !== i))}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          id={id}
          role="combobox"
          aria-label="People to invite"
          aria-expanded={found.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activePerson && optionId(activePerson)}
          aria-invalid={Boolean(errorId)}
          aria-describedby={errorId}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={value.length ? "" : "Username, name or email"}
          value={text}
          onChange={(e) => {
            onTextChange(e.target.value);
            setActive(0);
          }}
          onPaste={(e) => {
            // Line breaks in a pasted list would vanish in a one-line input and join addresses.
            const pasted = e.clipboardData.getData("text");
            if (!/[\s,;]/.test(pasted.trim())) return;
            const { valid, invalid } = parseEmails(pasted);
            if (!valid.length) return;
            e.preventDefault();
            onChange(
              addInvitees(
                value,
                valid.map((v) => ({ kind: "email", email: v })),
              ),
            );
            onTextChange([text.trim(), ...invalid].filter(Boolean).join(" "));
          }}
          onKeyDown={onKeyDown}
          className="h-6 min-w-32 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      {found.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label="People on this server"
          className="max-h-60 overflow-y-auto rounded-md border p-1"
        >
          {found.map((p, i) => (
            <div
              key={p.id}
              id={optionId(p)}
              role="option"
              tabIndex={-1}
              aria-selected={i === index}
              aria-disabled={Boolean(p.status)}
              // Keeps the focus in the input.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(p)}
              onKeyDown={() => {}}
              className={cn(
                "flex cursor-default items-center gap-2.5 rounded px-2 py-1.5",
                i === index && "bg-accent",
                p.status && "opacity-60",
              )}
            >
              <UserAvatar id={p.id} name={p.name} image={p.image} className="size-6" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{p.name}</p>
                <p className="truncate text-[12px] text-muted-foreground">@{p.username}</p>
              </div>
              {p.status && (
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {STATUS[p.status]}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {searching &&
        debounced === query &&
        people.isSuccess &&
        !people.isFetching &&
        !people.data.length && (
          <p role="status" className="text-[12px] text-muted-foreground">
            Nobody here matches “{query}”. To invite someone new, enter their email address.
          </p>
        )}
    </div>
  );
}
