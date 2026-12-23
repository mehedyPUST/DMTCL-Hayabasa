import type { ReactNode } from 'react';
import { LoginUtilityBar } from '../../components/auth/LoginUtilityBar.tsx';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="h-dvh overflow-y-auto overscroll-y-contain scrollbar-subtle amanah-ambient-canvas text-slate-900 dark:text-slate-100">
      <div className="min-h-full w-full max-w-[1160px] mx-auto px-[max(0.875rem,env(safe-area-inset-left))] sm:px-6 lg:px-8 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col">
        <main className="w-full min-w-0 flex-1 flex flex-col justify-center">
          {children}
        </main>
        <LoginUtilityBar className="lg:hidden" />
      </div>
    </div>
  );
}
