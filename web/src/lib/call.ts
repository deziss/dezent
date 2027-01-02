/* A live call: the microphone goes to the server as it is heard, and its voice comes back. What is said is an ordinary
   question in the open chat, so the chat shows the work and the whole answer as always. */
import { toast } from 'sonner';
import { create } from 'zustand';
import { call, why } from './api';
import { main } from './chat';
import { close, openCamera, whyNot, type Side } from './camera';
import { config } from './config';
import type { Ended } from './lasting';
import type { Face } from './face';

export type CallState = 'calls' | 'listening' | 'hearing' | 'thinking' | 'speaking';
interface Call {
  state: CallState | null;
  /** Who is called, and the chat in which its words stand. */
  who: Face;
  thread: string | null;
  /** What the person said last, and what is said to them. */
  heard: string;
  said: string;
  since: number;
  muted: boolean;
  /** How loud it is now, 0 to 1: the microphone, or the voice that answers. */
  level: number;
  /** The call fills the screen; else it is a bar over the chat. */
  whole: boolean;
  /** What the camera sees, while it is on in this call, and which way it looks. */
  camera: MediaStream | null;
  side: Side;
  /** Why the last call ended or did not begin, for a person. */
  ended: string | null;
}
const OFF: Call = { state: null, who: { of: '', name: '' }, thread: null, heard: '', said: '', since: 0, muted: false, level: 0, whole: true, camera: null, side: 'user', ended: null };
export const useCall = create<Call>(() => OFF);
const { getState: get, setState: set } = useCall;

const CALLS = 'dezent.calls';
/** The calls that ended, by their chat. This browser alone knows them. */
export const useCalls = create<Record<string, Ended[]>>(() => JSON.parse(localStorage.getItem(CALLS) ?? '{}') as Record<string, Ended[]>);
useCalls.subscribe(all => localStorage.setItem(CALLS, JSON.stringify(all)));

const WHY: Record<string, string> = {
  quiet: 'The call ended because nobody spoke.',
  time: 'The call reached its longest time.',
  another: 'You began another call.',
  signed_out: 'Sign in again to call.',
  stopping: 'The server restarts. Call again in a moment.',
  failed: 'The call broke off.',
};
let end: ((why?: string) => void) | null = null;
export const hangUp = () => end?.();
const KEPT = 'dezent.voice';
/** The voice that the person chose, else the project's. */
export const voice = () => localStorage.getItem(KEPT);
export const chooseVoice = (name: string) => localStorage.setItem(KEPT, name);
export const fill = (whole: boolean) => set({ whole });
/** Switches the camera on, off, or to the other side. The agent sees it only while it is on. */
export async function look(side: Side | null) {
  close(get().camera);
  set({ camera: null });
  if (!side || !get().state) return;
  const { since } = get();
  try {
    const camera = await openCamera(side);
    if (!get().state || get().since !== since || get().camera) return close(camera); // the call ended meanwhile
    camera.getVideoTracks()[0].onended = () => get().camera === camera && set({ camera: null });
    set({ camera, side });
  } catch (e) {
    toast.error(whyNot(e));
  }
}
export const mute = () => set(s => ({ muted: !s.muted, level: 0 }));

/** `who`: as it is shown. In the open chat, else in a new one. */
export async function startCall(who: Face, agent?: string, seen = false) {
  if (get().state) return;
  const { useIt, keepUp } = main;
  set({ ...OFF, state: 'calls', since: Date.now(), who, thread: useIt.getState().thread });
  let mic: MediaStream | undefined;
  let sound: AudioContext | undefined;
  let line: WebSocket | undefined;
  let over = false;
  end = because => {
    if (over) return;
    over = true;
    end = null;
    if (line?.readyState === WebSocket.OPEN) line.send('{"type":"end"}');
    line?.close();
    mic?.getTracks().forEach(t => t.stop());
    void sound?.close();
    const { state, since, thread, camera } = get();
    close(camera);
    if (thread && state !== 'calls') useCalls.setState(s => ({ [thread]: [...(s[thread] ?? []), { at: new Date().toISOString(), seconds: Math.round((Date.now() - since) / 1000) }].slice(-50) }));
    set({ ...OFF, ended: because ?? null });
  };
  const here = end;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return here('The microphone is not allowed here. Your browser’s settings for this page can change that.');
  }
  try {
    const thread = useIt.getState().thread;
    const there = await call<{ ticket: string; path: string; thread_id: string; plays: { rate: number } }>('/calls', {
      json: { voice: voice() ?? undefined, ...(thread ? { thread_id: thread } : { agent }) },
    });
    if (over) return mic.getTracks().forEach(t => t.stop());
    set({ thread: there.thread_id });
    sound = new AudioContext();
    await sound.audioWorklet.addModule('/ear.js');
    if (over) return;
    const ear = new AudioWorkletNode(sound, 'ear', { numberOfOutputs: 0 });
    sound.createMediaStreamSource(mic).connect(ear);
    const mouth = player(sound, there.plays.rate);
    line = new WebSocket(config().server.replace(/^http/, 'ws') + there.path);
    line.binaryType = 'arraybuffer';
    line.onopen = () => line!.send(JSON.stringify({ type: 'start', ticket: there.ticket }));
    line.onclose = () => here('The call broke off.');
    ear.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (line!.readyState !== WebSocket.OPEN || get().state === 'calls') return;
      const { muted } = get();
      line!.send(muted ? new ArrayBuffer(data.byteLength) : data);
      set({ level: get().state === 'speaking' ? mouth.loud() : muted ? 0 : loud(new Int16Array(data)) });
    };
    line.onmessage = ({ data }: MessageEvent<ArrayBuffer | string>) => {
      if (typeof data !== 'string') return mouth.play(data);
      const said = JSON.parse(data) as { type: string; state?: CallState; text?: string; final?: boolean; why?: string; reason?: string; fix?: string | null };
      switch (said.type) {
        case 'ready':
          set({ state: 'listening' });
          return seen ? void look('user') : undefined;
        case 'state':
          set({ state: said.state! });
          return said.state === 'thinking' ? void keepUp(there.thread_id) : undefined;
        case 'heard': return set({ heard: said.text!, said: '' });
        case 'saying': return set({ said: said.text! });
        case 'hush': return mouth.hush();
        case 'answer':
        case 'waits': return void keepUp(there.thread_id, 0);
        case 'error':
          toast.error([said.reason, said.fix].filter(Boolean).join(' '));
          return void keepUp(there.thread_id, 0);
        case 'ended': return here(WHY[said.why!]);
      }
    };
  } catch (e) {
    here(why(e));
  }
}

const loud = (moment: Int16Array) => Math.min(1, (Math.sqrt(moment.reduce((sum, v) => sum + v * v, 0) / moment.length) / 32768) * 6);

/** Plays pieces one after the other without a gap, and is silent at once when asked to be. */
function player(sound: AudioContext, rate: number) {
  let next = 0;
  let playing: AudioBufferSourceNode[] = [];
  const ear = sound.createAnalyser();
  ear.fftSize = 512;
  ear.connect(sound.destination);
  const now = new Uint8Array(ear.fftSize);
  return {
    /** How loud it is at this moment, 0 to 1. */
    loud() {
      ear.getByteTimeDomainData(now);
      return Math.min(1, Math.sqrt(now.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / now.length) * 5);
    },
    play(data: ArrayBuffer) {
      const samples = new Int16Array(data, 0, data.byteLength >> 1);
      if (!samples.length) return;
      const piece = sound.createBuffer(1, samples.length, rate);
      piece.getChannelData(0).set(Float32Array.from(samples, v => v / 32768));
      const node = sound.createBufferSource();
      node.buffer = piece;
      node.connect(ear);
      next = Math.max(next, sound.currentTime + 0.03);
      node.start(next);
      next += piece.duration;
      playing.push(node);
      node.onended = () => (playing = playing.filter(n => n !== node));
    },
    hush() {
      playing.forEach(n => n.stop());
      playing = [];
      next = 0;
    },
  };
}
