// Optional single sign-on with fleet-auth (github.com/ben4mn/fleet-auth): the owner signs in once
// with a passkey at a central auth service and is signed in here as the `owner` user.
//
// OFF unless FLEET_AUTH_ENABLED=1 or FLEET_AUTH_PUBKEY is set. With it off, nothing here changes
// how the app behaves. Sitters never use it; their email/password login is untouched.
//
//   FLEET_AUTH_ENABLED=1     turn it on with the public key baked into fleet-auth-client.ts
//   FLEET_AUTH_PUBKEY=...    turn it on and verify with this key instead
//   FLEET_AUTH_USER=email    which owner row to sign in as (needed only if there are several owners)
import { Router, type Request, type Response } from 'express';
import { query } from '../db/pool.js';
import { signToken, setAuthCookie, type AuthedUser } from '../middleware/auth.js';
import { consumeTicket, readFleetCookie, ssoUrl, verifyFleetToken } from './fleet-auth-client.js';

export function fleetAuthEnabled(): boolean {
  const flag = (process.env.FLEET_AUTH_ENABLED || '').trim().toLowerCase();
  if (flag && !['0', 'false', 'no', 'off'].includes(flag)) return true;
  return !!process.env.FLEET_AUTH_PUBKEY;
}

export type OwnerLookup = () => Promise<AuthedUser | null>;

/** The one owner row fleet-auth signs in as, or null when it's ambiguous or missing. */
export const findOwner: OwnerLookup = async () => {
  const email = (process.env.FLEET_AUTH_USER || '').trim().toLowerCase();
  const r = email
    ? await query<AuthedUser>(`SELECT id, email, role FROM users WHERE role = 'owner' AND email = $1`, [email])
    : await query<AuthedUser>(`SELECT id, email, role FROM users WHERE role = 'owner' LIMIT 2`);
  return r.rowCount === 1 ? { id: r.rows[0].id, email: r.rows[0].email, role: 'owner' } : null;
};

let lookupOwner: OwnerLookup = findOwner;
/** Tests only. */
export function setOwnerLookup(fn: OwnerLookup) {
  lookupOwner = fn;
}

/** Start the normal owner session (same JWT cookie as a password login). Returns the user or null. */
async function startOwnerSession(res: Response): Promise<AuthedUser | null> {
  const owner = await lookupOwner();
  if (!owner) return null;
  setAuthCookie(res, signToken(owner));
  return owner;
}

/**
 * Used by requireAuth when there is no valid app session: a valid shared `fa` cookie
 * (*.4mn.org hosts) signs the owner in silently.
 */
export async function ownerFromFleetCookie(req: Request, res: Response): Promise<AuthedUser | null> {
  if (!fleetAuthEnabled()) return null;
  const token = readFleetCookie(req.headers.cookie);
  if (!token || !verifyFleetToken(token, { aud: req.hostname })) return null;
  return startOwnerSession(res);
}

/** A same-origin path, or '/'. */
export function safeReturn(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : '/';
}

export const fleetAuthRouter = Router();

// GET /__fleet-auth/callback?ticket=&return=
fleetAuthRouter.get('/__fleet-auth/callback', async (req, res, next) => {
  try {
    if (!fleetAuthEnabled()) return res.status(404).json({ error: 'not_found' });
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    if (!consumeTicket(ticket, req.hostname)) return res.status(401).send('Sign-in link expired or invalid. Go back and try again.');
    if (!(await startOwnerSession(res))) return res.status(403).send('No owner account to sign in as.');
    res.set('Cache-Control', 'no-store');
    res.redirect(302, safeReturn(req.query.return));
  } catch (e) {
    next(e);
  }
});

// GET /api/auth/fleet?return=/path -> whether the login page shows "Sign in with Face ID", and where it links
fleetAuthRouter.get('/api/auth/fleet', (req, res) => {
  if (!fleetAuthEnabled()) return res.json({ enabled: false });
  res.json({ enabled: true, ssoUrl: ssoUrl(`https://${req.hostname}${safeReturn(req.query.return)}`) });
});
