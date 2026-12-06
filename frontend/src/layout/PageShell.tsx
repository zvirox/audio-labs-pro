import type { ReactNode } from 'react';

interface PageShellProps {
  /** Page title, ≤ 3 words (DESIGN.md §4.3). */
  title?: string;
  /** One optional subtitle, ≤ 8 words, or none. */
  subtitle?: string;
  /** Toolbar/actions rendered at the end of the header row. */
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * The single page shell for every workspace (DESIGN.md §4.2):
 * `max-width 1120px` centered, `24px` page padding, `24px` section gaps,
 * `20/28` page title, one optional subtitle. Workspaces compose inside it.
 */
export function PageShell({
  title,
  subtitle,
  actions,
  children,
}: PageShellProps) {
  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 p-6">
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h1 className="truncate text-[20px] font-semibold leading-7 text-fg">
                {title}
              </h1>
            )}
            {subtitle && (
              <p className="mt-1 text-[13px] text-secondary">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}