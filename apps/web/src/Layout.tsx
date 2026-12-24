import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router';
import { useIsWaking } from './waking.ts';

const LINKS = [
  { to: '/', label: 'Inbox' },
  { to: '/try', label: 'Try your own' },
  { to: '/evals', label: 'Evals' },
];

export function Layout() {
  const { pathname } = useLocation();
  const isLoading = useNavigation().state === 'loading';
  const isWaking = useIsWaking();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);

  // A new page moves the focus, as a full page load would. A new filter does not.
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="button sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10">
        Skip to content
      </a>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-x-5 px-4 sm:gap-x-8">
          <Link to="/" className="py-3 text-lg font-semibold" aria-label="POGuard, inbox">
            POGuard
          </Link>
          <nav aria-label="Main" className="flex gap-x-1">
            {LINKS.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end
                className="flex min-h-11 items-center rounded px-2 text-muted hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-strong sm:px-3"
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main ref={main} id="main" tabIndex={-1} aria-busy={isLoading} className="mx-auto w-full max-w-6xl grow px-4 py-5 sm:py-6">
        <p role="status" className="sr-only">
          {isLoading ? 'Loading' : ''}
        </p>
        <div role="status" className="mb-5 rounded bg-accent-soft px-3 py-2 empty:hidden">
          {isWaking && (
            <>
              <p className="font-semibold text-accent-strong">The demo server is waking up</p>
              <p className="max-w-[80ch] text-pretty">
                It sleeps when nobody is using it, and waking takes about a minute. Keep this page open, it will continue by itself.
              </p>
            </>
          )}
        </div>
        <div className={isLoading ? 'opacity-60 transition-opacity delay-150 motion-reduce:transition-none' : undefined}>
          <Outlet />
        </div>
      </main>
      <footer className="border-t border-line">
        <p className="mx-auto w-full max-w-6xl px-4 py-3 text-sm text-muted">Synthetic data. No email is sent.</p>
      </footer>
      <ScrollRestoration />
    </div>
  );
}
