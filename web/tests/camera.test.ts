import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { configure } from '../src/lib/config';
import { nameOf, showLive, whyNot, within } from '../src/lib/camera';

const sent: [string, string][] = [];
let fails = false;
beforeEach(() => {
  configure({ server: '/api', name: 'Dezent' });
  vi.useFakeTimers();
  sent.length = 0;
  fails = false;
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: () => {} }), toBlob: (done: (b: Blob) => void) => done(new Blob(['x'])) }) });
  vi.stubGlobal('fetch', async (path: string, { method }: { method: string }) => {
    sent.push([method, path]);
    return fails && method === 'PUT' ? new Response('{}', { status: 500 }) : new Response(null, { status: 204 });
  });
});
afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));
const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;

test('a picture is made smaller, never larger, and keeps its shape', () => {
  expect(within(4000, 3000, 2048)).toEqual([2048, 1536]);
  expect(within(720, 1280, 768)).toEqual([432, 768]);
  expect(within(320, 240, 768)).toEqual([320, 240]);
});

test('a photo and a video are named by what they are and when', () => {
  const at = new Date(2027, 0, 2, 4, 5, 9);
  expect(nameOf('photo', 'image/jpeg', at)).toBe('photo 2027-01-02 04.05.09.jpg');
  expect(nameOf('video', 'video/mp4', at)).toBe('video 2027-01-02 04.05.09.mp4');
  expect(nameOf('video', 'video/webm', at)).toBe('video 2027-01-02 04.05.09.webm');
});

test('why there is no camera is said for a person', () => {
  vi.stubGlobal('isSecureContext', true);
  const named = (name: string) => Object.assign(new Error(), { name });
  expect(whyNot(named('NotAllowedError'))).toMatch(/not allowed/);
  expect(whyNot(named('NotFoundError'))).toMatch(/No camera/);
  vi.stubGlobal('isSecureContext', false);
  expect(whyNot(named('NotAllowedError'))).toMatch(/https/);
});

test('a call shows its chat a picture every second or two, and takes them away when the camera goes off', async () => {
  const stop = showLive(video, 'a b', () => {});
  await vi.advanceTimersByTimeAsync(3100);
  expect(sent).toEqual(Array(3).fill(['PUT', '/api/threads/a%20b/camera']));
  stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent.slice(3)).toEqual([['DELETE', '/api/threads/a%20b/camera']]);
});

test('it says once that the pictures do not arrive', async () => {
  fails = true;
  const failed = vi.fn();
  const stop = showLive(video, 't', failed);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(failed).toHaveBeenCalledTimes(1);
  stop();
});
