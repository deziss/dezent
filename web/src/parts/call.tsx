/* A live call. It fills the screen with the one who is called, or is a small card that stays while the person looks at something else. */
import { MessageSquareTextIcon, MicIcon, MicOffIcon, Minimize2Icon, PhoneOffIcon, SwitchCameraIcon, VideoIcon, VideoOffIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { why } from '@/lib/api';
import { fill, hangUp, look, mute, useCall, type CallState } from '@/lib/call';
import { showLive } from '@/lib/camera';
import { useChat } from '@/lib/chat';
import { cn, lasted } from '@/lib/format';
import { Icon, useNow, useOver } from '@/ui';
import { Figure, type Mood } from '@/ui/figure';
import { doing } from './activity';
import { Chat } from './chat';

const NOW: Record<CallState, string> = { calls: 'Calling', listening: 'Listening', hearing: 'Listening', thinking: 'Looking it up', speaking: 'Speaking' };
const MOOD: Record<CallState, Mood> = { calls: 'asleep', listening: 'idle', hearing: 'idle', thinking: 'thinking', speaking: 'working' };

/** What the call does now, in words and in how loud it is. */
function useNowOf() {
  const { state, since, muted, level, thread } = useCall();
  const now = useNow(!!state);
  const run = useChat(s => (s.live && s.thread === thread ? s.runs[s.live.question] : undefined));
  const quiet = muted && state !== 'speaking' && state !== 'thinking';
  const say = !state ? '' : quiet ? 'You are muted' : state === 'thinking' && run ? doing(run) : NOW[state];
  return { say, time: lasted(Math.max(0, now - since)), loud: state === 'thinking' ? 0 : level, mood: MOOD[state ?? 'calls'] };
}

/** The call as it is now: nothing, the small card, or the whole screen. */
export function Call() {
  const on = useCall(s => !!s.state);
  const whole = useCall(s => s.whole);
  return on && <><Watches />{whole ? <Whole /> : <Card />}</>;
}

/** Sends what the camera sees while it is on, whether the call is large or small. */
function Watches() {
  const camera = useCall(s => s.camera);
  const thread = useCall(s => s.thread);
  useEffect(() => {
    if (!camera || !thread) return;
    const video = document.createElement('video');
    video.muted = video.playsInline = true;
    video.srcObject = camera;
    void video.play().catch(() => {});
    const stop = showLive(video, thread, e => (toast.error(`The camera can’t be shown to the agent: ${why(e)}`), void look(null)));
    return () => (stop(), void (video.srcObject = null));
  }, [camera, thread]);
  return null;
}
/** What the camera sees, as the person sees it. */
function View({ of: camera, mirrored, className }: { of: MediaStream; mirrored: boolean; className?: string }) {
  const box = useRef<HTMLVideoElement>(null);
  useEffect(() => void (box.current && (box.current.srcObject = camera)), [camera]);
  return <video ref={box} autoPlay muted playsInline aria-label="What your camera shows" className={cn('bg-black object-cover', mirrored && '-scale-x-100', className)} />;
}

function Card() {
  const { who, muted, camera, side } = useCall();
  const { say, time, loud, mood } = useNowOf();
  // on a wide screen it stands at the foot of the menu, where it covers nothing that is read
  return (
    <section aria-label={`Call with ${who.name}`} className="rise fixed inset-x-3 top-3 z-40 flex items-center gap-1 rounded-full border bg-card py-1.5 pr-2 pl-1.5 shadow-high sm:left-auto sm:w-80 lg:top-auto lg:right-auto lg:bottom-14 lg:left-2 lg:w-64">
      <button aria-label="Open the full view" title="Open the full view" onClick={() => fill(true)} className="flex min-w-0 flex-1 items-center gap-2 rounded-full pr-2 text-left hover:bg-soft">
        {camera ? <View of={camera} mirrored={side === 'user'} className="size-10 shrink-0 rounded-full" /> : <span aria-hidden className="grid size-10 shrink-0 place-items-center transition-[scale] duration-100" style={{ scale: `${1 + loud * 0.2}` }}><Figure of={who.of} mood={mood} size={36} /></span>}
        <span className="min-w-0">
          <span className="block truncate leading-tight font-semibold">{who.name}</span>
          <span className="nums flex gap-1.5 text-[12.5px] leading-tight text-quiet"><span className="shrink-0">{time}</span> <span role="status" className="truncate">{say}</span></span>
        </span>
      </button>
      <Icon name={muted ? 'Switch the microphone on' : 'Switch the microphone off'} aria-pressed={muted} className="rounded-full aria-pressed:bg-ink aria-pressed:text-ground" onClick={mute}>{muted ? <MicOffIcon /> : <MicIcon />}</Icon>
      <Icon name="Hang up" className="rounded-full bg-bad text-ground hover:bg-bad hover:text-ground hover:opacity-90" onClick={hangUp}><PhoneOffIcon /></Icon>
    </section>
  );
}

/** Nothing but the one who is called, and what is said. Escape makes it the small card; the call goes on. */
function Whole() {
  const { who, state, heard, said, muted, thread, camera, side } = useCall();
  const { say, time, loud, mood } = useNowOf();
  const waits = useChat(s => s.thread === thread && s.waiting.length > 0);
  const [chat, setChat] = useState(false);
  const box = useOver();
  useEffect(() => { if (waits) setChat(true); }, [waits]); // what waits for a yes is decided on the screen
  const theirsNow = said && state !== 'hearing'; // one line at a time: who speaks now, or spoke last
  return (
    <dialog ref={box} tabIndex={-1} onClose={() => fill(false)} aria-label={`Call with ${who.name}`} onCancel={e => (e.preventDefault(), fill(false))} className="ks rise m-0 h-dvh outline-none max-h-none w-screen max-w-none overflow-hidden bg-ground open:flex">
      <div className={cn('relative flex min-w-0 flex-1 flex-col', chat && 'max-lg:hidden')}>
        <Icon name="Make it small, the call goes on" className="absolute top-3 right-3 z-10" onClick={() => fill(false)}><Minimize2Icon /></Icon>
        <div className={cn('flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 text-center', camera ? 'pt-14' : 'pt-[max(4rem,11svh)]')}>
          {camera && <View of={camera} mirrored={side === 'user'} className="h-[46svh] max-w-full shrink-0 rounded-xl" />}
          <span aria-hidden hidden={!!camera} className={cn('relative grid size-[clamp(11rem,38svh,20rem)] shrink-0 place-items-center', camera && 'hidden')}>
            <span className="relative size-[80%] transition-[scale] duration-150 [&>svg]:size-full" style={{ scale: `${1 + loud * 0.06}` }}><Figure of={who.of} mood={mood} size={256} /></span>
          </span>
          <h1 className="wide mt-4 text-2xl font-semibold">{who.name}</h1>
          <p className="nums mt-1 flex max-w-full gap-2 text-quiet"><span className="shrink-0">{time}</span><span role="status" className={cn('truncate', state === 'thinking' && 'busy')}>{say}</span></p>
          {(said || heard) && (
            <p key={theirsNow ? said : 'you'} className={cn('rise mt-8 line-clamp-5 max-w-xl text-xl leading-snug text-balance wrap-anywhere sm:text-2xl', !theirsNow && 'text-quiet')}>
              <span className="sr-only">{theirsNow ? who.name : 'You'}: </span>{theirsNow ? said : heard}
            </p>
          )}
        </div>
        <footer className="flex shrink-0 justify-center gap-3 px-3 sm:gap-5 pt-4 pb-[max(2.25rem,env(safe-area-inset-bottom))]">
          <Round name={chat ? 'Hide the conversation' : 'Show the conversation'} on={chat} go={() => setChat(!chat)}><MessageSquareTextIcon /></Round>
          <Round name={muted ? 'Switch the microphone on' : 'Switch the microphone off'} on={muted} go={mute}>{muted ? <MicOffIcon /> : <MicIcon />}</Round>
          <Round name={camera ? 'Switch the camera off' : 'Show it what you see'} on={!!camera} go={() => void look(camera ? null : side)}>{camera ? <VideoIcon /> : <VideoOffIcon />}</Round>
          {camera && <Round name="Use the other camera" go={() => void look(side === 'user' ? 'environment' : 'user')}><SwitchCameraIcon /></Round>}
          <Round name="Hang up" bad go={hangUp}><PhoneOffIcon /></Round>
        </footer>
      </div>
      {chat && (
        <aside aria-label="The conversation" className="relative flex min-h-0 w-full shrink-0 flex-col border-l bg-ground lg:w-[clamp(24rem,34vw,34rem)]">
          <Icon name="Close the conversation" className="absolute top-3 right-3 z-10" onClick={() => setChat(false)}><XIcon /></Icon>
          <Chat />
        </aside>
      )}
    </dialog>
  );
}
const Round = ({ name, on, bad, go, children }: { name: string; on?: boolean; bad?: boolean; go: () => void; children: ReactNode }) => (
  <button type="button" aria-label={name} title={name} aria-pressed={bad ? undefined : on} onClick={go}
    className={cn('grid size-15 place-items-center rounded-full transition-[background-color,scale,opacity] active:scale-95 [&_svg]:size-6', bad ? 'bg-bad text-ground hover:opacity-90' : on ? 'bg-ink text-ground' : 'bg-soft text-ink hover:bg-line')}>
    {children}
  </button>
);
