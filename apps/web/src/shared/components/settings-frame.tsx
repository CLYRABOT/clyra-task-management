import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "./page-header.tsx";

/**
 * One settings page: header with a "Settings › Title" trail, then a centred column. Used by every
 * page under /settings, whichever feature owns it.
 */
export function SettingsFrame({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader>
        <span className="text-muted-foreground">Settings</span>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <h1 className="truncate font-medium">{title}</h1>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl px-5 py-8 md:px-10">
          {description && <p className="mb-6 text-[13px] text-muted-foreground">{description}</p>}
          <div className="flex flex-col gap-10">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** A titled group of settings inside a SettingsFrame. */
export function SettingsSection({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = `settings-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 id={id} className="text-sm font-semibold">
            {title}
          </h2>
          {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
