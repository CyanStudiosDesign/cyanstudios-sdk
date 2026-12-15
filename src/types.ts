export type RecordId = string | number;
export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };
export type FilterValue = string | number | boolean | null;
/** Filter objects AND their fields; $and/$or nest explicit groups (five levels). */
export type FieldFilter = Partial<{
  eq: FilterValue;
  ne: FilterValue;
  gt: FilterValue;
  gte: FilterValue;
  lt: FilterValue;
  lte: FilterValue;
  contains: string;
  starts_with: string;
  ends_with: string;
  in: FilterValue[];
  not_in: FilterValue[];
  isnull: boolean;
}>;
export interface Filter {
  $and?: Filter[];
  $or?: Filter[];
  [field: string]: FieldFilter | Filter[] | undefined;
}
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  headers?: HeadersInit;
}
export interface GetOptions extends RequestOptions {
  select?: string | readonly string[];
  expand?: string | readonly string[];
}
export interface NestedOperation {
  connect?: RecordId[];
  disconnect?: RecordId[];
  create?: Record<string, unknown>[];
  update?: { id: RecordId; values: Record<string, unknown> }[];
  delete?: RecordId[];
}
export type RelatedWrite =
  | { create: Record<string, unknown> }
  | { id: RecordId; update: Record<string, unknown> };
export interface RoleMembership {
  role: string;
  name: string;
  scope: string;
}
export interface ListOptions extends GetOptions {
  cursor?: string;
  page?: number;
  perPage?: number;
  sort?: string | readonly string[];
  filter?: Filter;
  q?: string;
}
export interface Page<T> {
  nextCursor?: string;
  items: T[];
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
}
/** Writes return an ID and message; they do not return the full record. */
export interface MutationResult {
  id: number;
  message: string;
}
export type BulkOperation = "create" | "read" | "update" | "delete";
export interface BulkResult<T> {
  operation: BulkOperation;
  count: number;
  items: T[];
}
export interface User {
  id: string;
  email: string;
  email_verified: boolean;
  status: string;
  metadata: Record<string, Json>;
  created_at: string;
  updated_at: string;
  last_sign_in_at?: string;
}
export interface AuthSession {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  refresh_expires_at: string;
  token_type: string;
  user?: User;
}
export interface SigninResult extends AuthSession {
  user: User;
}
export interface SignupData {
  email: string;
  password: string;
  metadata?: Record<string, Json>;
}
export interface SessionInfo {
  id: string;
  user_id: string;
  user_email?: string;
  created_at: string;
  expires_at: string;
  revoked_at?: string;
}
export interface Message {
  message: string;
  redirect_to?: string;
}
export interface ClientOptions {
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
  /** Milliseconds. Defaults to 30 seconds; 0 disables the SDK timeout. */
  timeout?: number;
  /** Tokens stay in memory. Supply a session explicitly when restoring one. */
  session?: AuthSession;
  /** Proactively rotate expired access tokens. Defaults to true. */
  autoRefresh?: boolean;
}
export interface FileTarget {
  collection: string;
  recordId: RecordId;
  field: string;
}
export interface FileMetadata {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
}
export interface StoredFile extends FileMetadata, FileTarget {}
export interface UploadOptions extends FileTarget, RequestOptions {
  filename?: string;
}

export interface RealtimeEvent<T = Record<string, unknown>> {
  type: "create" | "update" | "delete" | "resync";
  collection: string;
  id?: RecordId;
  record?: T | null;
  reason?: string;
}
export interface SubscribeOptions {
  id?: RecordId;
  signal?: AbortSignal;
  onError?: (error: unknown) => void;
}
export interface BucketObject {
  id: string;
  bucket_id: string;
  owner_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}
