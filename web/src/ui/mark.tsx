import { cn } from '@/lib/format';

/** The mark of Dezent: a signature like that of each agent (figure.tsx), whose four bars make a D. */
export const Mark = ({ size = 24, className }: { size?: number; className?: string }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className={cn('shrink-0 fill-accent', className)}>
    <path d={D} />
  </svg>
);
const bar = (x: number, y: number, width: number) => `M${x + 1.5} ${y}h${width - 3}a1.5 1.5 0 0 1 0 3h${3 - width}a1.5 1.5 0 0 1 0-3z`;
const D = [13, 18, 18, 13].map((width, n) => bar(3, 3 + n * 5, width)).join('');
