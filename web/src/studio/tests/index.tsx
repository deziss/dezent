/* The Tests section: the suites at `/tests`, one suite at `/tests/$name` (`new` for one not made yet), and one run at `/tests/runs/$run`. */
import { useParams, useSearch } from '@tanstack/react-router';
import { RunPage } from './RunPage';
import { SuiteList } from './List';
import { SuitePage } from './Suite';

/** The address says it in words: a number in it is read as text here too. */
const text = (v: unknown) => (v === undefined || v === null ? '' : String(v));

export default function Tests() {
  const { name, run } = useParams({ strict: false });
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  if (run) return <RunPage id={run} />;
  if (name) return <SuitePage id={name} agent={text(search.agent)} ask={text(search.ask) || undefined} />;
  return <SuiteList agent={text(search.agent)} />;
}
