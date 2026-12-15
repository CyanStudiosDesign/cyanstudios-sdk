import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createClient, CyanError } from '@cyanstudios/sdk';
import { auth } from '@cyanstudios/sdk/auth';
import { storage } from '@cyanstudios/sdk/storage';

const json = (value, status = 200, headers) => Response.json(value, { status, headers });
const session = (extra = {}) => ({
  access_token: 'access', refresh_token: 'refresh', token_type: 'bearer',
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  refresh_expires_at: new Date(Date.now() + 3_600_000).toISOString(), ...extra,
});

test('CRUD, pagination and bulk match backend routes and response shapes', async () => {
  const calls = [];
  const cyan = createClient('http://localhost:8080/backend/', { fetch: async (url, init) => {
    calls.push({ url: new URL(url), ...init });
    if (url.includes('envelope=true')) return json({ items: [], page: 2, perPage: 20, totalItems: 21, totalPages: 2 });
    if (url.endsWith('/bulk')) return json({ operation: 'read', count: 2, items: [{ id: 1 }, { id: 2 }] });
    return json(init.method === 'GET' ? [{ id: 1 }] : { id: 1, message: 'row created' });
  } });
  assert.deepEqual(await cyan.list('products', { filter: { price: { gte: 10 } }, sort: ['-price', 'name'], q: 'shirt & coat' }), [{ id: 1 }]);
  assert.equal(calls[0].url.pathname, '/backend/api/products');
  assert.deepEqual(JSON.parse(calls[0].url.searchParams.get('filter')), { price: { gte: 10 } });
  assert.equal(calls[0].url.searchParams.get('q'), 'shirt & coat');
  assert.equal(calls[0].url.searchParams.get('sort'), '-price,name');
  assert.equal((await cyan.listPage('products', { page: 2, perPage: 20 })).totalItems, 21);
  await cyan.get('products', '1');
  assert.equal(calls.at(-1).url.pathname, '/backend/api/products/1');
  assert.equal((await cyan.create('products', { name: 'shirt', description: null })).id, 1);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { name: 'shirt', description: null });
  await cyan.update('products', 1, { price: 20 }); assert.equal(calls.at(-1).method, 'PATCH');
  await cyan.delete('products', 1); assert.equal(calls.at(-1).method, 'DELETE');
  await cyan.getMany('products', ['1', 2]);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { operation: 'read', items: [{ id: 1 }, { id: 2 }] });
  await cyan.createMany('products', [{ name: 'one' }]);
  assert.deepEqual(JSON.parse(calls.at(-1).body).items, [{ values: { name: 'one' } }]);
  await cyan.updateMany('products', [{ id: '2', data: { name: 'two' } }]);
  assert.deepEqual(JSON.parse(calls.at(-1).body).items, [{ id: 2, values: { name: 'two' } }]);
  await cyan.deleteMany('products', [1]);
  assert.equal(JSON.parse(calls.at(-1).body).operation, 'delete');
  assert.throws(() => cyan.getMany('products', []), /1–100/);
  assert.throws(() => cyan.get('products', '../admin'), /Record ID/);
  assert.throws(() => cyan.list('../admin'), /SQL identifiers/);
  assert.throws(() => cyan.url('https://other.test'), /Request paths/);
  assert.throws(() => cyan.url('/%2e%2e/admin'), /escapes/);
});

test('signup does not sign in; signin attaches bearer and signout clears it', async () => {
  const calls = [];
  const cyan = createClient('http://localhost:8080', { fetch: async (url, init) => {
    calls.push({ url, ...init });
    if (url.endsWith('/login')) return json(session({ user: { id: 'u1', email: 'a@example.com' } }));
    return json(url.endsWith('/me') || url.endsWith('/register') ? { id: 'u1' } : { message: 'ok' });
  } });
  assert.deepEqual(await auth.signup(cyan, { email: 'a@example.com', password: 'password' }), { id: 'u1' });
  assert.equal(auth.getSession(cyan), null);
  await auth.signin(cyan, 'a@example.com', 'password');
  assert.equal(calls.at(-1).headers.get('Authorization'), null);
  assert.deepEqual(await auth.user(cyan), { id: 'u1' });
  assert.equal(calls.at(-1).headers.get('Authorization'), 'Bearer access');
  await auth.signout(cyan);
  assert.equal(calls.at(-1).url, 'http://localhost:8080/api/auth/logout');
  assert.equal(calls.at(-1).headers.get('Authorization'), 'Bearer access');
  assert.equal(auth.getSession(cyan), null);
  assert.equal(await auth.user(cyan), null);
});

test('concurrent expiry refreshes once, rotates both tokens, and isolates clients', async () => {
  let refreshes = 0;
  const cyan = createClient('https://backend.test', { session: session({ expires_at: new Date(0).toISOString() }), fetch: async (url, init) => {
    if (url.endsWith('/refresh')) {
      refreshes++;
      assert.deepEqual(JSON.parse(init.body), { refresh_token: 'refresh' });
      await new Promise(resolve => setTimeout(resolve, 10));
      return json(session({ access_token: 'new-access', refresh_token: 'new-refresh' }));
    }
    assert.equal(init.headers.get('Authorization'), 'Bearer new-access');
    return json([]);
  } });
  await Promise.all([cyan.list('products'), cyan.list('products'), cyan.list('products')]);
  assert.equal(refreshes, 1);
  assert.equal(auth.getSession(cyan).refresh_token, 'new-refresh');
  assert.equal(auth.getSession(createClient('https://backend.test')), null);
});

test('failed rotating refresh is never automatically replayed; writes are not retried', async () => {
  let calls = 0;
  const cyan = createClient('https://backend.test', { session: session({ expires_at: new Date(0).toISOString() }), fetch: async () => {
    calls++; throw new TypeError('Connection lost after token was consumed');
  } });
  await assert.rejects(cyan.list('products'), /Connection lost/);
  assert.equal(auth.getSession(cyan), null); assert.equal(calls, 1);
  await assert.rejects(cyan.create('products', {}), /Connection lost/);
  assert.equal(calls, 2);
});

test('signout cannot be undone by an in-flight refresh or signin', async () => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const cyan = createClient('https://backend.test', { session: session(), fetch: async url => {
    return url.endsWith('/logout') ? json({ message: 'ok' }) : response;
  } });
  const refresh = auth.refresh(cyan);
  await auth.signout(cyan);
  finish(json(session({ access_token: 'late' })));
  await assert.rejects(refresh, /Authentication changed/);
  assert.equal(auth.getSession(cyan), null);

  let finishLogin;
  const loginResponse = new Promise(resolve => { finishLogin = resolve; });
  const other = createClient('https://backend.test', { fetch: async () => loginResponse });
  const login = auth.signin(other, 'a@example.com', 'password');
  await auth.signout(other);
  finishLogin(json(session({ user: { id: 'u1' } })));
  await assert.rejects(login, /Authentication changed/);
  assert.equal(auth.getSession(other), null);
});

test('HTTP errors expose status and Retry-After; unauthorized sessions clear', async () => {
  const cyan = createClient('https://backend.test', { fetch: async () => json({ error: 'too many requests' }, 429, { 'Retry-After': '60' }) });
  await assert.rejects(cyan.list('products'), error => error instanceof CyanError && error.status === 429 && error.retryAfter === '60' && error.message === 'too many requests');
  const denied = createClient('https://backend.test', { session: session(), fetch: async () => json({ error: 'authentication required' }, 401) });
  assert.equal(await auth.user(denied), null);
  assert.equal(auth.getSession(denied), null);
});

test('multipart uploads and protected downloads use record fields and bearer headers', async () => {
  const calls = [];
  const cyan = createClient('https://backend.test', { session: session(), headers: { 'Content-Type': 'application/json' }, fetch: async (url, init) => {
    calls.push({ url, ...init });
    if (init.method === 'POST') return json({ id: 'f1', filename: 'hello.txt', mime_type: 'text/plain', size: 5 }, 201);
    if (init.method === 'GET') return new Response('hello');
    return json({ message: 'file removed' });
  } });
  const file = await storage.upload(cyan, new Blob(['hello'], { type: 'text/plain' }), { collection: 'products', recordId: 1, field: 'image', filename: 'hello.txt' });
  assert.equal(calls[0].headers.get('Content-Type'), null);
  assert.equal(calls[0].body.get('file').name, 'hello.txt');
  assert.equal(file.collection, 'products');
  assert.equal(storage.url(cyan, file), 'https://backend.test/api/products/1/files/image');
  assert.equal(await (await storage.download(cyan, file)).text(), 'hello');
  assert.equal(calls.at(-1).headers.get('Authorization'), 'Bearer access');
  await storage.delete(cyan, file);
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.throws(() => storage.url(cyan, { ...file, field: '../private' }), /SQL identifiers/);
});

test('recovery and session helpers send the backend request contract', async () => {
  const calls = [];
  const cyan = createClient('https://backend.test', { session: session(), fetch: async (url, init) => { calls.push({ url, ...init }); return json({ message: 'ok' }); } });
  await auth.requestPasswordReset(cyan, 'a@example.com');
  assert.match(calls.at(-1).url, /password\/reset\/request$/);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { email: 'a@example.com' });
  await auth.resetPassword(cyan, 'token', 'new-password');
  assert.deepEqual(JSON.parse(calls.at(-1).body), { token: 'token', new_password: 'new-password' });
  await auth.requestEmailVerification(cyan, 'a@example.com');
  await auth.verifyEmail(cyan, 'token'); assert.match(calls.at(-1).url, /email\/verification\/confirm$/);
  await auth.changePassword(cyan, 'old', 'new'); assert.deepEqual(JSON.parse(calls.at(-1).body), { current_password: 'old', new_password: 'new' });
  await auth.sessions(cyan); assert.match(calls.at(-1).url, /auth\/sessions$/);
  await auth.revokeSession(cyan, 'session-1'); assert.equal(calls.at(-1).method, 'DELETE');
  await auth.signoutAll(cyan); assert.match(calls.at(-1).url, /auth\/logout-all$/);
  assert.equal(auth.getSession(cyan), null);
});

test('abort signals and timeout cancel requests; CommonJS subpath exports load', async () => {
  let calls = 0;
  const cyan = createClient('https://backend.test', { timeout: 5, fetch: async (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  } });
  await assert.rejects(cyan.list('products'), error => error.name === 'TimeoutError');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(cyan.list('products', { signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(calls, 1);
  const require = createRequire(import.meta.url);
  assert.equal(typeof require('@cyanstudios/sdk').createClient, 'function');
  assert.equal(typeof require('@cyanstudios/sdk/auth').auth.signin, 'function');
  assert.equal(typeof require('@cyanstudios/sdk/storage').storage.upload, 'function');
});

test('relationship queries and nested writes preserve backend payloads', async () => {
  const calls=[];
  const cyan=createClient('https://backend.test',{fetch:async(url,init)=>{calls.push({url,...init});return json({id:1,message:'saved'});}});
  await cyan.list('posts',{expand:['author_id','comments_post_id']});
  assert.equal(new URL(calls.at(-1).url).searchParams.get('expand'),'author_id,comments_post_id');
  await cyan.get('posts',1,{expand:'author_id'});
  assert.equal(new URL(calls.at(-1).url).searchParams.get('expand'),'author_id');
  const data={title:'Hello',author_id:{create:{name:'Alex'}},$relations:{comments_post_id:{create:[{message:'First'}]}}};
  await cyan.create('posts',data);assert.deepEqual(JSON.parse(calls.at(-1).body),data);
  await cyan.update('posts',1,{$defaults:['title']});assert.deepEqual(JSON.parse(calls.at(-1).body),{$defaults:['title']});
  await auth.memberships(cyan);assert.match(calls.at(-1).url,/api\/auth\/memberships$/);
});

test('nested filters, junction helpers and passwordless authentication match API contracts',async()=>{
 const calls=[];const cyan=createClient('http://localhost:8080',{fetch:async(url,init)=>{calls.push({url,body:init.body?JSON.parse(init.body):undefined});if(url.endsWith('/magic/confirm'))return json(session({user:{id:'u',email:'a@example.com'},redirect_to:'https://app.example.com/callback'}));return json({message:'ok',id:1})}});
 const filter={$or:[{price:{gte:10,lte:20}},{name:{starts_with:'A'}}]};await cyan.list('products',{filter});assert.deepEqual(JSON.parse(new URL(calls[0].url).searchParams.get('filter')),filter);
 await cyan.connect('products',1,'product_tags_tag_id_via_product_id',[2]);assert.deepEqual(calls[1].body,{$relations:{product_tags_tag_id_via_product_id:{connect:[2]}}});
 await cyan.disconnect('products',1,'product_tags_tag_id_via_product_id',[2]);assert.deepEqual(calls[2].body,{$relations:{product_tags_tag_id_via_product_id:{disconnect:[2]}}});
 await auth.requestMagicLink(cyan,'a@example.com','https://app.example.com/callback');assert.deepEqual(calls[3].body,{email:'a@example.com',redirect_to:'https://app.example.com/callback'});
 const result=await auth.confirmMagicLink(cyan,'one-time-token');assert.equal(result.redirect_to,'https://app.example.com/callback');assert.equal(cyan.getSession().access_token,'access');
});

test('custom keys, upsert, bucket signing and OAuth PKCE helpers',async()=>{
 const calls=[];const cyan=createClient('http://localhost:8080',{fetch:async(url,init)=>{calls.push({url,body:init.body instanceof FormData?init.body:init.body?JSON.parse(init.body):undefined});if(url.endsWith('/sign'))return json({path:'/api/storage/v1/signed/object?expires=1&signature=test'});if(url.endsWith('/oauth/exchange'))return json(session({user:{id:'u'},redirect_to:'http://localhost:3000/callback'}));return json({id:1,message:'ok',created:true})}});
 await cyan.getByKey('products',{sku:'blue',tenant:'a'});assert.deepEqual(calls[0].body,{operation:'read',key:{sku:'blue',tenant:'a'}});
 await cyan.upsert('products',{sku:'blue',price:5},{onConflict:['sku']});assert.deepEqual(calls[1].body,{on_conflict:['sku'],values:{sku:'blue',price:5}});
 const signed=await storage.bucket(cyan,'avatars').signedUrl('object',30);assert(signed.includes('/api/storage/v1/signed/object'));assert.deepEqual(calls[2].body,{expires_in:30});
 const oauth=await auth.prepareOAuth(cyan,'google','http://localhost:3000/callback');const url=new URL(oauth.url);assert.equal(url.pathname,'/api/auth/oauth/google/start');assert.equal(url.searchParams.get('code_challenge').length,43);assert.equal(oauth.verifier.length,43);
 await auth.exchangeOAuth(cyan,'handoff',oauth.verifier);assert.equal(cyan.getSession().access_token,'access');
});

test('realtime parses authorized events and stops without reconnecting',async()=>{
 const events=[];let requests=0;let stop=()=>{};const cyan=createClient('http://localhost:8080',{fetch:async()=>{requests++;return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('event: resync\ndata: {"collection":"products"}\n\nevent: create\ndata: {"collection":"products","id":1,"record":{"id":1}}\n\n'));controller.close()}}),{headers:{'Content-Type':'text/event-stream'}})}});
 await new Promise((resolve,reject)=>{stop=cyan.subscribe('products',event=>{events.push(event);if(event.type==='create'){stop();resolve()}},{onError:reject})});assert.equal(events[0].type,'resync');assert.equal(events[1].record.id,1);assert.equal(requests,1);
});
