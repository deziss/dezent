/* Asks the unsaved draft one question. The draft answers with the team it would have; what would change or send something is
   listed, not done, so the page says so plainly. */
import { useState } from 'react';
import { why } from '@/lib/api';
import { tryDraft, type Doc, type Parts, type Tried } from '@/lib/data/specs';
import { Text } from '@/parts/text';
import { Button, Field } from '@/ui';
import { AgentSuites } from '@/studio/tests/AgentTests';
import { Tag, Writes } from './parts';

interface Props {
  name: string;
  doc: Doc;
  parts: Parts;
  /** The draft has no problems the check knows of. */
  ready: boolean;
}

export function Try({ name, doc, parts, ready }: Props) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Tried | null>(null);
  const [error, setError] = useState<string | null>(null);
  const writes = new Set(parts.tools.filter(t => t.writes).map(t => t.name));

  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await tryDraft(name, doc, question.trim()));
    } catch (e) {
      setAnswer(null);
      setError(why(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid max-w-[64ch] gap-5">
      <p className="text-pretty text-quiet">
        Ask this version one question, as it is now on this page, with your own access. Nothing is saved and no chat is kept.
        Anything that would change something or send a message is listed below, and is not done.
      </p>
      <form className="grid gap-3" onSubmit={e => (e.preventDefault(), ready && question.trim() && void ask())}>
        <label className="grid gap-1.5 font-medium">A question
          <Field value={question} onChange={e => setQuestion(e.target.value)} placeholder="Which hosts are down?" className="font-normal" maxLength={2000} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" look="solid" disabled={busy || !question.trim() || !ready}>{busy ? 'Thinking…' : 'Ask this version'}</Button>
          {!ready && <p className="text-[12.5px] text-quiet">Fix what is marked in Edit first.</p>}
        </div>
      </form>
      {error && <p role="alert" className="text-pretty text-bad">{error}</p>}
      {answer && (
        <section aria-label="Answer" className="grid gap-4 rounded-xl border bg-card p-4">
          {answer.error && <p className="text-bad">It stopped: {answer.error}</p>}
          {answer.text ? <div className="answer"><Text>{answer.text}</Text></div> : <p className="text-quiet">No answer.</p>}
          <div className="grid gap-2 border-t pt-3">
            <p className="font-medium">What it would have done</p>
            {answer.would.length === 0 && <p className="text-quiet">Nothing that would change something or send a message.</p>}
            <ul className="grid gap-2">
              {answer.would.map((w, i) => (
                <li key={i} className="grid gap-1 rounded-lg bg-soft px-3 py-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{w.tool}</span>
                    {writes.has(w.tool) && <Writes />}
                    {w.asks && <Tag tone="warn">Would wait for your yes</Tag>}
                  </span>
                  <code className="text-[12px] break-all text-quiet">{JSON.stringify(w.args)}</code>
                </li>
              ))}
            </ul>
            {answer.more && <p className="text-[12.5px] text-quiet">There were more such calls than these.</p>}
          </div>
        </section>
      )}
      <AgentSuites name={name} doc={doc} ready={ready} />
    </div>
  );
}
