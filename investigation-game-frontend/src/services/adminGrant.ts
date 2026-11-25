const STEP_UP_REQUIRED = 'auth:admin-verification-required';

let current: { credential: string; baseToken: string; expiresAt: number } | undefined;

export const adminVerificationRequired = STEP_UP_REQUIRED;
const grantChanged = 'auth:admin-grant-changed';

export function subscribeAdminGrant(listener: () => void) {
  window.addEventListener(grantChanged, listener);
  return () => window.removeEventListener(grantChanged, listener);
}

export function rememberAdminGrant(credential: string, baseToken: string, expiry: string) {
  current = { credential, baseToken, expiresAt: Date.parse(expiry) };
  window.dispatchEvent(new Event(grantChanged));
}

export function getAdminGrant(token: string | null) {
  return current?.baseToken === token && current.expiresAt > Date.now() ? current : undefined;
}

export function clearAdminGrant(credential?: string) {
  if (credential !== undefined && current?.credential !== credential) return;
  current = undefined;
  window.dispatchEvent(new Event(grantChanged));
  window.dispatchEvent(new Event(STEP_UP_REQUIRED));
}
