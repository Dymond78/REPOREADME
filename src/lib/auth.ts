// Client auth (RR-02): bearer token from /api/auth/*, stored locally.
// Identity is established by the server from this token — the client never
// sends a userId.
const TOKEN_KEY = 'readme-app-token';
const EMAIL_KEY = 'readme-app-email';

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function getEmail(): string | null {
  try { return localStorage.getItem(EMAIL_KEY); } catch { return null; }
}
export function setSession(token: string, email: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EMAIL_KEY, email);
  } catch { /* storage unavailable */ }
}
export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
  } catch { /* storage unavailable */ }
}
export function isSignedIn(): boolean {
  return Boolean(getToken());
}

/** fetch with the Authorization header attached when signed in. */
export function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  const headers = new Headers(init.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
