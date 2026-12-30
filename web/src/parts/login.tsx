/* The page to sign in. The server does it, and leads back to where one wanted to go. */
import { Navigate } from '@tanstack/react-router';
import { why } from '@/lib/api';
import { useLogin, useMe } from '@/lib/data';
import { Button } from '@/ui';
import { Mark } from '@/ui/mark';

const WHY: Record<string, string> = {
  not_invited: 'This account has no access here. Ask an admin to add your email address under Settings, People.',
  other_account: 'Your email address already signs in here with a different account. Use that account, or ask an admin.',
  failed: 'You were not signed in. Try again.',
  expired: 'Signing in took too long. Try again.',
};

export function Login() {
  const at = new URLSearchParams(location.search);
  const next = at.get('next');
  const to = next && /^\/(?![/\\])/.test(next) ? next : '/'; // only within this app
  const reason = at.get('why');
  const me = useMe();
  const login = useLogin();
  if (me.data && !me.error) return <Navigate to={to} replace />;
  return (
    <main className="ks grid min-h-dvh grid-rows-[1fr_auto_1.6fr] px-6">
      <div className="row-start-2 mx-auto grid w-full max-w-[21rem] gap-6">
        <Mark size={44} className="login -ml-1" />
        <div className="grid gap-1.5">
          <h1 className="wide text-[26px] leading-tight">Sign in to Dezent</h1>
          <p className="text-pretty text-quiet">Build, run and watch the agents that work with your apps.</p>
        </div>
        {reason && <p role="alert" className="border-l-2 border-warn pl-3 text-pretty">{WHY[reason] ?? WHY.failed}</p>}
        {login.error ? (
          <div role="alert" className="grid justify-items-start gap-3"><p>{why(login.error)}</p><Button onClick={() => void login.refetch()}>Try again</Button></div>
        ) : (
          <div className="grid gap-2">
            <Button look="solid" className="h-10" disabled={!login.data} onClick={() => location.assign(`/auth/login?next=${encodeURIComponent(to)}`)}>
              {login.data === 'dev' ? 'Sign in on this computer' : 'Sign in with your work account'}
            </Button>
            {login.data === 'dev' && <p className="text-[12.5px] text-pretty text-quiet">This server is set up for development: anyone who can open it is let in.</p>}
          </div>
        )}
      </div>
    </main>
  );
}
