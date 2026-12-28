import { useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { Compass, LogIn, Menu, X } from 'lucide-react';
import { Button, Link } from './ui';

const NAV = [
  ['/', 'Home'],
  ['/explore', 'Explore'],
  ['/plan', 'Plan trip'],
  ['/assistant', 'Assistant'],
  ['/dashboard', 'My trips'],
] as const;

export function Layout({ path, user, onSignIn, notice, children }: {
  path: string; user: User | null; onSignIn: () => void; notice: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const links = (
    <>
      {NAV.map(([to, label]) => (
        <Link
          key={to}
          to={to}
          onClick={() => setOpen(false)}
          aria-current={path === to ? 'page' : undefined}
          className={`rounded-full px-3 py-2 text-sm font-semibold ${path === to ? 'bg-brand-soft text-brand' : 'text-ink/75 hover:text-brand'}`}
        >
          {label}
        </Link>
      ))}
      {user ? (
        <Link to="/dashboard" onClick={() => setOpen(false)} className="px-3 py-2 text-sm font-semibold text-brand">
          {user.displayName?.split(' ')[0] ?? 'Account'}
        </Link>
      ) : (
        <Button variant="outline" onClick={onSignIn}>
          <LogIn className="size-4" aria-hidden /> Sign in
        </Button>
      )}
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-[1100] border-b border-brand/10 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2 font-display text-lg font-bold text-brand">
            <Compass className="size-6 text-earth" aria-hidden /> Explore Barath
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">{links}</nav>
          <button type="button" className="rounded-full p-2 md:hidden" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X /> : <Menu />}
          </button>
        </div>
        {open && <nav aria-label="Mobile" className="flex flex-col gap-1 border-t border-brand/10 px-4 py-3 md:hidden">{links}</nav>}
      </header>
      {notice && <div role="alert" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">{notice}</div>}
      <main className="flex-1 pb-10">{children}</main>
      <footer className="bg-brand-dark text-white/80 print:hidden">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p><span className="font-display font-bold text-white">Explore Barath</span> · Crowd-aware trip planning across India</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-4">
            <Link to="/explore" className="hover:text-white">Destinations</Link>
            <Link to="/plan" className="hover:text-white">Plan a trip</Link>
            <Link to="/research" className="hover:text-white">Project research</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
