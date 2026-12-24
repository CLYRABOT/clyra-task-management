import type { ReactNode } from "react";
import { PageHeader } from "./page-header.tsx";

/**
 * One settings page: a large title (with page actions on the right), an optional description,
 * then a centred column. On phones a slim header keeps the menu button. Used by every page under
 * /settings, whichever feature owns it.
 */
export function SettingsFrame({
  title,
  description,
  actions,
  wide = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** Buttons beside the title, e.g. "New label". */
  actions?: ReactNode;
  /** Tables get a wider column than forms. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader className="md:hidden">
        <span className="text-muted-foreground">Settings</span>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div
          className={`mx-auto w-full px-5 pt-8 pb-12 md:px-10 md:pt-12 ${wide ? "max-w-5xl" : "max-w-2xl"}`}
        >
          <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {actions && <div className="flex items-center gap-2">{actions}</div>}
          </div>
          {description && (
            <p className="-mt-5 mb-8 text-[13px] text-muted-foreground">{description}</p>
          )}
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
