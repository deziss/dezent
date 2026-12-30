/* Each agent has a signature of its own (lib/signature.ts). What the agent does now is seen in how the bars move. */
import type { CSSProperties } from 'react';
import { cn } from '@/lib/format';
import { signatureOf } from '@/lib/signature';
import './figure.css';

export type Mood = 'idle' | 'thinking' | 'working' | 'waiting' | 'done' | 'blocked' | 'asleep';

export interface FigureProps {
  /** The agent's name. */
  of: string;
  piece?: string;
  mood?: Mood;
  size?: number;
  /** Does not move, for lists of many. */
  still?: boolean;
  className?: string;
}
export function Figure({ of, piece, mood = 'idle', size = 24, still, className }: FigureProps) {
  const { bars, lead } = signatureOf(of, piece);
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden data-mood={mood} data-still={still || undefined} className={cn('figure shrink-0', className)}>
      {bars.map((b, n) => <rect key={n} x={3 + b.x} y={3 + n * 5} width={b.width} height="3" rx="1.5" className={n === lead ? 'fig-lead' : 'fig-bar'} style={{ '--n': n } as CSSProperties} />)}
    </svg>
  );
}
