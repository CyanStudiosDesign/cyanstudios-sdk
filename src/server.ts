/**
 * Harbour project extension API v1. Runs inside Harbour's embedded runtime.
 * This entrypoint is not a Node.js server and must not be imported into browsers.
 * Database helpers are synchronous host calls; async handlers may await their results.
 */
export const extensionApiVersion = 1 as const;
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
declare global { interface HarbourDatabase {} }
export type CollectionName = keyof HarbourDatabase extends never ? string : keyof HarbourDatabase & string;
type Shape<C extends CollectionName, K extends string, F> = C extends keyof HarbourDatabase ? HarbourDatabase[C] extends Record<K, infer V> ? V : F : F;
export type RecordOf<C extends CollectionName> = Shape<C, 'record', Record<string, unknown>>;
export type CreateOf<C extends CollectionName> = Shape<C, 'create', Record<string, unknown>>;
export type UpdateOf<C extends CollectionName> = Shape<C, 'update', Record<string, unknown>>;
export interface RecordQuery { page?: number; perPage?: number; cursor?: string; sort?: string | readonly string[]; select?: string | readonly string[]; q?: string; filter?: Record<string, unknown> }
export interface RecordPage<T> { items: T[]; page: number; perPage: number; totalItems: number; totalPages: number; nextCursor?: string }
export interface ServerQuery {
  select(fields: readonly string[]): this;
  expand(...relations: string[]): this;
  where(field: string, operator: string, value: unknown): this;
  orderBy(field: string, direction?: 'asc' | 'desc'): this;
  paginate(options?: { limit?: number; cursor?: string; page?: number }): RecordPage<Record<string, unknown>>;
}
export interface ServerDatabase { from(collection: string): ServerQuery }
export type SystemCreateOf<C extends CollectionName> = Shape<C, 'systemCreate', CreateOf<C>>;
export type SystemUpdateOf<C extends CollectionName> = Shape<C, 'systemUpdate', UpdateOf<C>>;
export interface ServerRecords<System extends boolean = false> {
 /** One authorized page, capped at 200 records. No automatic full-table retrieval. */
 list<C extends CollectionName>(collection: C, options?: RecordQuery): RecordOf<C>[];
 listPage<C extends CollectionName>(collection: C, options?: RecordQuery): RecordPage<RecordOf<C>>;
 get<C extends CollectionName>(collection: C, id: number): RecordOf<C>;
 /** Uses the existing permission/ownership/validation/hooks/audit mutation pipeline. */
 create<C extends CollectionName>(collection: C, values: System extends true ? SystemCreateOf<C> : CreateOf<C>): { id: number; message: string };
 update<C extends CollectionName>(collection: C, id: number, values: System extends true ? SystemUpdateOf<C> : UpdateOf<C>): { id: number; message: string };
 delete<C extends CollectionName>(collection: C, id: number): { id: number; message: string };
}
export interface ServerUser { id: string | number; email?: string; kind: 'user' | 'admin'; metadata?: Record<string, JsonValue> }
export interface ServerObject { id: string; bucket_id: string; owner_id: string; filename: string; mime_type: string; size_bytes: number; created_at: string }
export interface ServerResponse<T = unknown> { status: number; body: T }
export interface ServerContext<System extends boolean = false> {
 readonly user: ServerUser | null;
 readonly records: ServerRecords<System>;
  readonly db: ServerDatabase;
 readonly request: { readonly method?: string; readonly path?: string; param(name: string): string; query(name: string): string; json<T = unknown>(): T };
 readonly storage: { get(id: string): ServerObject; list(bucket: string, page?: number): ServerObject[]; signedUrl(id: string, expiresIn?: number): string };
 readonly jobs: { /** Enqueues an existing enabled integration in this transaction. */ enqueue(integrationId: number, payload: JsonValue, runAt?: string): number };
 readonly log: { info(message: string): void; warn(message: string): void; error(message: string): void };
 /** Only PROJECT_* environment keys are exposed to project scripts. */
 config(name: `PROJECT_${string}`): string;
 /** Explicit privileged access. Never select this using untrusted request input. */
 asSystem(): ServerContext<true>;
 /** The whole invocation is atomic. A failed callback marks it for rollback even if caught. */
 transaction<T>(callback: (ctx: ServerContext<System>) => T): T;
 json<T>(body: T, status?: number): ServerResponse<T>;
 /** Abort with an explicit HTTP error. Type assertions do not validate request data. */
 fail(status: number, message: string): never;
}
export type CRUDOperation = 'create' | 'read' | 'update' | 'delete';
export type CRUDEvent = 'beforeCreate' | 'afterCreate' | 'beforeRead' | 'afterRead' | 'beforeUpdate' | 'afterUpdate' | 'beforeDelete' | 'afterDelete';
export interface RecordEvent<C extends CollectionName = CollectionName> { collection: C; operation: CRUDOperation; id: number; actor: string; values: Partial<Omit<RecordOf<C>, 'id'>>; before: RecordOf<C> | null; after: RecordOf<C> | null }
export type AuthOperation = 'signup' | 'signin' | 'signout' | 'signout_all' | 'refresh' | 'password_change' | 'password_reset' | 'email_verified' | 'user_enabled' | 'user_disabled' | 'user_deleted';
export interface AuthEvent { operation: AuthOperation; userId: string; email: string }
export interface RouteDefinition { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: `/${string}`; /** Omitted means admin-only. */ auth?: 'public' | 'user' | 'admin'; handler(ctx: ServerContext): ServerResponse | Promise<ServerResponse> }
export interface HookDefinition<C extends CollectionName = CollectionName> { collection?: C; event: CRUDEvent; handler(ctx: ServerContext, event: RecordEvent<C>): void | Promise<void> }
export interface AuthHookDefinition { event: `before:${AuthOperation}` | `after:${AuthOperation}`; handler(ctx: ServerContext, event: AuthEvent): void | Promise<void> }
export interface JobDefinition<P extends JsonValue = JsonValue> { /** Registered as project.<name> in the dashboard. */ name: string; handler(ctx: ServerContext, event: { payload: P }): void | Promise<void> }
/** Route is mounted under /api/custom/project. */
export function defineRoute<T extends RouteDefinition>(definition: T): T & { kind: 'route' } { return { ...definition, kind: 'route' }; }
export function defineHook<C extends CollectionName>(definition: HookDefinition<C>): HookDefinition<C> & { kind: 'hook' } { return { ...definition, kind: 'hook' }; }
export function defineAuthHook<T extends AuthHookDefinition>(definition: T): T & { kind: 'authHook' } { return { ...definition, kind: 'authHook' }; }
export function defineJob<P extends JsonValue>(definition: JobDefinition<P>): JobDefinition<P> & { kind: 'job' } { return { ...definition, kind: 'job' }; }
