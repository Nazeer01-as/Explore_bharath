import { useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import {
  Briefcase,
  CalendarDays,
  Compass,
  FlaskConical,
  Home,
  LogIn,
  MapPin,
  Menu,
  User as UserIcon,
  X,
} from 'lucide-react';
import { Button, Link } from './ui';

const NAV = [
  { to: '/', label: 'Home', Icon: Home },
  { to: '/plan', label: 'Plan Trip', Icon: CalendarDays },
  { to: '/explore', label: 'Explore India', Icon: MapPin },
  { to: '/dashboard', label: 'My Trips', Icon: Briefcase },
  { to: '/research', label: 'Research', Icon: FlaskConical },
] as const;

export function Layout({ path, user, onSignIn, notice, children }: {
  path: string; user: User | null; onSignIn: () => void; notice: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  const isActive = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));

  return (
    <div className="flex min-h-screen bg-[#F5F2EB] text-ink">
      {/* Desktop dark forest-green sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col justify-between bg-brand-sidebar text-white shadow-xl lg:flex print:hidden">
        <div className="flex flex-col p-4">
          <Link to="/" className="mb-6 flex flex-col items-center gap-1.5 rounded-2xl px-2 py-2 text-center">
            <img
              src="/images/explore_barath_crest.jpg"
              alt=""
              className="size-12 rounded-full border-2 border-gold/70 object-cover shadow-md"
            />
            <span className="font-display text-xl font-bold leading-tight tracking-tight text-white">
              Explore <span className="text-gold">Barath</span>
            </span>
          </Link>

          <nav aria-label="Main" className="flex flex-col gap-1.5">
            {NAV.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${
                    active
                      ? 'bg-[#63A86E] text-white shadow-sm'
                      : 'text-white/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-6 border-t border-white/15 pt-4">
            {user ? (
              <Link
                to="/dashboard"
                className="flex items-center gap-2.5 rounded-xl bg-white/10 px-3 py-2 text-sm font-medium text-white transition hover:bg-white/15"
              >
                <UserIcon className="size-4 text-gold" aria-hidden />
                <span className="truncate">{user.displayName ?? user.email ?? 'Account'}</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
              >
                <LogIn className="size-4" aria-hidden /> Sign in
              </button>
            )}
          </div>
        </div>

        {/* Bottom heritage tagline + subtle monument artwork */}
        <div className="relative overflow-hidden px-5 pb-5 pt-4">
          <p className="relative z-10 font-display text-lg font-bold italic leading-snug text-white">
            Discover India…
            <span className="block text-gold">Your Way</span>
          </p>
          <img
            src="/images/monument_taj_mahal_1797396459646.jpg"
            alt=""
            className="pointer-events-none absolute -bottom-2 right-0 h-28 w-full object-cover opacity-15 mix-blend-luminosity"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-transparent via-brand-sidebar/60 to-brand-sidebar" />
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile & tablet header */}
        <header className="sticky top-0 z-[1100] border-b border-brand/10 bg-brand-sidebar text-white lg:hidden print:hidden">
          <div className="flex h-14 items-center justify-between px-4">
            <Link to="/" className="flex items-center gap-2 font-display text-lg font-bold text-white">
              <Compass className="size-5 text-gold" aria-hidden />
              <span>Explore <span className="text-gold">Barath</span></span>
            </Link>
            <div className="flex items-center gap-2">
              {user ? (
                <Link to="/dashboard" className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
                  {user.displayName?.split(' ')[0] ?? 'Account'}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/30 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <LogIn className="size-3.5" aria-hidden /> Sign in
                </button>
              )}
              <button
                type="button"
                className="rounded-full p-2 text-white hover:bg-white/10"
                aria-label="Menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? <X className="size-5" /> : <Menu className="size-5" />}
              </button>
            </div>
          </div>
          {open && (
            <nav aria-label="Mobile" className="flex flex-col gap-1 border-t border-white/15 bg-brand-dark px-3 py-3">
              {NAV.map(({ to, label, Icon }) => {
                const active = isActive(to);
                return (
                  <Link
                    key={to}
                    to={to}
                    onClick={() => setOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold ${
                      active ? 'bg-[#63A86E] text-white' : 'text-white/85 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </Link>
                );
              })}
              {!user && (
                <Button variant="light" className="mt-2 w-full" onClick={() => { setOpen(false); onSignIn(); }}>
                  <LogIn className="size-4" aria-hidden /> Sign in with Google
                </Button>
              )}
            </nav>
          )}
        </header>

        {notice && (
          <div role="alert" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
            {notice}
          </div>
        )}

        <main className="flex-1 pb-10">{children}</main>

        <footer className="border-t border-brand/10 bg-[#ECE7DC] text-ink/70 print:hidden">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <p>
              <span className="font-display font-bold text-brand">Explore Barath</span> · Crowd-aware AI trip planning across India
            </p>
            <nav aria-label="Footer" className="flex flex-wrap gap-4 font-medium">
              <Link to="/explore" className="hover:text-brand">Destinations</Link>
              <Link to="/plan" className="hover:text-brand">Plan a trip</Link>
              <Link to="/research" className="hover:text-brand">Project research</Link>
            </nav>
          </div>
        </footer>
      </div>
    </div>
  );
}
