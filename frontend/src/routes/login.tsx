import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button } from '../components/ui/Button';
import { Input, Label } from '../components/ui/Input';
import { api, ApiError } from '../lib/api';

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      navigate('/today');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("Email or password didn't match.");
      else setError('Something went wrong. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to see today's plan.">
      <FleetSignIn />
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-ink-2 text-center">
        Invited? <Link to="/register" className="text-accent hover:text-accent-hover font-medium">Create your account</Link>
      </p>
    </AuthLayout>
  );
}

// Optional owner single sign-on (fleet-auth). Renders nothing unless the server has it enabled.
function FleetSignIn() {
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<{ enabled: boolean; ssoUrl?: string }>('/auth/fleet?return=%2Ftoday')
      .then((r) => setHref(r.enabled && r.ssoUrl ? r.ssoUrl : null))
      .catch(() => setHref(null));
  }, []);
  if (!href) return null;
  return (
    <div className="mb-5">
      <a
        href={href}
        className="inline-flex items-center justify-center gap-2 rounded-[10px] font-medium transition-colors no-tap bg-accent text-white hover:bg-accent-hover h-12 px-5 text-base w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
      >
        <FaceIdIcon />
        Sign in with Face ID
      </a>
      <div className="mt-5 flex items-center gap-3 text-[12px] uppercase tracking-widest text-ink-3">
        <span className="h-px flex-1 bg-rule" />
        or with email
        <span className="h-px flex-1 bg-rule" />
      </div>
    </div>
  );
}

function FaceIdIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5a3.5 3.5 0 0 0 5 0" />
    </svg>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-full flex flex-col">
      <div className="flex-1 flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-10 text-center fadein">
            <div className="font-display text-[34px] leading-none font-semibold tracking-tight text-ink">Petsitter</div>
            <div className="mt-1 text-[12px] uppercase tracking-widest text-ink-3">house notes</div>
          </div>
          <div className="bg-bg border border-rule rounded-[14px] p-6">
            <h1 className="font-display text-[22px] font-semibold text-ink">{title}</h1>
            <p className="mt-1 text-sm text-ink-2 mb-5">{subtitle}</p>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
