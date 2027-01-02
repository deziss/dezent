/* The camera in a chat: take a photo or record a video, look at it, and send it along with the question. */
import { CameraIcon, CircleIcon, RotateCcwIcon, SquareIcon, SwitchCameraIcon, VideoIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { close as end, LONGEST, nameOf, openCamera, still, whyNot, type Side } from '@/lib/camera';
import { cn, lasted } from '@/lib/format';
import { Button, Icon, Large, Pills } from '@/ui';

type What = 'photo' | 'video';

export function Camera({ close, take }: { close: () => void; take: (file: File) => void }) {
  const [what, setWhat] = useState<What>('photo');
  const [side, setSide] = useState<Side>('environment');
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState('');
  const [since, setSince] = useState<number>(); // how long it records; undefined: it does not
  const [made, setMade] = useState<{ file: File; url: string }>();
  const view = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const shows = !made;

  useEffect(() => {
    if (!shows) return;
    let over = false;
    setReady(false);
    setProblem('');
    void openCamera(side, what === 'video').then(got => {
      if (over) return end(got);
      stream.current = got;
      if (view.current) view.current.srcObject = got;
    }, e => void (over || setProblem(whyNot(e))));
    return () => {
      over = true;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      end(stream.current);
      stream.current = null;
    };
  }, [side, what, shows]);
  useEffect(() => () => void (made && URL.revokeObjectURL(made.url)), [made]);

  const keep = (blob: Blob, kind: What) => {
    const file = new File([blob], nameOf(kind, blob.type), { type: blob.type });
    setMade({ file, url: URL.createObjectURL(file) });
  };
  const shoot = async () => {
    const blob = view.current && (await still(view.current));
    if (blob) keep(blob, 'photo');
    else toast.error('The camera shows nothing yet.');
  };
  const record = () => {
    const from = stream.current;
    if (!from) return;
    const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    const to = new MediaRecorder(from, { mimeType: type, videoBitsPerSecond: 2_500_000 });
    const pieces: Blob[] = [];
    const began = Date.now();
    const clock = setInterval(() => {
      setSince(Date.now() - began);
      if (Date.now() - began > LONGEST && to.state === 'recording') to.stop();
    }, 250);
    to.ondataavailable = e => e.data.size && pieces.push(e.data);
    to.onstop = () => {
      clearInterval(clock);
      recorder.current = null;
      setSince(undefined);
      if (stream.current === from && pieces.length) keep(new Blob(pieces, { type: to.mimeType.split(';')[0] || 'video/webm' }), 'video');
    };
    to.start(1000);
    recorder.current = to;
    setSince(0);
  };
  const records = since !== undefined;
  return (
    <Large name={made ? 'Send this along?' : what === 'photo' ? 'Take a photo' : 'Record a video'} close={close}>
      <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-black">
        {made
          ? made.file.type.startsWith('image/')
            ? <img src={made.url} alt="The photo you took" className="max-h-full max-w-full object-contain" />
            : <video src={made.url} controls playsInline className="max-h-full max-w-full" />
          : problem
            ? <p role="alert" className="max-w-sm px-6 text-center text-white">{problem}</p>
            : <video ref={view} autoPlay muted playsInline onPlaying={() => setReady(true)} aria-label="What the camera sees" className={cn('h-full w-full object-contain', side === 'user' && '-scale-x-100')} />}
        {records && <span role="status" className="nums absolute top-3 left-3 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-white"><CircleIcon className="size-3 fill-current text-bad" /> {lasted(since)}</span>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-center gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {made ? (
          <>
            <Button onClick={() => setMade(undefined)}><RotateCcwIcon /> Again</Button>
            <Button look="solid" onClick={() => (take(made.file), close())}>Add to the question</Button>
          </>
        ) : (
          <>
            {!records && <Pills name="What to take" of={[['photo', 'Photo'], ['video', 'Video']]} value={what} go={id => setWhat(id as What)} />}
            {what === 'photo'
              ? <Button look="solid" disabled={!ready || !!problem} onClick={() => void shoot()}><CameraIcon /> Take it</Button>
              : records
                ? <Button look="solid" onClick={() => recorder.current?.stop()}><SquareIcon className="size-3! fill-current" /> Stop</Button>
                : <Button look="solid" disabled={!ready || !!problem} onClick={record}><VideoIcon /> Record</Button>}
            {!records && <Icon name="Use the other camera" onClick={() => setSide(side === 'user' ? 'environment' : 'user')}><SwitchCameraIcon /></Icon>}
          </>
        )}
        <p className="w-full text-center text-[12.5px] text-quiet">{made ? 'It is kept in your library, and the agent sees it.' : what === 'video' ? 'With sound, 3 minutes at most.' : 'Nothing is sent until you add it.'}</p>
      </footer>
    </Large>
  );
}
