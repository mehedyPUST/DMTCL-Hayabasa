import type { ReactNode } from 'react';
import { PublicShell } from '../../components/layout/PublicShell.tsx';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return <PublicShell>{children}</PublicShell>;
}
