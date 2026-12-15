import { CyanError } from "./client.js";
import type { CyanTransport } from "./client.js";
import type {
  AuthSession,
  Message,
  RequestOptions,
  SessionInfo,
  SigninResult,
  SignupData,
  User,
} from "./types.js";

async function signin(
  client: CyanTransport,
  email: string,
  password: string,
  options?: RequestOptions,
): Promise<SigninResult> {
  // This revision prevents a late login from restoring a session after signout.
  client.setSession(null);
  const revision = client.sessionVersion;
  const result = await client.request<SigninResult>("/api/auth/login", {
    ...options,
    method: "POST",
    body: { email, password },
    authenticated: false,
  });
  if (!client.setSession(result, revision)) {
    throw new CyanError(
      "Authentication changed while signing in.",
      401,
      null,
      "POST",
      client.url("/api/auth/login"),
    );
  }
  return result;
}

async function signout(
  client: CyanTransport,
  options?: RequestOptions,
): Promise<void> {
  const session = client.getSession();
  client.setSession(null);
  if (!session) return;
  // Local credentials are removed even if the server is unreachable. The server
  // accepts an expired, signed access token for this revocation endpoint.
  const headers = new Headers(options?.headers);
  headers.set("Authorization", `Bearer ${session.access_token}`);
  await client.request("/api/auth/logout", {
    ...options,
    headers,
    method: "POST",
    authenticated: false,
  });
}

async function signoutAll(
  client: CyanTransport,
  options?: RequestOptions,
): Promise<void> {
  let session = client.getSession();
  if (!session) return;
  if (Date.parse(session.expires_at) <= Date.now() + 5000)
    session = await client.refreshSession();
  client.setSession(null);
  const headers = new Headers(options?.headers);
  headers.set("Authorization", `Bearer ${session.access_token}`);
  await client.request("/api/auth/logout-all", {
    ...options,
    headers,
    method: "POST",
    authenticated: false,
  });
}

async function user(
  client: CyanTransport,
  options?: RequestOptions,
): Promise<User | null> {
  if (!client.getSession()) return null;
  try {
    return await client.request<User>("/api/auth/me", options);
  } catch (error) {
    if (error instanceof CyanError && error.status === 401) return null;
    throw error;
  }
}

export const auth = {
  async prepareOAuth(
    client: CyanTransport,
    provider: "google" | "github",
    redirectTo: string,
  ): Promise<{ url: string; verifier: string }> {
    const encode = (bytes: Uint8Array) =>
      btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const verifier = encode(bytes);
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const query = new URLSearchParams({
      redirect_to: redirectTo,
      code_challenge: encode(new Uint8Array(hash)),
    });
    return {
      url: client.url(`/api/auth/oauth/${provider}/start?${query}`),
      verifier,
    };
  },
  async exchangeOAuth(
    client: CyanTransport,
    token: string,
    verifier: string,
    options?: RequestOptions,
  ): Promise<SigninResult & { redirect_to: string }> {
    client.setSession(null);
    const revision = client.sessionVersion;
    const result = await client.request<SigninResult & { redirect_to: string }>(
      "/api/auth/oauth/exchange",
      {
        ...options,
        method: "POST",
        body: { token, code_verifier: verifier },
        authenticated: false,
      },
    );
    if (!client.setSession(result, revision))
      throw new CyanError(
        "Authentication changed while signing in.",
        401,
        null,
        "POST",
        client.url("/api/auth/oauth/exchange"),
      );
    return result;
  },

  requestMagicLink(
    client: CyanTransport,
    email: string,
    redirectTo: string,
    options?: RequestOptions,
  ): Promise<Message> {
    return client.request("/api/auth/magic/request", {
      ...options,
      method: "POST",
      body: { email, redirect_to: redirectTo },
      authenticated: false,
    });
  },
  async confirmMagicLink(
    client: CyanTransport,
    token: string,
    options?: RequestOptions,
  ): Promise<SigninResult & { redirect_to: string }> {
    client.setSession(null);
    const revision = client.sessionVersion;
    const result = await client.request<SigninResult & { redirect_to: string }>(
      "/api/auth/magic/confirm",
      { ...options, method: "POST", body: { token }, authenticated: false },
    );
    if (!client.setSession(result, revision))
      throw new CyanError(
        "Authentication changed while signing in.",
        401,
        null,
        "POST",
        client.url("/api/auth/magic/confirm"),
      );
    return result;
  },
  memberships(
    client: CyanTransport,
    options?: RequestOptions,
  ): Promise<import("./types.js").RoleMembership[]> {
    return client.request("/api/auth/memberships", options);
  },
  /** Registration returns a user. Sign in separately (verification may be required). */
  signup(
    client: CyanTransport,
    data: SignupData,
    options?: RequestOptions,
  ): Promise<User> {
    return client.request("/api/auth/register", {
      ...options,
      method: "POST",
      body: data,
      authenticated: false,
    });
  },
  signin,
  signout,
  signoutAll,
  user,
  refresh(client: CyanTransport): Promise<AuthSession> {
    return client.refreshSession();
  },
  getSession(client: CyanTransport): AuthSession | null {
    return client.getSession();
  },
  setSession(client: CyanTransport, session: AuthSession | null): void {
    client.setSession(session);
  },
  onChange(
    client: CyanTransport,
    listener: (session: AuthSession | null) => void,
  ): () => void {
    return client.onAuthChange(listener);
  },
  sessions(
    client: CyanTransport,
    options?: RequestOptions,
  ): Promise<SessionInfo[]> {
    return client.request("/api/auth/sessions", options);
  },
  revokeSession(
    client: CyanTransport,
    id: string,
    options?: RequestOptions,
  ): Promise<Message> {
    if (!id || /[\/\\]/.test(id) || id === "." || id === "..")
      throw new TypeError("Invalid session ID.");
    return client.request(`/api/auth/sessions/${encodeURIComponent(id)}`, {
      ...options,
      method: "DELETE",
    });
  },
  changePassword(
    client: CyanTransport,
    currentPassword: string,
    newPassword: string,
    options?: RequestOptions,
  ): Promise<Message> {
    return client.request("/api/auth/password", {
      ...options,
      method: "POST",
      body: { current_password: currentPassword, new_password: newPassword },
    });
  },
  requestPasswordReset(
    client: CyanTransport,
    email: string,
    options?: RequestOptions & { redirectTo?: string },
  ): Promise<Message> {
    return client.request("/api/auth/password/reset/request", {
      ...options,
      method: "POST",
      body: {
        email,
        ...(options?.redirectTo ? { redirect_to: options.redirectTo } : {}),
      },
      authenticated: false,
    });
  },
  resetPassword(
    client: CyanTransport,
    token: string,
    newPassword: string,
    options?: RequestOptions,
  ): Promise<Message> {
    return client.request("/api/auth/password/reset/confirm", {
      ...options,
      method: "POST",
      body: { token, new_password: newPassword },
      authenticated: false,
    });
  },
  requestEmailVerification(
    client: CyanTransport,
    email: string,
    options?: RequestOptions & { redirectTo?: string },
  ): Promise<Message> {
    return client.request("/api/auth/email/verification/request", {
      ...options,
      method: "POST",
      body: {
        email,
        ...(options?.redirectTo ? { redirect_to: options.redirectTo } : {}),
      },
      authenticated: false,
    });
  },
  verifyEmail(
    client: CyanTransport,
    token: string,
    options?: RequestOptions,
  ): Promise<Message> {
    return client.request("/api/auth/email/verification/confirm", {
      ...options,
      method: "POST",
      body: { token },
      authenticated: false,
    });
  },
};

export type {
  AuthSession,
  SessionInfo,
  SigninResult,
  SignupData,
  User,
} from "./types.js";
