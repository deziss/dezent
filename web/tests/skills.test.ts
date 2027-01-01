import { expect, test } from 'vitest';
import { mentioned, OWN, textOf } from '../src/lib/data/skills';

test('a text that names files left out says so, once each', () => {
  const left = ['scripts/run.py', 'references/guide.md', 'assets/logo.png'];
  expect(mentioned('Run scripts/run.py, then read the references/ folder.', left)).toEqual(['scripts/run.py', 'references/']);
  expect(mentioned('Just write the report.', left)).toEqual([]);
  expect(mentioned('See scripts/run.py and scripts/run.py again.', left)).toEqual(['scripts/run.py']);
});

test('a folder word counts only when a file under it was left out', () => {
  expect(mentioned('Use the assets/ folder.', ['scripts/run.py'])).toEqual([]);
  expect(mentioned('Use the assets/ folder.', ['assets/logo.png'])).toEqual(['assets/']);
});

test('an uploaded file is read as UTF-8, and one that is not is said so', async () => {
  const good = new File(['# Report\n\nÅsa writes.'], 'a.md');
  expect(await textOf(good)).toEqual({ text: '# Report\n\nÅsa writes.' });
  const bad = new File([new Uint8Array([0xff, 0xfe, 0x00, 0x41])], 'bad.md');
  expect(await textOf(bad)).toEqual({ problem: 'bad.md is not UTF-8 text' });
});

test('a person’s own skills have their own limits', () => {
  expect(OWN).toEqual({ name: 80, when: 300, text: 6000 });
});
