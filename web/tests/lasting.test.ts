import { expect, test } from 'vitest';
import { botOf, inOrder, isAssistant, lastingPath, NOTHING, opening, turnOf, wrote } from '../src/lib/lasting';
import type { Message } from '../src/lib/chat';

const at = (time: string) => `2026-12-26T${time}:00Z`;

test('calls and background work stand where they happened', () => {
  const said = [
    { id: 'q1', role: 'user', at: at('08:00') }, { id: 'a1', role: 'assistant', at: at('08:01') },
    { id: 'n1', role: 'assistant', news: { }, at: at('08:30') },
    { id: 'q2', role: 'user', at: at('10:00') }, { id: 'a2', role: 'assistant', at: at('10:01') },
  ] as unknown as Message[];
  const lines = inOrder(said, [{ at: at('09:00'), seconds: 60 }], [{ id: 'w', created_at: at('08:10') }]);
  expect(lines.map(l => l.key)).toEqual(['q1', 'work-w', 'n1', `call-${at('09:00')}`, 'q2']);
  expect(lines.filter(l => 'answer' in l && l.answer).length).toBe(2);
});

test('the opening of an answer has no tables and ends with a sentence', () => {
  expect(opening('**Three** fit.\n\n| a | b |')).toBe('Three fit.');
  const long = `${'One short sentence stands here. '.repeat(12)}`;
  expect(opening(long).length).toBeLessThanOrEqual(220);
  expect(opening(long)).toMatch(/\.$/);
});

test('a lasting chat is known by its id, also after one before it was deleted', () => {
  expect([botOf('bot-93b770ed49c9'), botOf('bot-93b770ed49c9-2'), botOf('b91d2127e19d')]).toEqual(['93b770ed49c9', '93b770ed49c9', undefined]);
  expect([isAssistant('assistant'), isAssistant('assistant-3'), isAssistant('assistant-x')]).toEqual([true, true, false]);
  expect([lastingPath('bot-9-2'), lastingPath('assistant'), lastingPath('b91d2127e19d')]).toEqual(['/own-agents/9/chat', '/assistant', undefined]);
});

test('what bots write to each other is told from whose turn it is', () => {
  expect(wrote('Nia: two lines\nof it: here')).toEqual({ name: 'Nia', said: 'two lines\nof it: here' });
  expect([wrote('Nia is next'), turnOf('Nia is next'), turnOf('Nia: hello')]).toEqual([undefined, 'Nia', undefined]);
  expect([NOTHING.test('Nothing to tell.'), NOTHING.test('Nothing to tell you but this')]).toEqual([true, false]);
});
