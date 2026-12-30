/* The settings: a page with a list of its own, each with an address. */
import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { usePlace } from '@/lib/nav';
import { Empty, Safe } from '@/ui';
import { LINE } from './line';
import { useSettings } from './places';

export function Settings() {
  const at = usePlace(s => s.settings);
  const groups = useSettings();
  const place = groups.flatMap(g => g.of).find(p => p.id === at);
  const menu = useRef<HTMLElement>(null);
  // on a phone the list is one line, and what is open may stand outside of it
  useEffect(() => void menu.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }), [place]);
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <nav ref={menu} aria-label="Settings" className="flex shrink-0 gap-5 overflow-x-auto border-line px-3 max-md:border-b max-md:py-2 md:w-60 md:flex-col md:overflow-y-auto md:border-r md:pt-9">
        {groups.map(g => (
          <section key={g.name} className="flex gap-0.5 md:flex-col">
            <h2 className="px-3 pb-1 text-[12.5px] text-quiet max-md:sr-only">{g.name}</h2>
            {g.of.map(p => <Link key={p.id} to={`/settings/${p.id}`} aria-current={p === place ? 'page' : undefined} className={LINE}><p.Icon className="max-md:hidden" /> <span className="whitespace-nowrap">{p.name}</span></Link>)}
          </section>
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{place ? <Safe key={place.id}><place.Page /></Safe> : <Empty>This setting is not there, or only for admins.</Empty>}</div>
    </div>
  );
}
