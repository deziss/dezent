/* A page of the studio that is still to be built: what will stand there, and what works until then. */
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Page } from '@/ui';

export const Soon = ({ title, will, now }: { title: string; will: string; now: ReactNode }) => (
  <Page title={title}>
    <div className="grid max-w-[60ch] gap-3 border-t pt-4 text-pretty">
      <p>{will}</p>
      <p className="text-quiet">{now}</p>
    </div>
  </Page>
);
export const To = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="text-accent underline underline-offset-2">{children}</Link>;
