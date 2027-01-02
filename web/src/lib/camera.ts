/* The camera: which way it looks, one picture of it, a recording, and the pictures of a live call. */
import { send } from './api';

export type Side = 'user' | 'environment';
export const NOT_ALLOWED = 'The camera is not allowed here. Your browser’s settings for this page can change that.';
/** A recording stops by itself after this long. */
export const LONGEST = 3 * 60_000;
const LIVE_SIDE = 768;
const EVERY = 1500;

/** Why no camera came, for a person. */
export function whyNot(e: unknown): string {
  const name = e instanceof Error ? e.name : '';
  if (!globalThis.isSecureContext) return 'A camera needs https, or this page opened on the machine itself.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found.';
  if (name === 'NotReadableError') return 'The camera is in use by another program.';
  return NOT_ALLOWED;
}

export async function openCamera(side: Side, sound = false): Promise<MediaStream> {
  if (!navigator.mediaDevices) throw new DOMException('', 'NotAllowedError');
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: side }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: sound && { echoCancellation: true, noiseSuppression: true },
  });
}
export const close = (stream: MediaStream | null | undefined) => stream?.getTracks().forEach(t => t.stop());

/** The size of a picture whose longer side is at most `most`. */
export function within(width: number, height: number, most: number): [number, number] {
  const scale = Math.min(1, most / Math.max(width, height, 1));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** What the camera shows now, as a JPEG. Null while it shows nothing yet. */
export async function still(video: HTMLVideoElement, most = 2048, quality = 0.9): Promise<Blob | null> {
  if (!video.videoWidth) return null;
  const sheet = document.createElement('canvas');
  [sheet.width, sheet.height] = within(video.videoWidth, video.videoHeight, most);
  sheet.getContext('2d')!.drawImage(video, 0, 0, sheet.width, sheet.height);
  return new Promise(done => sheet.toBlob(done, 'image/jpeg', quality));
}

/** A name that says what it is and when: photo 2027-01-02 14.05.09.jpg */
export function nameOf(kind: 'photo' | 'video', type: string, at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const end = type.startsWith('image/') ? 'jpg' : type.includes('mp4') ? 'mp4' : 'webm';
  return `${kind} ${day} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}.${end}`;
}

/** Shows a chat what the camera sees, until the function that comes back is called. One picture at a time: a slow line
 *  gets fewer of them, not a queue. */
export function showLive(video: HTMLVideoElement, thread: string, failed: (e: unknown) => void): () => void {
  let on = true;
  let timer: ReturnType<typeof setTimeout>;
  let misses = 0;
  const path = `/threads/${encodeURIComponent(thread)}/camera`;
  const next = async () => {
    try {
      const body = await still(video, LIVE_SIDE, 0.75);
      if (on && body) await send(path, { method: 'PUT', body });
      misses = 0;
    } catch (e) {
      if (on && ++misses === 3) failed(e);
    }
    if (on) timer = setTimeout(() => void next(), EVERY);
    else void send(path, { method: 'DELETE' }).catch(() => {}); // one was still on its way when it was switched off
  };
  void next();
  return () => {
    on = false;
    clearTimeout(timer);
    void send(path, { method: 'DELETE' }).catch(() => {});
  };
}
