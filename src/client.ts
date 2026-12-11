import type {
  AuthSession, BulkResult, ClientOptions, ListOptions, MutationResult, Page,
  RecordId, RequestOptions,
} from './types.js';

export class CyanError extends Error {
  override readonly name = 'CyanError';
  constructor(
    message: string,
    public readonly status: number,
    public readonly data: unknown,
    public readonly method: string,
    public readonly url: string,
    public readonly retryAfter: string | null = null,
  ) { super(message); }
}

export interface TransportOptions extends RequestOptions {
  method?: string;
  body?: unknown;
  authenticated?: boolean;
  responseType?: 'json' | 'blob' | 'text';
}

/** Shared interface accepted by auth and storage, regardless of collection types. */
export interface CyanTransport {
  url(path: string): string;
  request<T>(path: string, options?: TransportOptions): Promise<T>;
  getSession(): AuthSession | null;
  readonly sessionVersion: number;
  setSession(session: AuthSession | null, expectedVersion?: number): boolean;
  refreshSession(): Promise<AuthSession>;
  onAuthChange(listener: (session: AuthSession | null) => void): () => void;
}

export function identifier(value: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new TypeError('Collection and field names must be valid SQL identifiers.');
  }
  return encodeURIComponent(value);
}

export function recordId(value: RecordId): string {
  // Cyan currently uses generated integer record IDs, including in bulk JSON.
  const number = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    throw new TypeError('Record ID must be a positive safe integer or its string representation.');
  }
  return String(number);
}

function validateSession(value: AuthSession): void {
  if (!value || typeof value.access_token !== 'string' || !value.access_token ||
    typeof value.refresh_token !== 'string' || !value.refresh_token ||
    !Number.isFinite(Date.parse(value.expires_at)) || !Number.isFinite(Date.parse(value.refresh_expires_at))) {
    throw new TypeError('Invalid authentication session.');
  }
}

type DefaultSchema = Record<string, Record<string, unknown>>;
type WriteValues<T> = Partial<Omit<T, 'id'>>;

export class CyanClient<Schema extends { [K in keyof Schema]: object } = DefaultSchema> implements CyanTransport {
  readonly baseURL: string;
  private readonly fetcher: typeof globalThis.fetch;
  private readonly headers: Headers;
  private readonly timeout: number;
  private readonly autoRefresh: boolean;
  private session: AuthSession | null = null;
  private revision = 0;
  private refreshing: { revision: number; promise: Promise<AuthSession> } | null = null;
  private readonly listeners = new Set<(session: AuthSession | null) => void>();

  constructor(baseURL: string, options: ClientOptions = {}) {
    const parsed = new URL(baseURL);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TypeError('Use an HTTP(S) backend URL without credentials, query or fragment.');
    }
    this.baseURL = parsed.href.replace(/\/+$/, '');
    const fetcher = options.fetch ?? globalThis.fetch;
    if (!fetcher) throw new TypeError('Fetch is required. Use a modern browser or Node.js 22+.');
    this.fetcher = fetcher.bind(globalThis);
    this.headers = new Headers(options.headers);
    this.timeout = options.timeout ?? 30_000;
    if (!Number.isFinite(this.timeout) || this.timeout < 0) throw new TypeError('timeout must be nonnegative milliseconds.');
    this.autoRefresh = options.autoRefresh ?? true;
    if (options.session) this.setSession(options.session);
  }

  url(path: string): string {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('#')) {
      throw new TypeError('Request paths must start with / and stay within the backend URL.');
    }
    const resolved = new URL(this.baseURL + path);
    const base = new URL(this.baseURL);
    const prefix = base.pathname.replace(/\/$/, '') + '/';
    // Reject traversal even when the backend is deployed under a path prefix.
    if (resolved.origin !== base.origin || !resolved.pathname.startsWith(prefix) ||
      path.split('?')[0].split('/').some(part => ['.', '..'].includes(decodeURIComponent(part)))) {
      throw new TypeError('Request path escapes the backend URL.');
    }
    return resolved.href;
  }

  get sessionVersion(): number { return this.revision; }
  getSession(): AuthSession | null { return this.session ? structuredClone(this.session) : null; }

  setSession(session: AuthSession | null, expectedVersion?: number): boolean {
    if (expectedVersion !== undefined && expectedVersion !== this.revision) return false;
    if (session) validateSession(session);
    this.session = session ? structuredClone(session) : null;
    this.revision++;
    for (const listener of this.listeners) {
      // Observers must not turn successful authentication into a failed request.
      try { listener(this.getSession()); } catch { /* consumer owns observer errors */ }
    }
    return true;
  }

  onAuthChange(listener: (session: AuthSession | null) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async refreshSession(): Promise<AuthSession> {
    if (this.refreshing?.revision === this.revision) return this.refreshing.promise;
    const current = this.getSession();
    if (!current) throw new CyanError('No authentication session to refresh.', 401, null, 'POST', this.url('/api/auth/refresh'));
    const revision = this.revision;
    const pending = (async () => {
      try {
        if (Date.parse(current.refresh_expires_at) <= Date.now()) {
          throw new CyanError('Refresh session expired. Sign in again.', 401, null, 'POST', this.url('/api/auth/refresh'));
        }
        const next = await this.request<AuthSession>('/api/auth/refresh', {
          method: 'POST', body: { refresh_token: current.refresh_token }, authenticated: false,
        });
        const session = { ...next, user: current.user };
        if (!this.setSession(session, revision)) {
          throw new CyanError('Authentication changed while refreshing.', 401, null, 'POST', this.url('/api/auth/refresh'));
        }
        return this.getSession()!;
      } catch (error) {
        // A lost response may already have consumed a rotating token: never replay it.
        this.setSession(null, revision);
        throw error;
      }
    })();
    const flight = { revision, promise: pending };
    this.refreshing = flight;
    try { return await pending; }
    finally { if (this.refreshing === flight) this.refreshing = null; }
  }

  async request<T>(path: string, options: TransportOptions = {}): Promise<T> {
    const url = this.url(path);
    const authenticated = options.authenticated !== false;
    if (options.signal?.aborted) throw options.signal.reason;
    if (authenticated && this.autoRefresh && this.session && Date.parse(this.session.expires_at) <= Date.now() + 5000) {
      await this.refreshSession();
    }
    if (options.signal?.aborted) throw options.signal.reason;
    const method = options.method ?? 'GET';
    const headers = new Headers(this.headers);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    if (authenticated && this.session) headers.set('Authorization', `Bearer ${this.session.access_token}`);
    const form = options.body instanceof FormData;
    if (form) headers.delete('Content-Type');
    else if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    if (!headers.has('Accept')) headers.set('Accept', options.responseType === 'blob' ? '*/*' : 'application/json');
    const timeout = options.timeout ?? this.timeout;
    if (!Number.isFinite(timeout) || timeout < 0) throw new TypeError('timeout must be nonnegative milliseconds.');
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', abort, { once: true });
    const timer = timeout > 0 ? setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeout) : undefined;
    try {
      const response = await this.fetcher(url, {
        method, headers, signal: controller.signal,
        credentials: 'omit', redirect: 'error',
        body: options.body === undefined ? undefined : form ? options.body as FormData : JSON.stringify(options.body),
      });
      if (!response.ok) {
        if (response.status === 401 && authenticated && this.session &&
          headers.get('Authorization') === `Bearer ${this.session.access_token}`) this.setSession(null);
        const text = await response.text();
        let data: unknown = text;
        try { data = text ? JSON.parse(text) : null; } catch { /* proxy may return text */ }
        const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error : `Request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ''}).`;
        throw new CyanError(message, response.status, data, method, url, response.headers.get('Retry-After'));
      }
      if (response.status === 204) return undefined as T;
      if (options.responseType === 'blob') return await response.blob() as T;
      const text = await response.text();
      if (options.responseType === 'text') return text as T;
      return (text ? JSON.parse(text) : undefined) as T;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  }

  private collection(name: string): string { return `/api/${identifier(name)}`; }
  private query(options: ListOptions, envelope: boolean): string {
    const query = new URLSearchParams();
    if (envelope) query.set('envelope', 'true');
    if (options.page !== undefined) query.set('page', String(options.page));
    if (options.perPage !== undefined) query.set('perPage', String(options.perPage));
    if (options.sort !== undefined) query.set('sort', typeof options.sort === 'string' ? options.sort : options.sort.join(','));
    if (options.filter !== undefined) query.set('filter', JSON.stringify(options.filter));
    if (options.q !== undefined) query.set('q', options.q);
    return query.size ? `?${query}` : '';
  }

  list<K extends keyof Schema & string>(collection: K, options: ListOptions = {}): Promise<Schema[K][]> {
    return this.request(this.collection(collection) + this.query(options, false), options);
  }
  listPage<K extends keyof Schema & string>(collection: K, options: ListOptions = {}): Promise<Page<Schema[K]>> {
    return this.request(this.collection(collection) + this.query(options, true), options);
  }
  get<K extends keyof Schema & string>(collection: K, id: RecordId, options?: RequestOptions): Promise<Schema[K]> {
    return this.request(`${this.collection(collection)}/${recordId(id)}`, options);
  }
  create<K extends keyof Schema & string>(collection: K, data: WriteValues<Schema[K]>, options?: RequestOptions): Promise<MutationResult> {
    return this.request(this.collection(collection), { ...options, method: 'POST', body: data });
  }
  update<K extends keyof Schema & string>(collection: K, id: RecordId, data: WriteValues<Schema[K]>, options?: RequestOptions): Promise<MutationResult> {
    return this.request(`${this.collection(collection)}/${recordId(id)}`, { ...options, method: 'PATCH', body: data });
  }
  delete<K extends keyof Schema & string>(collection: K, id: RecordId, options?: RequestOptions): Promise<MutationResult> {
    return this.request(`${this.collection(collection)}/${recordId(id)}`, { ...options, method: 'DELETE' });
  }
  private bulk<T>(collection: string, operation: string, items: unknown[], options?: RequestOptions): Promise<BulkResult<T>> {
    if (!items.length || items.length > 100) throw new RangeError('Bulk operations accept 1–100 items.');
    return this.request(`${this.collection(collection)}/bulk`, { ...options, method: 'POST', body: { operation, items } });
  }
  createMany<K extends keyof Schema & string>(collection: K, items: WriteValues<Schema[K]>[], options?: RequestOptions): Promise<BulkResult<{ id: number }>> {
    return this.bulk(collection, 'create', items.map(values => ({ values })), options);
  }
  getMany<K extends keyof Schema & string>(collection: K, ids: RecordId[], options?: RequestOptions): Promise<BulkResult<Schema[K]>> {
    return this.bulk(collection, 'read', ids.map(id => ({ id: Number(recordId(id)) })), options);
  }
  updateMany<K extends keyof Schema & string>(collection: K, items: { id: RecordId; data: WriteValues<Schema[K]> }[], options?: RequestOptions): Promise<BulkResult<{ id: number }>> {
    return this.bulk(collection, 'update', items.map(item => ({ id: Number(recordId(item.id)), values: item.data })), options);
  }
  deleteMany<K extends keyof Schema & string>(collection: K, ids: RecordId[], options?: RequestOptions): Promise<BulkResult<{ id: number }>> {
    return this.bulk(collection, 'delete', ids.map(id => ({ id: Number(recordId(id)) })), options);
  }
  health(options?: RequestOptions): Promise<{ status: string; database: string }> {
    return this.request('/health', { ...options, authenticated: false });
  }
}

export function createClient<Schema extends { [K in keyof Schema]: object } = DefaultSchema>(baseURL: string, options?: ClientOptions): CyanClient<Schema> {
  return new CyanClient<Schema>(baseURL, options);
}
