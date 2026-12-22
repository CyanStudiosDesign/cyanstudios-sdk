# Cyan JavaScript / TypeScript SDK

The application client for Cyan Backend, published as `@cyanstudios/sdk`.
Works with modern browsers and Node.js 22+. Zero runtime dependencies, ESM and
CommonJS builds, and TypeScript declarations. Compatible with the Cyan v0.3.0
backend API. This package does not install or run the backend.

```sh
npm install @cyanstudios/sdk
```

```js
import { createClient } from '@cyanstudios/sdk';
import { auth } from '@cyanstudios/sdk/auth';
import { storage } from '@cyanstudios/sdk/storage';

// Use the URL where your backend is running. Cyan defaults to port 8080.
const cyan = createClient('http://localhost:8080');

await auth.signup(cyan, {
  email: 'alex@example.com',
  password: 'a-strong-unique-password',
  metadata: { name: 'Alex' },
});
await auth.signin(cyan, 'alex@example.com', 'a-strong-unique-password');
const user = await auth.user(cyan);

const products = await cyan.list('products');
const created = await cyan.create('products', { name: 'Everyday T-Shirt', price: 999 });
const product = await cyan.get('products', created.id);
await cyan.update('products', created.id, { price: 1199 });

// The collection needs a FILE field named image and an existing record.
const image = new Blob(['example attachment'], { type: 'text/plain' });
const file = await storage.upload(cyan, image, {
  collection: 'products', recordId: created.id, field: 'image', filename: 'example.txt',
});
const url = storage.url(cyan, file); // Direct URL: works unauthenticated only for public files.
const blob = await storage.download(cyan, file); // Sends bearer auth for protected files.
await storage.delete(cyan, file);

await cyan.delete('products', created.id);
await auth.signout(cyan);
```

Create collections, columns and access rules in the dashboard before using them.
Unspecified collection operations require an admin by default. App login does not
grant dashboard admin access; configure public/authenticated/owner permissions for
your application. Owner fields are assigned by the backend and must be omitted
from client writes. Hidden fields can be absent from returned records.

For browser apps on another origin, add your frontend origin to the backend's
`GB_ALLOWED_ORIGINS` configuration and restart it. Never put administrator
credentials or backend signing secrets in frontend code.

## Records and queries

```js
const products = await cyan.list('products', {
  page: 1,
  perPage: 20,
  sort: ['-price', 'name'],
  q: 'shirt',
  filter: { price: { gte: 500 }, available: { eq: true } },
});

const page = await cyan.listPage('products', { page: 2, perPage: 20 });
console.log(page.items, page.totalItems, page.totalPages);
```

`list()` returns one page as an array; it never downloads an entire table
automatically. `listPage()` returns `{ items, page, perPage, totalItems, totalPages }`.
The backend defaults to 50 records per page and caps pages at 200 records.
Sorting accepts up to three fields, with `-` for descending order. `q` searches
accessible text fields. Filters are ANDed across at most ten fields with one
operator per field: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `in` (up to 20
values), or `isnull` (boolean). The backend validates queries and write values.

`create`, `update` and `delete` return `{ id, message }`, matching the backend.
Call `get()` if you need the full record, including server defaults. There is no
implicit read after writing, since read and write permissions can differ.
Record IDs are currently positive integers; numeric strings such as `'123'` are
accepted. Arbitrary UUID record IDs are not supported by the current backend.
Explicit `null` is preserved; `undefined` fields are omitted when encoding JSON.

```js
await cyan.createMany('products', [{ name: 'Shirt', price: 999 }, { name: 'Hat', price: 499 }]);
const batch = await cyan.getMany('products', [1, 2]);
await cyan.updateMany('products', [{ id: 1, data: { price: 1199 } }]);
await cyan.deleteMany('products', [1, 2]);
```

Bulk calls accept 1–100 items and return `{ operation, count, items }`. Read returns
records; writes return `{ id }` objects. Each call is one atomic backend batch;
the SDK does not split batches or partially retry them.

## Authentication

```js
await auth.signup(cyan, { email, password, metadata: { name: 'Alex' } });
const login = await auth.signin(cyan, email, password);
const user = await auth.user(cyan); // User or null when unauthenticated.
await auth.refresh(cyan);          // Explicit rotation, if needed.
await auth.changePassword(cyan, currentPassword, newPassword);

const sessions = await auth.sessions(cyan);
await auth.revokeSession(cyan, sessions[0].id);
await auth.signoutAll(cyan);

await auth.requestPasswordReset(cyan, email);
await auth.resetPassword(cyan, resetToken, newPassword);
await auth.requestEmailVerification(cyan, email);
await auth.verifyEmail(cyan, verificationToken);
```

Signup returns a user and does not sign them in. If email verification is enabled,
verification must complete before signin. Recovery/verification email delivery
requires SMTP configuration on the backend.

Signin stores the access/refresh pair on that client instance. Authenticated
requests send its bearer token. Expiring access tokens are refreshed before a
request, with simultaneous refreshes serialized **within that client**. There are
no automatic HTTP retries or write replays. A refresh failure clears the local
session, including network failures: the server may already have consumed the
single-use token. Sign in again instead of replaying an old refresh token.

Tokens live in memory by default and disappear on reload. Persistence is explicit:

```js
const unsubscribe = auth.onChange(cyan, session => {
  // Save/remove the session using your application's chosen session storage.
  // This callback receives tokens: treat them as credentials.
});
const session = auth.getSession(cyan);
auth.setSession(cyan, restoredSession); // AuthSession or null.
unsubscribe();

// Or supply an existing session at construction:
const restored = createClient('https://api.example.com', { session: restoredSession });
```

Use one client per signed-in identity. In SSR applications, create one client per
request; never share a signed-in singleton between users. Persist only to storage
appropriate for your application. JavaScript-readable storage is accessible to
scripts running on your origin. Do not share rotating tokens between tabs or
processes without your own cross-context refresh coordination.

Signout clears local tokens immediately and attempts server revocation. If the
network request fails, it rejects; local credentials remain cleared, but server
revocation has not been confirmed. Revoking a session invalidates it on the server;
the SDK notices revocation when the next authenticated request is rejected.

## File storage

Files are stored in **collection → record → FILE field**. Standalone uploads and
application-user lookup/deletion by file ID are not backend endpoints. The upload
helper therefore needs `{ collection, recordId, field }`, and returns metadata plus
that destination so it can be passed straight to other helpers.

```js
const target = { collection: 'products', recordId: 123, field: 'image' };
const file = await storage.upload(cyan, input.files[0], target);
const publicURL = storage.url(cyan, file);
const imageBlob = await storage.download(cyan, target);

// To display a protected image in the browser:
const objectURL = URL.createObjectURL(imageBlob);
imageElement.src = objectURL;
// Later, when no longer displayed:
URL.revokeObjectURL(objectURL);

await storage.delete(cyan, target); // Or storage.delete(cyan, file).
```

`storage.url()` never embeds tokens and does not authenticate an `<img>` or `<a>`
request. Use `download()` for protected files. URLs and deletion target the current
file in the record field, not an immutable file version. Uploading again replaces
that field's file. Deleting with an old returned destination still clears the
field's current file. Allowed MIME types, file limits, read/write permissions and
ownership are enforced by the backend. The default limit is 5 MiB.

## TypeScript

```ts
import { createClient } from '@cyanstudios/sdk';

interface Product {
  id: number;
  name: string;
  price: number;
  image: string | null;
}
interface Database { products: Product }

const cyan = createClient<Database>('http://localhost:8080');
const products = await cyan.list('products'); // Product[]
const product = await cyan.get('products', 1); // Product
await cyan.update('products', 1, { price: 1199 });
```

Schema types are supplied by your application, not automatically generated from
the database. Model fields that may be hidden by access rules as optional. JSON
dates are strings, not Date objects. TypeScript types do not replace server
validation. Without a schema, returned records use `Record<string, unknown>`.

CommonJS is also supported:

```js
const { createClient } = require('@cyanstudios/sdk');
const { auth } = require('@cyanstudios/sdk/auth');
const { storage } = require('@cyanstudios/sdk/storage');
```

## Errors, cancellation and custom routes

```js
import { createClient, CyanError } from '@cyanstudios/sdk';

const cyan = createClient('https://api.example.com', {
  timeout: 30_000, // Per network request, milliseconds. 0 disables SDK timeout.
  autoRefresh: true,
  headers: { 'X-App-Version': '1.0' },
  // fetch: customFetch,
});

const controller = new AbortController();
try {
  await cyan.list('products', { signal: controller.signal });
} catch (error) {
  if (error instanceof CyanError) {
    console.log(error.status, error.message, error.data, error.retryAfter);
  }
  // Network, AbortError and TimeoutError failures retain their native error type.
}

const health = await cyan.health();
const result = await cyan.request('/api/custom/greeting/hello');
const created = await cyan.request('/api/custom/orders/submit', {
  method: 'POST', body: { productId: 123 },
});
```

Per-call options support `signal`, `timeout`, and `headers`. `request()` additionally
supports `method`, JSON/FormData `body`, `authenticated: false`, and `responseType`
(`json`, `text`, `blob`). Requests stay on the configured backend, omit browser
cookies, and reject redirects. This is an app-user SDK, not a dashboard admin SDK.
Abort cancels that caller's network request; it does not cancel a shared refresh
already in progress. Health checks run without session refresh.

## Build and publish

From `cyan/sdk/`:

```sh
npm ci
npm test
npm pack
npm publish ./cyanstudios-sdk-0.3.0.tgz --access public
```

Publishing requires npm authentication and permission to publish `@cyanstudios/sdk`.
The `prepack` hook builds JavaScript and declarations from `src/`; it does not
rebuild or publish the backend. Package contents include compiled ESM/CommonJS,
types, source maps, original TypeScript sources, this README and the license.
Bump the package version before each subsequent npm release.

## Relationships and role memberships (backend v0.2.0+)

Use the foreign-key column name for a forward relationship, and
`<child_collection>_<foreign_key_column>` for its reverse relationship. Inspect
relationship names in the dashboard. Expansion returns data under `expand` and
checks the related collection's permissions and field restrictions.

```ts
const posts = await cyan.list('posts', { expand: ['author_id'] });
const order = await cyan.get('orders', 1, { expand: 'order_items_order_id' });

// Create a related author and post in one transaction.
await cyan.create('posts', {
  title: 'Hello',
  author_id: { create: { name: 'Alex' } },
});

// Create an order and children atomically. Update/delete existing children
// through their own policies; the server also checks their parent link.
await cyan.create('orders', {
  name: 'Order 1',
  $relations: {
    order_items_order_id: { create: [{ quantity: 2, product_id: 123 }] },
  },
});
await cyan.update('orders', 1, {
  $relations: {
    order_items_order_id: {
      update: [{ id: 2, values: { quantity: 3 } }],
      delete: [3],
    },
  },
});

// Reset selected fields to their SQL defaults.
await cyan.update('products', 123, { $defaults: ['status'] });
const memberships = await auth.memberships(cyan); // Current user's role/name/scope.
```

Nested mutations apply to single-record create/update, with a maximum of three
levels and 100 records. Bulk calls remain one collection/operation per batch.
Expansion is limited to three levels, 100 records per relation and 500 expanded
records overall. It is not a replacement for pagination on large child collections.
Scoped role assignment and policy administration remain admin-only operations.

## Backend v0.3 developer features

```ts
await cyan.list('products', {
  filter: { $or: [{ price: { gte: 10, lte: 100 } }, { name: { starts_with: 'A' } }] },
});
// Use the relationship alias returned by the collection relationships endpoint.
await cyan.connect('projects', 1, 'project_tags_tag_id_via_project_id', [3, 4]);
await cyan.disconnect('projects', 1, 'project_tags_tag_id_via_project_id', [3]);
const project = await cyan.get('projects', 1, { expand: 'project_tags_tag_id_via_project_id' });

// Enable passwordless login, configure SMTP and approve this exact URL first.
await auth.requestMagicLink(cyan, 'alex@example.com', 'https://app.example.com/auth/callback');
// In your callback: consume the fragment once, then remove it from browser history.
const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
window.history.replaceState(null, '', window.location.pathname + window.location.search);
if (token) await auth.confirmMagicLink(cyan, token);

await auth.requestPasswordReset(cyan, 'alex@example.com', {
  redirectTo: 'https://app.example.com/auth/callback',
});
```

Passwordless login supports existing active accounts and verified new-account creation when backend registration is enabled. Confirmation sets
this client's in-memory session; use the existing session persistence pattern to
retain it across reloads. Never log the email token or put access/refresh tokens into
URLs. All nested filter branches and junction/target operations remain subject to
server permissions. Junction connect/disconnect operates atomically with the parent
PATCH; duplicate connections return a conflict.


## Backend v0.4 helpers

```ts
// Native text/UUID/composite primary keys use the keyed API.
const product = await cyan.getByKey('products', { tenant: 'acme', sku: 'shirt' });
await cyan.updateByKey('products', { tenant: 'acme', sku: 'shirt' }, { price: 999 });
await cyan.upsert('products', { tenant: 'acme', sku: 'shirt', price: 999 }, {
  onConflict: ['tenant', 'sku'],
}); // Requires both create and update permission.

const page = await cyan.listPage('products', { select: ['id', 'name'], cursor: 'start' });
if (page.nextCursor) await cyan.listPage('products', { cursor: page.nextCursor });
// Cursor pagination uses ascending stable integer id, including on custom-PK tables.

const assets = storage.bucket(cyan, 'assets'); // Create/configure the bucket in dashboard first.
const file = await assets.upload(image, { filename: 'avatar.png' });
const download = await assets.download(file.id); // Authenticated private download.
const signed = await assets.signedUrl(file.id, 60); // Shareable bearer URL, max 900s.
await assets.delete(file.id); // Revokes signed downloads immediately.

const unsubscribe = cyan.subscribe('products', async event => {
  if (event.type === 'resync') {
    const latest = await cyan.list('products'); // Replace local snapshot.
  } else if (event.type === 'delete') {
    // Remove event.id from local state.
  } else {
    // Merge event.record by id.
  }
}, { onError: console.error });
// On component cleanup:
unsubscribe();
```

Realtime follows current backend read/field rules, sends only committed changes,
and reconnects with backoff. Refetch on every resync (including the initial one and
periodic permission refresh); there is no durable replay or presence/broadcast.
Request a sufficient paginated snapshot for your application rather than assuming
one list request contains all records. A browser URL without auth headers cannot
serve as a private download; use download() or a short-lived signed URL.

```ts
// Begin login from a user action. Requires configured provider credentials,
// enabled login and an exact approved callback in backend Sign-in Settings.
const redirect = 'https://app.example.com/auth/callback';
const pending = await auth.prepareOAuth(cyan, 'google', redirect); // Or 'github'.
sessionStorage.setItem('cyan.oauth.verifier', pending.verifier);
window.location.assign(pending.url);

// In the callback page:
const token = new URLSearchParams(location.hash.slice(1)).get('token');
const verifier = sessionStorage.getItem('cyan.oauth.verifier');
history.replaceState(null, '', location.pathname + location.search);
sessionStorage.removeItem('cyan.oauth.verifier');
if (token && verifier) await auth.exchangeOAuth(cyan, token, verifier);
```

OAuth installs the ordinary in-memory SDK session; use the existing auth.onChange
persistence pattern across reloads. Never log handoff/session tokens or expose
provider secrets. Existing accounts are not automatically linked by matching email.


## Backend project code (`@cyanstudios/sdk/server`)

SDK 0.5.0 provides typed definitions for Harbour project extensions API v1:

```ts
import { defineRoute } from '@cyanstudios/sdk/server';

export default defineRoute({
  method: 'POST',
  path: '/notes',
  auth: 'user',
  handler(ctx) {
    const input = ctx.request.json<{ title: string }>();
    if (!input.title?.trim()) ctx.fail(422, 'A title is required.');
    const note = ctx.records.create('notes', { title: input.title.trim() });
    return ctx.json(note, 201);
  },
});
```

Place this in a Harbour project's functions/ folder and run `cyan backend dev`.
The collection must exist, and its create policy must permit the caller. This
example assumes a notes collection with a title field; regenerate types with
`cyan backend types` after schema changes. Generated global HarbourDatabase
metadata supplies collection names, record shapes, create/update inputs,
primary keys and relationship metadata for autocomplete and agent inspection.

`defineHook`, `defineAuthHook` and `defineJob` cover CRUD, authentication and
background handlers. The runtime provides synchronous `ctx.records`, storage
metadata/signed URLs, durable `ctx.jobs.enqueue`, `ctx.config`, structured
`ctx.log`, `ctx.user`, `ctx.transaction`, and explicit `ctx.asSystem()` access.
Handlers may be async, but pending external promises have no event loop. There
are no Node APIs, arbitrary npm dependencies, timers or fetch. This entrypoint is
for trusted server code; browser applications should use the normal SDK client.
Routes default to admin authentication. A handler's record writes commit together,
and failed handlers roll back. Use durable jobs for external side effects.

## npm releases

Bump the package and lockfile version in a release commit. The npm workflow
tests, packs and installs the archive, then publishes the new version on a
push to main. Configure the npm package's GitHub Actions trusted publisher to
use the repository hosting this SDK and the workflow file `npm-release.yml`.
