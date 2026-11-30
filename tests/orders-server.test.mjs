import { pbkdf2Sync, createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../dist/server/index.js';
import jpeg from 'jpeg-js';

const previewJpeg=readFileSync(new URL('./fixtures/preview.jpg',import.meta.url));
function addPreviews(form){for(const size of [160,480,960])form.append('preview'+size,new File([previewJpeg],'preview.jpg',{type:'image/jpeg'}));}
const origin = 'https://shop.example';
const TEST_PASSWORD = 'test-password-only';
const TEST_SALT = '01'.repeat(24);
const TEST_HASH = 'pbkdf2-sha256$100000$'+TEST_SALT+'$'+pbkdf2Sync(TEST_PASSWORD, Buffer.from(TEST_SALT,'hex'),100000,32,'sha256').toString('hex');
const TEST_TOKEN = 'ab'.repeat(32);
const ownerIdentity = { 'oai-authenticated-user-id': 'site-owner-id', 'oai-authenticated-user-email': 'owner@example.com' };
const owner = {...ownerIdentity, Cookie:'__Host-hueart_admin='+TEST_TOKEN};
const artId = 'meridian-gate-twilight';
function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../drizzle/', import.meta.url)).filter(file=>file.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL('../drizzle/'+file, import.meta.url), 'utf8'));
  sqlite.prepare('INSERT INTO admin_sessions (token_hash,user_id,password_version,created_at,expires_at) VALUES (?,?,?,?,?)').run(createHash('sha256').update(TEST_TOKEN).digest('hex'),'site-owner-id',createHash('sha256').update(TEST_HASH).digest('hex'),Math.floor(Date.now()/1000),Math.floor(Date.now()/1000)+3600);
  const objects = new Map();
  const BUCKET = { async put(key,bytes) { objects.set(key, new Uint8Array(bytes)); }, async get(key) { return objects.has(key)?{body:objects.get(key),arrayBuffer:async()=>objects.get(key).buffer}:null; }, async delete(key) { objects.delete(key); } };
  const env = { ADMIN_USERNAME:'test-owner',ADMIN_PASSWORD_HASH:TEST_HASH, BUCKET, ADMIN_EMAIL: 'owner@example.com', DB: { prepare(sql) {
    const statement = sqlite.prepare(sql); let values = [];
    return { bind(...next) { values = next; return this; }, async first() { return statement.get(...values) || null; }, async all() { return { results: statement.all(...values) }; }, async run() { const result = statement.run(...values); return { meta: { changes: Number(result.changes) } }; } };
  } }, ASSETS: { async fetch() { return new Response('Storefront'); } } };
  const request = async (path, { method = 'GET', body, headers = {}, sameOrigin = true } = {}) => {
    const response = await worker.fetch(new Request(origin + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sameOrigin ? { Origin: origin } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: response.status, headers:response.headers, data: response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : await response.text() };
  };
  const payload = (overrides = {}) => ({ checkoutKey: crypto.randomUUID(), customer: { name: 'Nguyễn An', phone: '0901234567', email: '', address: '', note: '' }, items: [{ artworkId: artId, optionId: 'high-resolution', quantity: 1 }], rightsAccepted: false, ...overrides });
  return { sqlite, env, request, payload };
}

test('anonymous customer can place an order without email; server ignores forged prices', async () => {
  const f = fixture();
  const result = await f.request('/api/orders', { method: 'POST', body: f.payload({ items: [{ artworkId: artId, optionId: 'high-resolution', quantity: 1, unitPriceCents: 1 }], subtotalCents: 1 }) });
  assert.equal(result.status, 201);
  assert.equal(result.data.subtotalCents, 500);
  assert.equal(result.data.shippingCents, 0);
  assert.match(result.data.orderNumber, /^DHT-\d{8}-[0-9A-F]{8}$/);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM orders').get().count, 1);
  assert.equal(result.data.customer, undefined);
});

test('same checkout retry returns one receipt; changed data with same key is rejected', async () => {
  const f = fixture(); const body = f.payload();
  const first = await f.request('/api/orders', { method: 'POST', body });
  const second = await f.request('/api/orders', { method: 'POST', body });
  assert.equal(second.status, 200);
  assert.equal(first.data.orderNumber, second.data.orderNumber);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM orders').get().count, 1);
  const changed = await f.request('/api/orders', { method: 'POST', body: { ...body, customer: { ...body.customer, name: 'Another customer' } } });
  assert.equal(changed.status, 409);
});

test('order endpoints reject CSRF, invalid quantity, unknown artwork and missing phone', async () => {
  const f = fixture();
  assert.equal((await f.request('/api/orders', { method: 'POST', body: f.payload(), sameOrigin: false })).status, 403);
  assert.equal((await f.request('/api/orders', { method: 'POST', body: f.payload({ items: [{ artworkId: artId, optionId: 'copyright', quantity: 2 }] }) })).status, 400);
  assert.equal((await f.request('/api/orders', { method: 'POST', body: f.payload({ items: [{ artworkId: 'missing', optionId: 'high-resolution', quantity: 1 }] }) })).status, 400);
  assert.equal((await f.request('/api/orders', { method: 'POST', body: f.payload({ customer: { name: 'Nguyễn An' } }) })).status, 400);
});

test('framed print requires delivery address and shipping stays unquoted', async () => {
  const f = fixture(); const body = f.payload({ items: [{ artworkId: artId, optionId: 'framed-print', quantity: 2 }] });
  assert.equal((await f.request('/api/orders', { method: 'POST', body })).status, 400);
  body.customer.address = '273 Điện Biên Phủ, Huế';
  const result = await f.request('/api/orders', { method: 'POST', body });
  assert.equal(result.status, 201);
  assert.equal(result.data.subtotalCents, 1400);
  assert.equal(result.data.shippingCents, null);
});

test('copyright option requires explicit acknowledgement', async () => {
  const f = fixture(); const body = f.payload({ items: [{ artworkId: artId, optionId: 'copyright', quantity: 1 }] });
  assert.equal((await f.request('/api/orders', { method: 'POST', body })).status, 400);
  body.rightsAccepted = true;
  assert.equal((await f.request('/api/orders', { method: 'POST', body })).data.subtotalCents, 1000);
});

test('admin list and update reject anonymous and other signed-in accounts', async () => {
  const f = fixture();
  assert.equal((await f.request('/api/admin/orders')).status, 401);
  assert.equal((await f.request('/api/admin/orders', { headers: { ...owner, 'oai-authenticated-user-email': 'stranger@example.com' } })).status, 403);
  assert.equal((await f.request('/api/session', { headers: owner })).data.isAdmin, true);
  assert.equal((await f.request('/api/session')).data.isAdmin, false);
});

test('admin can search, quote shipping, update payment and status with audit and conflict protection', async () => {
  const f = fixture();
  await f.request('/api/orders', { method: 'POST', body: f.payload({ customer: { name: 'Khách Huế', phone: '0901234567', address: '273 Điện Biên Phủ, Huế' }, items: [{ artworkId: artId, optionId: 'framed-print', quantity: 2 }] }) });
  const list = await f.request('/api/admin/orders?q=090123&status=new', { headers: owner });
  assert.equal(list.status, 200); assert.equal(list.data.total, 1);
  let order = list.data.orders[0];
  assert.equal(order.totalCents, null);
  const body = { version: order.version, status: 'confirmed', paymentStatus: 'unpaid', shippingCents: 250, adminNote: 'Đã gọi khách' };
  const updated = await f.request(`/api/admin/orders/${order.id}`, { method: 'PATCH', headers: owner, body });
  assert.equal(updated.status, 200); assert.equal(updated.data.totalCents, 1650); assert.equal(updated.data.version, 2);
  assert.equal(updated.data.history.length, 2); assert.equal(updated.data.adminNote, 'Đã gọi khách');
  assert.equal((await f.request(`/api/admin/orders/${order.id}`, { method: 'PATCH', headers: owner, body })).status, 409);
  body.version = 2; body.status = 'completed';
  assert.equal((await f.request(`/api/admin/orders/${order.id}`, { method: 'PATCH', headers: owner, body })).status, 400);
  body.paymentStatus = 'paid';
  assert.equal((await f.request(`/api/admin/orders/${order.id}`, { method: 'PATCH', headers: owner, body })).status, 200);
  const final = await f.request('/api/admin/orders?payment=paid', { headers: owner });
  assert.equal(final.data.stats.paidCents, 1650);
  assert.equal(final.data.orders[0].status, 'completed');
});

test('rate limiting stops repeated new orders but permits idempotent retry', async () => {
  const f = fixture(); let firstBody; let firstReceipt;
  for (let index = 0; index < 10; index++) {
    const body = f.payload(); const result = await f.request('/api/orders', { method: 'POST', body });
    assert.equal(result.status, 201);
    if (index === 0) { firstBody = body; firstReceipt = result.data; }
  }
  assert.equal((await f.request('/api/orders', { method: 'POST', body: f.payload() })).status, 429);
  assert.equal((await f.request('/api/orders', { method: 'POST', body: firstBody })).data.orderNumber, firstReceipt.orderNumber);
});

test('admin route serves the app, and unknown API never falls back to HTML', async () => {
  const f = fixture();
  assert.equal((await f.request('/admin')).data, 'Storefront');
  assert.equal((await f.request('/api/missing')).status, 404);
});


test('admin keeps its URL when the asset service canonicalizes /index.html', async () => {
  const f = fixture();
  const fetchedPaths = [];
  f.env.ASSETS.fetch = async request => {
    const path = new URL(request.url).pathname;
    fetchedPaths.push(path);
    return path === '/index.html'
      ? Response.redirect(origin + '/', 307)
      : new Response('<div id="root"></div>', { headers: { 'Content-Type': 'text/html' } });
  };
  for (const path of ['/admin', '/admin/']) {
    const response = await worker.fetch(new Request(origin + path), f.env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Location'), null);
    assert.match(await response.text(), /id="root"/);
  }
  assert.deepEqual(fetchedPaths, ['/', '/']);
});

test('submission stores a private image once and permits admin review only', async () => {
  const f=fixture();
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvhoAAAAASUVORK5CYII=','base64');
  const metadata={submissionKey:crypto.randomUUID(),title:'Huế trong tôi',titleEn:'My Hue',titleFr:'Mon Hué',authorName:'Tác giả An',authorPhone:'0901234567',authorEmail:'',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'};
  const upload=async(bytes=png)=>{
    const form=new FormData();form.append('image',new File([bytes],'photo.png',{type:'image/png'}));addPreviews(form);form.append('metadata',JSON.stringify(metadata));
    return worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:form}),f.env);
  };
  const response=await upload();assert.equal(response.status,201);const first=await response.json();assert.match(first.reference,/^DHT-ART-/);
  const retry=await upload();assert.equal(retry.status,200);assert.equal((await retry.json()).reference,first.reference);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,1);
  assert.equal((await f.request('/api/admin/submissions')).status,401);
  const listed=await f.request('/api/admin/submissions',{headers:owner});assert.equal(listed.status,200);assert.equal(listed.data.submissions[0].titleFr,'Mon Hué');
  const submission=listed.data.submissions[0];
  assert.equal((await f.request(submission.imageUrl)).status,401);
  const image=await worker.fetch(new Request(origin+submission.imageUrl.replace('/image','/original'),{headers:owner}),f.env);assert.equal(image.status,200);assert.equal(image.headers.get('Content-Type'),'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  const patch={method:'PATCH',headers:owner,body:{status:'reviewing',version:1,adminNote:'Đã xem ảnh'}};
  const updated=await f.request('/api/admin/submissions/'+submission.id,patch);assert.equal(updated.status,200);assert.equal(updated.data.status,'reviewing');
  assert.equal((await f.request('/api/admin/submissions/'+submission.id,patch)).status,409);
});

test('submission rejects disguised SVG, missing rights confirmation and cross-origin writes', async()=>{
  const f=fixture();
  const form=new FormData();form.append('image',new File(['<svg onload="alert(1)"></svg>'],'photo.png',{type:'image/png'}));addPreviews(form);form.append('metadata',JSON.stringify({submissionKey:crypto.randomUUID(),title:'Huế',authorName:'Tác giả',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'}));
  assert.equal((await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:form}),f.env)).status,400);
  assert.equal((await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',body:form}),f.env)).status,403);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,0);
});

test('curator recommendations are localized, use valid artwork IDs and current print size',async()=>{
  const f=fixture();
  for(const language of ['vi','en','fr']){
    const result=await f.request('/api/curator',{method:'POST',body:{language,query:'calm river, mist and water'}});
    assert.equal(result.status,200);assert.equal(result.data.mode,'catalog');assert.ok(result.data.recommendations.length>=2);
    assert.ok(result.data.recommendations.every(item=>item.recommendedSize==='40 × 60 cm'&&typeof item.artworkId==='string'));
    assert.match(result.data.curatorNote,language==='vi'?/mô tả/:language==='en'?/description/:/description/);
  }
});

test('AI provider results use known catalog IDs, remove duplicates and stay within current sizes',async()=>{
  const f=fixture();f.env.GEMINI_API_KEY='test-key-not-real';const originalFetch=globalThis.fetch;
  try{
    globalThis.fetch=async(url,init)=>{
      assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
      assert.equal(init.headers['x-goog-api-key'],'test-key-not-real');
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({curatorNote:'A tailored selection.',recommendations:[{artworkId:artId,reason:'Light and architecture',recommendedSize:'100 × 200 cm'},{artworkId:artId,reason:'Duplicate'},{artworkId:'invented-id',reason:'Invalid'}]})}]}}]});
    };
    const result=await f.request('/api/curator',{method:'POST',body:{language:'en',query:'A quiet imperial living room'}});
    assert.equal(result.data.mode,'ai');assert.equal(result.data.recommendations.length,1);
    assert.equal(result.data.recommendations[0].artworkId,artId);assert.equal(result.data.recommendations[0].recommendedSize,'40 × 60 cm');
  }finally{globalThis.fetch=originalFetch;}
});

test('AI provider failure transparently falls back to collection recommendations',async()=>{
  const f=fixture();f.env.GEMINI_API_KEY='test-key-not-real';const originalFetch=globalThis.fetch;
  try{
    globalThis.fetch=async()=>new Response('Unavailable',{status:503});
    const result=await f.request('/api/curator',{method:'POST',body:{language:'fr',query:'Une chambre calme'}});
    assert.equal(result.status,200);assert.equal(result.data.mode,'catalog');
    assert.ok(result.data.recommendations.length>=2);
  }finally{globalThis.fetch=originalFetch;}
});

test('owner identity alone cannot access management without the password session',async()=>{
  const f=fixture();
  const session=await f.request('/api/session',{headers:ownerIdentity});
  assert.equal(session.data.ownerAuthenticated,true);assert.equal(session.data.isAdmin,false);
  assert.equal((await f.request('/api/admin/orders',{headers:ownerIdentity})).status,403);
  assert.equal((await f.request('/api/admin/submissions',{headers:ownerIdentity})).status,403);
});

test('password login sets a private cookie; logout revokes the database session',async()=>{
  const f=fixture();
  const login=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'test-owner',password:TEST_PASSWORD}});
  assert.equal(login.status,200);
  const setCookie=login.headers.get('Set-Cookie');
  assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);assert.match(setCookie,/Partitioned/);assert.match(setCookie,/Max-Age=28800/);
  const cookie=setCookie.split(';')[0];const token=cookie.split('=')[1];
  const saved=f.sqlite.prepare('SELECT token_hash FROM admin_sessions WHERE token_hash=?').get(createHash('sha256').update(token).digest('hex'));
  assert.ok(saved);assert.notEqual(saved.token_hash,token);
  const headers={...ownerIdentity,Cookie:cookie};
  assert.equal((await f.request('/api/session',{headers})).data.isAdmin,true);
  assert.equal((await f.request('/api/admin/orders',{headers})).status,200);
  const logout=await f.request('/api/admin-auth/logout',{method:'POST',headers});
  assert.equal(logout.status,200);assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/);
  assert.equal((await f.request('/api/session',{headers})).data.isAdmin,false);
  assert.equal((await f.request('/api/admin/orders',{headers})).status,403);
});

test('wrong credentials are rejected and persistent attempt limits block repeated guessing',async()=>{
  const f=fixture();
  for(let index=0;index<5;index++){
    const result=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:index%2?'wrong-user':'test-owner',password:'wrong-password'}});
    assert.equal(result.status,401);assert.equal(result.data.error,'Tên đăng nhập hoặc mật khẩu không đúng.');
  }
  const blocked=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'test-owner',password:TEST_PASSWORD}});
  assert.equal(blocked.status,429);
});

test('login rejects other accounts, anonymous users, cross-origin and forged cookies',async()=>{
  const f=fixture();const body={username:'test-owner',password:TEST_PASSWORD};
  assert.equal((await f.request('/api/admin-auth/login',{method:'POST',body})).status,401);
  assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:{...ownerIdentity,'oai-authenticated-user-email':'stranger@example.com'},body})).status,403);
  assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body,sameOrigin:false})).status,403);
  assert.equal((await f.request('/api/session',{headers:{...ownerIdentity,Cookie:'__Host-hueart_admin='+'aa'.repeat(32)}})).data.isAdmin,false);
});

test('expired, rotated-password and unconfigured sessions fail closed',async()=>{
  const f=fixture();
  f.sqlite.prepare('UPDATE admin_sessions SET expires_at=0').run();
  assert.equal((await f.request('/api/session',{headers:owner})).data.isAdmin,false);
  f.sqlite.prepare('UPDATE admin_sessions SET expires_at=?').run(Math.floor(Date.now()/1000)+3600);
  f.env.ADMIN_PASSWORD_HASH=TEST_HASH+'changed';
  assert.equal((await f.request('/api/session',{headers:owner})).data.isAdmin,false);
  f.env.ADMIN_PASSWORD_HASH='';
  assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'test-owner',password:TEST_PASSWORD}})).status,503);
});

test('accepting a submitted photo publishes it, enables all purchase options and withdrawal revokes access',async()=>{
  const f=fixture();
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvhoAAAAASUVORK5CYII=','base64');
  const form=new FormData();
  form.append('image',new File([png],'new-art.png',{type:'image/png'}));
  addPreviews(form);form.append('metadata',JSON.stringify({submissionKey:crypto.randomUUID(),title:'Tác phẩm đã duyệt',titleEn:'Approved artwork',titleFr:'Œuvre acceptée',authorName:'Nguyễn An',authorPhone:'0901234567',authorEmail:'private@example.com',location:'Huế',story:'Câu chuyện tác phẩm',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'}));
  const submitted=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:form}),f.env);assert.equal(submitted.status,201);
  const id=f.sqlite.prepare('SELECT id FROM artwork_submissions').get().id;
  const artworkId='submission-'+id;
  assert.equal((await f.request('/api/catalog')).data.artworks.some(art=>art.id===artworkId),false);
  assert.equal((await f.request(`/api/catalog/${id}/preview`)).status,404);
  const body=f.payload({items:[{artworkId,optionId:'high-resolution',quantity:1}]});
  assert.equal((await f.request('/api/orders',{method:'POST',body})).status,400);
  const accepted=await f.request('/api/admin/submissions/'+id,{method:'PATCH',headers:owner,body:{status:'accepted',version:1,adminNote:'Private admin note'}});assert.equal(accepted.status,200);
  const catalog=await f.request('/api/catalog');
  const art=catalog.data.artworks.find(art=>art.id===artworkId);
  assert.equal(art.titles.vi,'Tác phẩm đã duyệt');assert.equal(art.titles.en,'Approved artwork');assert.equal(art.titles.fr,'Œuvre acceptée');
  assert.equal(art.photographer,'Nguyễn An');assert.equal(art.imageUrl,`/api/catalog/${id}/preview`);
  const library=(await f.request('/api/admin/catalog?q='+encodeURIComponent('Tác phẩm đã duyệt'),{headers:owner})).data;
  assert.equal(library.total,1);assert.equal(library.items[0].artwork.id,artworkId);
  const serialized=JSON.stringify(catalog.data);
  assert.doesNotMatch(serialized,/private@example.com|0901234567|Private admin note|object_key|password_hash/);
  const image=await worker.fetch(new Request(origin+art.imageUrl),f.env);assert.equal(image.status,200);assert.equal(image.headers.get('Cache-Control'),'no-store');
  assert.notDeepEqual(Buffer.from(await image.arrayBuffer()),previewJpeg);
  const advice=await f.request('/api/curator',{method:'POST',body:{language:'en',query:'A photograph for my room'}});
  const recommendation=advice.data.recommendations.find(rec=>rec.artworkId===artworkId);
  assert.ok(recommendation);assert.equal(recommendation.artwork.titles.en,'Approved artwork');
  const ordered=await f.request('/api/orders',{method:'POST',body:f.payload({customer:{name:'Người mua',phone:'0907654321',address:'273 Điện Biên Phủ, Huế'},rightsAccepted:true,items:['copyright','high-resolution','framed-print'].map(optionId=>({artworkId,optionId,quantity:1,unitPriceCents:1}))})});
  assert.equal(ordered.status,201);assert.equal(ordered.data.subtotalCents,2200);assert.equal(ordered.data.shippingCents,null);
  const withdrawn=await f.request('/api/admin/submissions/'+id,{method:'PATCH',headers:owner,body:{status:'rejected',version:2,adminNote:'Withdrawn'}});assert.equal(withdrawn.status,200);
  assert.equal((await f.request('/api/catalog')).data.artworks.some(art=>art.id===artworkId),false);
  assert.equal((await f.request(`/api/catalog/${id}/preview`)).status,404);
  assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({items:[{artworkId,optionId:'high-resolution',quantity:1}]})})).status,400);
  const saved=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];
  assert.equal(saved.items[0].title,'Tác phẩm đã duyệt');assert.equal(saved.items.length,3);
});

test('admin photo library lists every public artwork, paginates and rejects anonymous writes',async()=>{
 const f=fixture();
 assert.equal((await f.request('/api/admin/catalog')).status,401);
 const publicIds=(await f.request('/api/catalog')).data.artworks.map(a=>a.id).sort();
 const library=await f.request('/api/admin/catalog',{headers:owner});
 assert.equal(library.status,200);assert.equal(library.data.stats.visible,publicIds.length);assert.equal(library.data.items.length,12);
 const second=await f.request('/api/admin/catalog?page=2',{headers:owner});
 assert.deepEqual([...library.data.items,...second.data.items].map(i=>i.artwork.id).sort(),publicIds);
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',body:{action:'trash',version:0}})).status,401);
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,sameOrigin:false,body:{action:'trash',version:0}})).status,403);
 assert.equal((await f.request('/api/admin/catalog?state=invalid',{headers:owner})).status,400);
});

test('admin and sub-admin can price originals, another author submission and admin uploads through one catalogue endpoint',async()=>{
 const f=await subAdminFixture(),base='/api/admin/catalog/';
 const changed=await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:TEST_PASSWORD,newPassword:'native-pricing-test-password'}});
 assert.equal(changed.status,200);const staff={...ownerIdentity,Cookie:sessionCookie(changed)};
 const prices={copyright:10000,'high-resolution':5000,'framed-print':3000};
 assert.equal((await f.request('/api/admin/catalog',{headers:staff})).data.canEditAllPrices,true);
 const oldOrder=await f.request('/api/orders',{method:'POST',body:f.payload()});assert.equal(oldOrder.status,201);
 const original=(await f.request(base+artId,{headers:owner})).data;
 assert.equal((await f.request(base+artId)).status,401);
 assert.equal((await f.request(base+artId,{method:'PATCH',headers:staff,sameOrigin:false,body:{action:'prices',version:original.version,pricesCents:prices}})).status,403);
 assert.equal((await f.request(base+artId,{method:'PATCH',headers:staff,body:{action:'prices',version:original.version,pricesCents:{...prices,copyright:0}}})).status,400);
 const saved=await f.request(base+artId,{method:'PATCH',headers:staff,body:{action:'prices',version:original.version,pricesCents:prices}});
 assert.equal(saved.status,200);assert.deepEqual(saved.data.pricesCents,prices);
 assert.equal((await f.request(base+artId,{method:'PATCH',headers:owner,body:{action:'prices',version:original.version,pricesCents:prices}})).status,409);
 const entry=(await f.request('/api/admin/catalog?q='+artId,{headers:staff})).data.items[0];
 assert.equal((await f.request(base+artId,{method:'PATCH',headers:owner,body:{...entry.artwork,action:'save',hidden:entry.hidden,version:entry.version}})).status,200);
 const visible=(await f.request('/api/catalog')).data.artworks.find(item=>item.id===artId);assert.deepEqual(visible.pricesCents,prices);assert.equal(visible.basePriceUSD,50);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload()})).data.subtotalCents,5000);
 assert.equal((await f.request('/api/admin/orders?q='+oldOrder.data.orderNumber,{headers:staff})).data.orders[0].subtotalCents,oldOrder.data.subtotalCents);
 const uploaded=await uploadAdmin(f,{submissionKey:crypto.randomUUID(),title:'Ảnh admin khác tải lên',authorName:'Tác giả khác',collection:'imperial-echoes',rightsConfirmed:true,publish:true});
 assert.equal(uploaded.status,201);const adminId=(await uploaded.json()).artworkId;
 const form=uploadForm({submissionKey:crypto.randomUUID(),title:'Ảnh cộng tác của tác giả khác',authorName:'Tác giả khác nữa',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'});
 const sent=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:form}),f.env);assert.equal(sent.status,201);
 const contributor=(await f.request('/api/admin/submissions',{headers:owner})).data.submissions[0];
 assert.equal((await f.request('/api/admin/submissions/'+contributor.id,{method:'PATCH',headers:owner,body:{version:contributor.version,status:'accepted',adminNote:'Giữ nguyên ghi chú'}})).status,200);
 for(const id of [adminId,'submission-'+contributor.id]){
  const latest=(await f.request(base+id,{headers:staff})).data;
  const update=await f.request(base+id,{method:'PATCH',headers:staff,body:{action:'prices',version:latest.version,pricesCents:prices}});
  assert.equal(update.status,200);assert.deepEqual(update.data.pricesCents,prices);
  assert.deepEqual((await f.request('/api/catalog')).data.artworks.find(item=>item.id===id).pricesCents,prices);
  assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({items:[{artworkId:id,optionId:'high-resolution',quantity:1}]})})).data.subtotalCents,5000);
 }
 const after=(await f.request('/api/admin/submissions',{headers:owner})).data.submissions.find(item=>item.id===contributor.id);assert.equal(after.adminNote,'Giữ nguyên ghi chú');assert.equal(after.status,'accepted');assert.deepEqual(after.pricesCents,prices);
});

test('catalogue edits, visibility, trash and restore preserve order snapshots and reject stale updates',async()=>{
 const f=fixture();
 await f.request('/api/orders',{method:'POST',body:f.payload()});
 const old=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];
 const artwork=(await f.request('/api/catalog')).data.artworks.find(a=>a.id===artId);
 const patch={action:'save',version:0,hidden:false,titles:{vi:'Tên ảnh mới',en:'New title',fr:'Nouveau titre'},stories:artwork.stories,locations:artwork.locations,photographer:'New author',collection:artwork.collection};
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:{...patch,titles:{vi:''}}})).status,400);
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:patch})).status,200);
 assert.equal((await f.request('/api/catalog')).data.artworks.find(a=>a.id===artId).titles.en,'New title');
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:patch})).status,409);
 assert.equal((await f.request('/api/admin/orders',{headers:owner})).data.orders[0].items[0].title,old.items[0].title);
 patch.version=1;patch.hidden=true;
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:patch})).status,200);
 assert.equal((await f.request('/api/catalog')).data.artworks.some(a=>a.id===artId),false);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload()})).status,400);
 assert.equal((await f.request('/api/admin/catalog?state=hidden',{headers:owner})).data.total,1);
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:{action:'trash',version:2}})).status,200);
 assert.equal((await f.request('/api/admin/catalog?state=trash',{headers:owner})).data.total,1);
 assert.equal((await f.request('/api/admin/catalog?state=all',{headers:owner})).data.items.some(i=>i.artwork.id===artId),false);
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:{action:'restore',version:3}})).status,200);
 assert.equal((await f.request('/api/admin/catalog?state=hidden',{headers:owner})).data.total,1);
 patch.version=4;patch.hidden=false;
 assert.equal((await f.request('/api/admin/catalog/'+artId,{method:'PATCH',headers:owner,body:patch})).status,200);
 assert.equal((await f.request('/api/catalog')).data.artworks.find(a=>a.id===artId).titles.vi,'Tên ảnh mới');
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload()})).status,201);
});

const bankFixture={bankName:'MB Bank test',bankBin:'970422',accountNumber:'0000000123456',accountName:'TEST ONLY'};
async function enableBank(f){return f.request('/api/admin/payment-settings',{method:'PATCH',headers:owner,body:{version:0,exchangeRate:26000,transferEnabled:true,codEnabled:true,bank:bankFixture}});}

test('payment settings require admin, validate bank details and preserve order rate snapshots',async()=>{
 const f=fixture();
 assert.equal((await f.request('/api/payment-settings')).data.exchangeRate,26000);
 assert.equal((await f.request('/api/admin/payment-settings')).status,401);
 assert.equal((await f.request('/api/admin/payment-settings',{method:'PATCH',headers:owner,body:{version:0,exchangeRate:26000,transferEnabled:true,codEnabled:true,bank:{}}})).status,400);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:'vietqr'})})).status,400);
 assert.equal((await enableBank(f)).status,200);
 const first=await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:'vietqr',exchangeRate:1,paymentStatus:'paid'})});
 assert.equal(first.data.expectedAmountVnd,130000);assert.equal(first.data.paymentStatus,'unpaid');assert.equal(first.data.receivedAmountVnd,0);assert.ok(first.data.qrPayload.includes('A000000727'));assert.ok(first.data.qrPayload.includes('5406130000'));assert.ok(first.data.qrPayload.includes(first.data.orderNumber));
 const changed={version:1,exchangeRate:30000,transferEnabled:true,codEnabled:true,bank:{...bankFixture,accountNumber:'0000000987654'}};
 assert.equal((await f.request('/api/admin/payment-settings',{method:'PATCH',headers:owner,body:changed})).status,200);
 assert.equal((await f.request('/api/admin/payment-settings',{method:'PATCH',headers:owner,body:changed})).status,409);
 const previous=await f.request('/api/order-payment/'+first.data.orderNumber,{headers:{'X-HueArt-Checkout-Key':first.data.paymentAccessKey}});
 assert.equal(previous.data.expectedAmountVnd,130000);assert.equal(previous.data.bank.accountNumber,bankFixture.accountNumber);
 const next=await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:'transfer'})});assert.equal(next.data.expectedAmountVnd,150000);
});

test('customer payment reports are private, idempotent and never mark an order as paid',async()=>{
 const f=fixture();await enableBank(f);
 const placed=(await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:'vietqr'})})).data;
 const path='/api/order-payment/'+placed.orderNumber,headers={'X-HueArt-Checkout-Key':placed.paymentAccessKey};
 assert.equal((await f.request(path)).status,404);assert.equal((await f.request(path,{headers:{'X-HueArt-Checkout-Key':crypto.randomUUID()}})).status,404);
 assert.doesNotMatch(JSON.stringify((await f.request(path,{headers})).data),/Nguyễn An|0901234567|customer_name|customer_phone/);
 assert.equal((await f.request(path+'/report',{method:'POST',headers,sameOrigin:false,body:{method:'vietqr'}})).status,403);
 const report=await f.request(path+'/report',{method:'POST',headers,body:{method:'vietqr',reference:'TEST-TXN',paymentStatus:'paid',receivedAmountVnd:999999999}});
 assert.equal(report.status,200);assert.equal(report.data.paymentStatus,'reported');assert.equal(report.data.receivedAmountVnd,0);assert.equal(report.data.reportedAmountVnd,130000);assert.equal(report.data.canPay,false);
 assert.equal((await f.request(path+'/report',{method:'POST',headers,body:{method:'vietqr'}})).status,200);
 let order=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];assert.equal(order.version,2);assert.equal(order.paymentReference,'TEST-TXN');assert.equal(order.history.filter(x=>x.action==='payment_reported').length,1);
 const update={version:order.version,status:'confirmed',paymentStatus:'paid',shippingCents:0,receivedAmountVnd:0,rightsConfirmed:false};
 assert.equal((await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:update})).status,400);
 update.receivedAmountVnd=130000;
 assert.equal((await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:update})).status,200);
 const verified=(await f.request(path,{headers})).data;assert.equal(verified.paymentStatus,'paid');assert.equal(verified.receivedAmountVnd,130000);assert.equal(verified.expectedAmountVnd,0);assert.equal(verified.qrPayload,null);
 assert.equal((await f.request(path+'/report',{method:'POST',headers,body:{method:'vietqr'}})).status,400);
 assert.equal((await f.request('/api/admin/orders',{headers:owner})).data.stats.receivedVnd,130000);
});

test('framed prints accept a verified deposit and a separate shipping balance; COD requires a print',async()=>{
 const f=fixture();await enableBank(f);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:'cod'})})).status,400);
 const body=f.payload({paymentMethod:'transfer',items:[{artworkId:artId,optionId:'framed-print',quantity:1}],customer:{name:'Test print',phone:'0901234567',address:'Hue test address'}});
 const placed=(await f.request('/api/orders',{method:'POST',body})).data;
 assert.equal(placed.shippingCents,null);assert.equal(placed.expectedAmountVnd,182000);
 const path='/api/order-payment/'+placed.orderNumber,headers={'X-HueArt-Checkout-Key':placed.paymentAccessKey};
 await f.request(path+'/report',{method:'POST',headers,body:{method:'transfer'}});
 let order=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];
 const deposit=await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:{version:order.version,status:'confirmed',paymentStatus:'partial',shippingCents:null,receivedAmountVnd:182000}});assert.equal(deposit.status,200);
 assert.equal((await f.request(path,{headers})).data.canPay,false);
 order=deposit.data;
 const quoted=await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:{version:order.version,status:'confirmed',paymentStatus:'partial',shippingCents:100,receivedAmountVnd:182000}});assert.equal(quoted.status,200);
 assert.equal((await f.request(path,{headers})).data.expectedAmountVnd,26000);
 assert.equal((await f.request(path+'/report',{method:'POST',headers,body:{method:'transfer'}})).data.reportedAmountVnd,26000);
 order=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];
 assert.equal((await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:{version:order.version,status:'completed',paymentStatus:'paid',shippingCents:100,receivedAmountVnd:208000}})).status,200);
 assert.equal((await f.request('/api/orders',{method:'POST',body:{...body,checkoutKey:crypto.randomUUID(),paymentMethod:'cod'}})).status,201);
});

test('copyright transfer and VietQR show configured bank details immediately while delivery still waits for rights confirmation',async()=>{
 for(const method of ['transfer','vietqr']){
  const f=fixture();await enableBank(f);f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
  const result=await f.request('/api/orders',{method:'POST',body:f.payload({paymentMethod:method,rightsAccepted:true,items:[{artworkId:artId,optionId:'copyright',quantity:1}]})});assert.equal(result.status,201);
  const placed=result.data;assert.equal(placed.awaitingRights,true);assert.equal(placed.canPay,true);assert.deepEqual(placed.bank,bankFixture);assert.equal(placed.expectedAmountVnd,260000);assert.ok(placed.qrPayload.includes(bankFixture.bankBin));assert.ok(placed.qrPayload.includes(bankFixture.accountNumber));assert.ok(placed.qrPayload.includes('5406260000'));assert.ok(placed.qrPayload.includes(placed.orderNumber));
  const headers={'X-HueArt-Checkout-Key':placed.paymentAccessKey},path='/api/order-payment/'+placed.orderNumber;
  const reported=await f.request(path+'/report',{method:'POST',headers,body:{method,reference:'TEST-ONLY'}});assert.equal(reported.status,200);assert.equal(reported.data.paymentStatus,'reported');assert.equal(reported.data.receivedAmountVnd,0);assert.equal(reported.data.canPay,false);assert.equal(reported.data.qrPayload,null);assert.deepEqual(reported.data.bank,bankFixture);
  let order=(await f.request('/api/admin/orders',{headers:owner})).data.orders[0];
  const paid=await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:{version:order.version,status:'confirmed',paymentStatus:'paid',shippingCents:0,receivedAmountVnd:260000,rightsConfirmed:false}});assert.equal(paid.status,200);
  const receipt=(await f.request(path,{headers})).data;assert.equal(receipt.expectedAmountVnd,0);assert.deepEqual(receipt.bank,bankFixture);assert.equal(receipt.qrPayload,null);
  const waiting=await f.request('/api/order-downloads/'+placed.orderNumber,{headers});assert.equal(waiting.status,200);assert.equal(waiting.data.files.length,0);
  order=paid.data;assert.equal((await f.request('/api/admin/orders/'+order.id,{method:'PATCH',headers:owner,body:{version:order.version,status:'confirmed',paymentStatus:'paid',shippingCents:0,receivedAmountVnd:260000,rightsConfirmed:true}})).status,200);
  assert.equal((await f.request('/api/order-downloads/'+placed.orderNumber,{headers})).data.files.length,1);
 }
});

test('chat settings require admin, validate destinations, normalize links and hide disabled drafts',async()=>{
 const f=fixture();
 const defaults=(await f.request('/api/contact-settings')).data;assert.equal(defaults.zaloEnabled,false);assert.equal(defaults.messengerEnabled,false);
 assert.equal((await f.request('/api/admin/contact-settings')).status,401);
 const body={version:0,zaloEnabled:true,zaloPhone:'+84 901 234 567',messengerEnabled:true,messengerUrl:'https://www.facebook.com/fixture.page?ref=test'};
 assert.equal((await f.request('/api/admin/contact-settings',{method:'PATCH',body})).status,401);
 assert.equal((await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,sameOrigin:false,body})).status,403);
 for(const messengerUrl of ['javascript:alert(1)','https://example.com/chat','https://facebook.com.evil.example/page','https://user:pass@facebook.com/page','http://m.me/page']){
  assert.equal((await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body:{...body,messengerUrl}})).status,400);
 }
 assert.equal((await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body:{...body,zaloPhone:'123'}})).status,400);
 const result=await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body});assert.equal(result.status,200);assert.equal(result.data.zaloPhone,'0901234567');assert.equal(result.data.messengerUrl,'https://m.me/fixture.page');
 assert.equal((await f.request('/api/contact-settings')).data.messengerUrl,'https://m.me/fixture.page');
 assert.equal((await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body})).status,409);
 const disabled=await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body:{...result.data,zaloEnabled:false,messengerEnabled:false}});assert.equal(disabled.status,200);
 const publicState=(await f.request('/api/contact-settings')).data;assert.equal(publicState.zaloPhone,'');assert.equal(publicState.messengerUrl,'');
 assert.equal((await f.request('/api/admin/contact-settings',{headers:owner})).data.zaloPhone,'0901234567');
 const facebookId=await f.request('/api/admin/contact-settings',{method:'PATCH',headers:owner,body:{...disabled.data,messengerEnabled:true,messengerUrl:'https://facebook.com/profile.php?id=1234567890'}});assert.equal(facebookId.data.messengerUrl,'https://m.me/1234567890');
});

const adminUploadPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvhoAAAAASUVORK5CYII=','base64');
function uploadForm(metadata,bytes=adminUploadPng){const form=new FormData();form.append('image',new File([bytes],'admin-photo.png',{type:'image/png'}));addPreviews(form);form.append('metadata',JSON.stringify(metadata));return form;}
async function uploadAdmin(f,metadata,headers=owner,originHeader=origin,bytes=adminUploadPng){return worker.fetch(new Request(origin+'/api/admin/artworks',{method:'POST',headers:{Origin:originHeader,...headers},body:uploadForm(metadata,bytes)}),f.env);}

test('admin can add and immediately sell a photo without submitting a contact phone; retries create only one record',async()=>{
 const f=fixture(),metadata={submissionKey:crypto.randomUUID(),title:'Ảnh admin mới',titleEn:'Admin photo',titleFr:'Photo admin',authorName:'Đặng Huy Trứ',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',publish:true};
 assert.equal((await uploadAdmin(f,metadata,{})).status,401);
 assert.equal((await uploadAdmin(f,metadata,ownerIdentity)).status,403);
 assert.equal((await uploadAdmin(f,metadata,owner,'https://other.example')).status,403);
 const saved=await uploadAdmin(f,metadata);assert.equal(saved.status,201);const receipt=await saved.json();assert.match(receipt.artworkId,/^submission-/);
 const retry=await uploadAdmin(f,metadata);assert.equal(retry.status,200);assert.equal((await retry.json()).artworkId,receipt.artworkId);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,1);
 const row=f.sqlite.prepare('SELECT * FROM artwork_submissions').get();assert.equal(row.status,'accepted');assert.equal(row.author_phone,'');
 const publicArt=(await f.request('/api/catalog')).data.artworks.find(art=>art.id===receipt.artworkId);assert.equal(publicArt.titles.vi,metadata.title);assert.equal(publicArt.titles.en,metadata.titleEn);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({items:[{artworkId:receipt.artworkId,optionId:'high-resolution',quantity:1}]})})).status,201);
 assert.equal((await uploadAdmin(f,{...metadata,title:'Changed retry'})).status,409);
});

test('admin can save a photo hidden from both the public catalogue and image endpoint',async()=>{
 const f=fixture(),metadata={submissionKey:crypto.randomUUID(),title:'Ảnh admin lưu ẩn',authorName:'Đặng Huy Trứ',collection:'perfume-river',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',publish:false};
 const saved=await uploadAdmin(f,metadata);assert.equal(saved.status,201);const receipt=await saved.json();
 assert.equal((await f.request('/api/catalog')).data.artworks.some(art=>art.id===receipt.artworkId),false);
 assert.equal((await f.request('/api/catalog/'+receipt.artworkId.slice(11)+'/preview')).status,404);
 const library=(await f.request('/api/admin/catalog?state=hidden',{headers:owner})).data;const entry=library.items.find(item=>item.artwork.id===receipt.artworkId);assert.ok(entry);assert.equal(entry.hidden,true);
 assert.equal((await f.request('/api/orders',{method:'POST',body:f.payload({items:[{artworkId:receipt.artworkId,optionId:'high-resolution',quantity:1}]})})).status,400);
 assert.equal((await f.request('/api/admin/catalog/'+receipt.artworkId,{method:'PATCH',headers:owner,body:{...entry.artwork,version:entry.version,action:'save',hidden:false}})).status,200);
 assert.equal((await f.request('/api/catalog')).data.artworks.some(art=>art.id===receipt.artworkId),true);
});

test('direct library upload rejects invalid files and public contributions cannot forge admin publication',async()=>{
 const f=fixture(),metadata={submissionKey:crypto.randomUUID(),title:'Ảnh thử',authorName:'Đặng Huy Trứ',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',publish:true};
 assert.equal((await uploadAdmin(f,metadata,owner,origin,Buffer.from('<svg>not a photo</svg>'))).status,400);
 assert.equal((await uploadAdmin(f,{...metadata,publish:'yes'})).status,400);
 assert.equal((await uploadAdmin(f,{...metadata,rightsConfirmed:false})).status,400);
 const forged=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm({...metadata,authorPhone:'0901234567',adminUpload:true,status:'accepted'})}),f.env);assert.equal(forged.status,201);
 assert.equal(f.sqlite.prepare('SELECT status FROM artwork_submissions').get().status,'pending');
});

test('a committed upload keeps its original image if the database write response is lost',async()=>{
 const f=fixture(),prepare=f.env.DB.prepare.bind(f.env.DB);
 f.env.DB.prepare=sql=>{const statement=prepare(sql);if(sql.startsWith('INSERT INTO artwork_submissions')){const run=statement.run.bind(statement);statement.run=async()=>{await run();throw new Error('Simulated lost database response');};}return statement;};
 const response=await uploadAdmin(f,{submissionKey:crypto.randomUUID(),title:'Ảnh giữ nguyên',authorName:'Test owner',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',publish:true});assert.equal(response.status,200);const saved=await response.json();
 const image=await worker.fetch(new Request(origin+'/api/admin/submissions/'+saved.artworkId.slice(11)+'/original', {headers:owner}),f.env);assert.equal(image.status,200);assert.deepEqual(Buffer.from(await image.arrayBuffer()),adminUploadPng);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,1);
});

test('contributors must accept the current 30% management revenue terms and cannot forge the recorded percentages',async()=>{
 const f=fixture(),base={submissionKey:crypto.randomUUID(),title:'Ảnh cộng tác',authorName:'Test photographer',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true};
 const submit=data=>worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm(data)}),f.env);
 assert.equal((await submit(base)).status,400);
 assert.equal((await submit({...base,revenueTermsAccepted:true,revenueTermsVersion:'old'})).status,409);
 const before=Date.now();const saved=await submit({...base,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',revenueTerms:{totalFeePercent:0,photographerPercent:100,acceptedAt:'1900-01-01'}});assert.equal(saved.status,201);
 const row=f.sqlite.prepare('SELECT * FROM artwork_submissions').get(),terms=JSON.parse(row.revenue_terms_json);assert.equal(row.submission_origin,'contributor');assert.equal(terms.totalFeePercent,30);assert.equal(terms.associationFundPercent,0);assert.equal(terms.administrationPercent,30);assert.equal(terms.photographerPercent,70);assert.ok(new Date(terms.acceptedAt).getTime()>=before);
 const reviewed=(await f.request('/api/admin/submissions',{headers:owner})).data.submissions[0];assert.equal(reviewed.revenueTerms.totalFeePercent,30);
 const direct=await uploadAdmin(f,{submissionKey:crypto.randomUUID(),title:'Ảnh riêng admin',authorName:'Owner',collection:'imperial-echoes',rightsConfirmed:true,publish:true});assert.equal(direct.status,201);
 const own=f.sqlite.prepare("SELECT * FROM artwork_submissions WHERE submission_origin = 'admin'").get();assert.equal(own.revenue_terms_json,'{}');assert.equal((await f.request('/api/admin/submissions',{headers:owner})).data.submissions.length,1);
});

test('site statistics persist each session once and count only paid non-cancelled photo quantities', async () => {
  const f=fixture();
  assert.deepEqual((await f.request('/api/site-stats')).data,{visits:1000000,sold:1000,contributions:100});
  const sessionId=crypto.randomUUID();
  const visit=()=>f.request('/api/site-stats',{method:'POST',body:{sessionId}});
  assert.equal((await visit()).data.visits,1000001);
  assert.equal((await visit()).data.visits,1000001);
  assert.equal((await f.request('/api/site-stats',{method:'POST',body:{sessionId:'invalid'}})).status,400);
  assert.equal((await f.request('/api/site-stats',{method:'POST',body:{sessionId:crypto.randomUUID()},sameOrigin:false})).status,403);
  const first=await f.request('/api/orders',{method:'POST',body:f.payload({customer:{name:'Nguyễn An',phone:'0901234567',address:'273 Điện Biên Phủ, Huế'},items:[{artworkId:artId,optionId:'framed-print',quantity:3}]})});
  assert.equal(first.status,201);
  assert.equal((await f.request('/api/site-stats')).data.sold,1000);
  f.sqlite.prepare("UPDATE orders SET payment_status='paid'").run();
  assert.equal((await f.request('/api/site-stats')).data.sold,1003);
  f.sqlite.prepare("UPDATE orders SET status='cancelled'").run();
  assert.equal((await f.request('/api/site-stats')).data.sold,1000);
  assert.equal((await f.request('/api/site-stats')).data.visits,1000001);
});

test('Zalo bot settings are admin-only, encrypted, masked and validated before enabling',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
 const path='/api/admin/zalo-notifications',token='123456:test-token-local-only';
 assert.equal((await f.request(path)).status,401);
 assert.equal((await f.request(path,{headers:owner})).data.tokenConfigured,false);
 assert.equal((await f.request(path,{method:'PATCH',headers:owner,body:{enabled:true,chatId:'',version:0}})).status,400);
 const saved=await f.request(path,{method:'PATCH',headers:owner,body:{enabled:true,chatId:'admin-chat',token,version:0}});
 assert.equal(saved.status,200);assert.equal(saved.data.tokenConfigured,true);assert.equal(JSON.stringify(saved.data).includes(token),false);
 const row=f.sqlite.prepare("SELECT value_json FROM shop_settings WHERE key='zalo_notifications'").get();assert.equal(row.value_json.includes(token),false);
 assert.equal(JSON.stringify((await f.request(path,{headers:owner})).data).includes('secret'),false);
 assert.equal(JSON.stringify((await f.request('/api/contact-settings')).data).includes('token'),false);
 assert.equal((await f.request(path,{method:'PATCH',headers:owner,body:{enabled:false,chatId:'admin-chat',version:0}})).status,409);
 assert.equal((await f.request(path,{method:'PATCH',headers:owner,sameOrigin:false,body:{enabled:false,chatId:'admin-chat',version:1}})).status,403);
});

test('saved orders send full details to configured Zalo admin once; failed delivery preserves the order and supports retry',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
 const token='123456:test-token-local-only',path='/api/admin/zalo-notifications';
 await f.request(path,{method:'PATCH',headers:owner,body:{enabled:true,chatId:'admin-chat',token,version:0}});
 const originalFetch=globalThis.fetch,messages=[];let fail=false;
 globalThis.fetch=async(url,init)=>{
  assert.equal(url,`https://bot-api.zaloplatforms.com/bot${token}/sendMessage`);
  if(fail)throw new Error('Connection failed '+token);
  const body=JSON.parse(init.body);assert.equal(body.chat_id,'admin-chat');assert.ok(body.text.length<=2000);messages.push(body.text);
  return Response.json({ok:true,result:{message_id:'local-test-only'}});
 };
 try{
  const body=f.payload({customer:{name:'Khách Nguyễn An',phone:'0901234567',email:'test@example.com',address:'',note:'Liên hệ sau 18h'}});
  const saved=await f.request('/api/orders',{method:'POST',body});assert.equal(saved.status,201);assert.equal(messages.length,1);
  for(const detail of [saved.data.orderNumber,'Khách Nguyễn An','0901234567','test@example.com','5 USD','130.000 VND','Liên hệ sau 18h','Chưa thanh toán'])assert.ok(messages[0].includes(detail),detail);
  await f.request('/api/orders',{method:'POST',body});assert.equal(messages.length,1);
  let logs=(await f.request(path,{headers:owner})).data.deliveries;assert.equal(logs[0].status,'sent');
  fail=true;const failed=await f.request('/api/orders',{method:'POST',body:f.payload()});assert.equal(failed.status,201);
  logs=(await f.request(path,{headers:owner})).data.deliveries;const row=logs.find(item=>item.order_number===failed.data.orderNumber);assert.equal(row.status,'failed');assert.equal(row.last_error.includes(token),false);
  fail=false;assert.equal((await f.request(`${path}/${row.order_id}/retry`,{method:'POST',headers:owner})).status,200);assert.equal(messages.length,2);
  assert.equal((await f.request(`${path}/${row.order_id}/retry`,{method:'POST',headers:owner})).status,409);
  assert.equal((await f.request(`${path}/${row.order_id}/retry`,{method:'POST'})).status,401);
 }finally{globalThis.fetch=originalFetch;}
});

test('collaboration counter includes accepted contributor photos and excludes direct admin uploads',async()=>{
 const f=fixture();
 const metadata={submissionKey:crypto.randomUUID(),title:'Admin image',authorName:'Owner',collection:'imperial-echoes',rightsConfirmed:true,publish:true};
 assert.equal((await uploadAdmin(f,metadata)).status,201);
 assert.equal((await f.request('/api/site-stats')).data.contributions,100);
 const response=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm({...metadata,submissionKey:crypto.randomUUID(),authorPhone:'0901234567',revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'})}),f.env);
 assert.equal(response.status,201);assert.equal((await f.request('/api/site-stats')).data.contributions,100);
 f.sqlite.prepare("UPDATE artwork_submissions SET status='accepted' WHERE submission_origin='contributor'").run();
 assert.equal((await f.request('/api/site-stats')).data.contributions,101);
 f.sqlite.prepare("UPDATE artwork_submissions SET status='rejected' WHERE submission_origin='contributor'").run();
 assert.equal((await f.request('/api/site-stats')).data.contributions,100);
});

test('Zalo keeps every detail of long orders within the API message limit',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
 await f.request('/api/admin/zalo-notifications',{method:'PATCH',headers:owner,body:{enabled:true,chatId:'admin-chat',token:'123456:test-local-token',version:0}});
 const originalFetch=globalThis.fetch,messages=[];
 globalThis.fetch=async(url,init)=>{const body=JSON.parse(init.body);messages.push(body.text);assert.ok(body.text.length<=2000);return Response.json({ok:true,result:{message_id:'local-only'}});};
 try{
  const result=await f.request('/api/orders',{method:'POST',body:f.payload({customer:{name:'Nguyễn An',phone:'0901234567',email:'',address:'Địa chỉ thử nghiệm dài '.repeat(20),note:'Ghi chú thử nghiệm '.repeat(50)}})});
  assert.equal(result.status,201); // Digital orders omit delivery addresses.
  const row=f.sqlite.prepare('SELECT * FROM orders').get();
  f.sqlite.prepare("UPDATE orders SET customer_address=?,customer_note=? WHERE id=?").run('Địa chỉ '.repeat(60),'Ghi chú '.repeat(120),row.id);
  // Resume an unsent long notification through the same admin retry path.
  f.sqlite.prepare("UPDATE order_notifications SET status='pending',next_chunk=0 WHERE order_id=?").run(row.id);messages.length=0;
  assert.equal((await f.request(`/api/admin/zalo-notifications/${row.id}/retry`,{method:'POST',headers:owner})).status,200);
  assert.ok(messages.length>1);assert.ok(messages.join('').includes('Quản lý đơn: https://hue-art2.vercel.app/admin'));
  assert.equal(f.sqlite.prepare('SELECT status FROM order_notifications').get().status,'sent');
 }finally{globalThis.fetch=originalFetch;}
});

test('author proposes three USD prices; approved catalogue and checkout use saved cents and the admin exchange rate',async()=>{
 const f=fixture(),pricesCents={'copyright':2234,'high-resolution':1234,'framed-print':899};
 const metadata={submissionKey:crypto.randomUUID(),title:'Tác phẩm có giá riêng',authorName:'Tác giả thử nghiệm',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',pricesCents};
 const submit=body=>worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm(body)}),f.env);
 const saved=await submit(metadata);assert.equal(saved.status,201);const record=await saved.json();const id=record.id||f.sqlite.prepare('SELECT id FROM artwork_submissions').get().id;
 assert.deepEqual(JSON.parse(f.sqlite.prepare('SELECT pricing_json FROM artwork_submissions').get().pricing_json),pricesCents);
 assert.equal((await f.request('/api/catalog')).data.artworks.some(art=>art.id==='submission-'+id),false);
 const review=(await f.request('/api/admin/submissions',{headers:owner})).data.submissions[0];assert.deepEqual(review.pricesCents,pricesCents);
 assert.equal((await submit({...metadata,pricesCents:{'framed-print':899,'high-resolution':1234,'copyright':2234}})).status,200);
 assert.equal((await submit({...metadata,pricesCents:{...pricesCents,'high-resolution':1500}})).status,409);
 assert.equal((await f.request('/api/admin/submissions/'+id,{method:'PATCH',headers:owner,body:{status:'accepted',version:1,adminNote:'Approved prices'}})).status,200);
 const art=(await f.request('/api/catalog')).data.artworks.find(art=>art.id==='submission-'+id);assert.deepEqual(art.pricesCents,pricesCents);assert.equal(art.basePriceUSD,12.34);
 const body=f.payload({customer:{name:'Khách mua thử',phone:'0901234567',address:'123 Huế'},rightsAccepted:true,items:[{artworkId:art.id,optionId:'copyright',quantity:1,unitPriceCents:1},{artworkId:art.id,optionId:'high-resolution',quantity:1,unitPriceCents:1},{artworkId:art.id,optionId:'framed-print',quantity:3,unitPriceCents:1}]});
 const order=await f.request('/api/orders',{method:'POST',body});assert.equal(order.status,201);assert.equal(order.data.subtotalCents,6165);assert.equal(order.data.expectedAmountVnd,1602900);
 const current=(await f.request('/api/admin/payment-settings',{headers:owner})).data;
 assert.equal((await f.request('/api/admin/payment-settings',{method:'PATCH',headers:owner,body:{...current,exchangeRate:30000}})).status,200);
 const second=await f.request('/api/orders',{method:'POST',body:{...body,checkoutKey:crypto.randomUUID()}});assert.equal(second.status,201);assert.equal(second.data.exchangeRate,30000);assert.equal(second.data.expectedAmountVnd,1849500);
 assert.equal((await f.request('/api/orders',{method:'POST',body})).data.exchangeRate,26000);
});

test('author prices reject incomplete, negative, fractional-cent, excessive and unknown values before storing files',async()=>{
 const f=fixture(),base={title:'Ảnh giá thử',authorName:'Tác giả',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'};
 for(const pricesCents of [[],null,{}, {'high-resolution':1000},{copyright:1000,'high-resolution':0,'framed-print':1000},{copyright:1000,'high-resolution':-1,'framed-print':1000},{copyright:1000,'high-resolution':100.5,'framed-print':1000},{copyright:1000,'high-resolution':1000001,'framed-print':1000},{copyright:1000,'high-resolution':'500','framed-print':1000},{copyright:1000,'high-resolution':500,'framed-print':1000,unknown:1000}]){
  const response=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm({...base,submissionKey:crypto.randomUUID(),pricesCents})}),f.env);assert.equal(response.status,400,JSON.stringify(pricesCents));
 }
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,0);
});

test('admin can save final prices before approval and publish atomically while preserving the author proposal and existing orders',async()=>{
 const f=fixture(),proposed={copyright:1000,'high-resolution':500,'framed-print':700},final={copyright:2000,'high-resolution':1250,'framed-print':900};
 const response=await worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:uploadForm({submissionKey:crypto.randomUUID(),title:'Ảnh admin chốt giá',authorName:'Tác giả thử nghiệm',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3',pricesCents:proposed})}),f.env);assert.equal(response.status,201);
 const id=f.sqlite.prepare('SELECT id FROM artwork_submissions').get().id,path='/api/admin/submissions/'+id;
 const save=(version,status,pricesCents,headers=owner)=>f.request(path,{method:'PATCH',headers,body:{version,status,adminNote:'Giá admin chốt',pricesCents}});
 assert.equal((await save(1,'accepted',final,{})).status,401);
 assert.equal((await save(1,'accepted',{...final,'framed-print':0})).status,400);
 const draft=await save(1,'reviewing',final);assert.equal(draft.status,200);assert.deepEqual(draft.data.pricesCents,final);assert.deepEqual(draft.data.proposedPricesCents,proposed);
 assert.equal((await f.request('/api/catalog')).data.artworks.some(item=>item.id==='submission-'+id),false);
 assert.equal((await save(1,'accepted',final)).status,409);
 const accepted=await save(2,'accepted',final);assert.equal(accepted.status,200);
 assert.deepEqual((await f.request('/api/catalog')).data.artworks.find(item=>item.id==='submission-'+id).pricesCents,final);
 const order=await f.request('/api/orders',{method:'POST',body:f.payload({items:[{artworkId:'submission-'+id,optionId:'high-resolution',quantity:1}]})});assert.equal(order.status,201);assert.equal(order.data.subtotalCents,1250);
 assert.equal((await save(3,'accepted',{...final,'high-resolution':1500})).status,200);
 assert.equal((await f.request('/api/catalog')).data.artworks.find(item=>item.id==='submission-'+id).pricesCents['high-resolution'],1500);
 const stored=f.sqlite.prepare('SELECT * FROM orders WHERE order_number=?').get(order.data.orderNumber);assert.equal(stored.subtotal_cents,1250);assert.equal(JSON.parse(stored.items_json)[0].unitPriceCents,1250);
 const row=f.sqlite.prepare('SELECT pricing_json,admin_pricing_json FROM artwork_submissions').get();assert.deepEqual(JSON.parse(row.pricing_json),proposed);assert.equal(JSON.parse(row.admin_pricing_json)['high-resolution'],1500);
});

test('public catalogue exposes only bounded previews and retired original routes never return bytes',async()=>{
 const f=fixture(),response=await uploadAdmin(f,{submissionKey:crypto.randomUUID(),title:'Ảnh bảo mật',authorName:'Admin',collection:'imperial-echoes',rightsConfirmed:true,publish:true});assert.equal(response.status,201);const id=(await response.json()).artworkId.slice(11);
 const catalog=await f.request('/api/catalog'),serialized=JSON.stringify(catalog.data);assert.doesNotMatch(serialized,/highResUrl|images\/hue|object_key|submissions\/.+original/);
 for(const width of [160,480,960]){const image=await worker.fetch(new Request(origin+`/api/catalog/${id}/preview?w=${width}`),f.env);assert.equal(image.status,200);assert.equal(image.headers.get('Content-Type'),'image/jpeg');assert.notDeepEqual(Buffer.from(await image.arrayBuffer()),previewJpeg);}
 assert.equal((await f.request(`/api/catalog/${id}/preview?w=1440`)).status,400);
 for(const path of [`/api/catalog/${id}/image`,'/images/hue/ngo-mon-meridian.jpg','/images/previews/ngo-mon-meridian-1440.webp','/_vercel/image?url=/images/hue/ngo-mon-meridian.jpg&w=4000&q=100'])assert.equal((await f.request(path)).status,410,path);
 assert.equal((await f.request(`/api/admin/submissions/${id}/original`)).status,401);
 const original=await worker.fetch(new Request(origin+`/api/admin/submissions/${id}/original`,{headers:owner}),f.env);assert.equal(original.status,200);assert.deepEqual(Buffer.from(await original.arrayBuffer()),adminUploadPng);
});

test('digital originals require a paid order and secret checkout key; signed links expire and revoke on cancellation',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
 await f.env.BUCKET.put('catalogue/originals/'+artId,new TextEncoder().encode('PRIVATE ORIGINAL BYTES'));
 const body=f.payload(),saved=await f.request('/api/orders',{method:'POST',body}),path='/api/order-downloads/'+saved.data.orderNumber;
 assert.equal((await f.request(path)).status,404);assert.equal((await f.request(path,{headers:{'X-HueArt-Checkout-Key':crypto.randomUUID()}})).status,404);
 const headers={'X-HueArt-Checkout-Key':body.checkoutKey};assert.equal((await f.request(path,{headers})).status,403);
 f.sqlite.prepare("UPDATE orders SET payment_status='reported'").run();assert.equal((await f.request(path,{headers})).status,403);
 f.sqlite.prepare("UPDATE orders SET payment_status='paid'").run();const links=await f.request(path,{headers});assert.equal(links.status,200);assert.equal(links.data.files.length,1);
 const url=links.data.files[0].url;assert.ok(!url.includes(body.checkoutKey));
 const file=await worker.fetch(new Request(origin+url),f.env);assert.equal(file.status,200);assert.equal(await file.text(),'PRIVATE ORIGINAL BYTES');assert.match(file.headers.get('Content-Disposition'),/^attachment;/);assert.match(file.headers.get('Cache-Control'),/private, no-store/);assert.equal(file.headers.get('Referrer-Policy'),'no-referrer');
 assert.equal((await f.request(url.slice(0,-1)+(url.endsWith('a')?'b':'a'))).status,404);
 const clock=Date.now;try{Date.now=()=>clock()+601000;assert.equal((await f.request(url)).status,404);}finally{Date.now=clock;}
 f.sqlite.prepare("UPDATE orders SET status='cancelled'").run();assert.equal((await f.request(url)).status,403);
});

test('copyright downloads require confirmed written rights; print-only purchases never grant originals',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='cd'.repeat(32);
 const body=f.payload({rightsAccepted:true,items:[{artworkId:artId,optionId:'copyright',quantity:1}]}),order=await f.request('/api/orders',{method:'POST',body});
 f.sqlite.prepare("UPDATE orders SET payment_status='paid'").run();let links=await f.request('/api/order-downloads/'+order.data.orderNumber,{headers:{'X-HueArt-Checkout-Key':body.checkoutKey}});assert.equal(links.data.files.length,0);
 f.sqlite.prepare('UPDATE orders SET rights_confirmed=1').run();links=await f.request('/api/order-downloads/'+order.data.orderNumber,{headers:{'X-HueArt-Checkout-Key':body.checkoutKey}});assert.equal(links.data.files.length,1);
 const print=f.payload({customer:{name:'Nguyễn An',phone:'0901234567',address:'123 Huế'},items:[{artworkId:artId,optionId:'framed-print',quantity:1}]}),printed=await f.request('/api/orders',{method:'POST',body:print});f.sqlite.prepare("UPDATE orders SET payment_status='paid'").run();assert.equal((await f.request('/api/order-downloads/'+printed.data.orderNumber,{headers:{'X-HueArt-Checkout-Key':print.checkoutKey}})).data.files.length,0);
});

test('upload rejects missing or oversized previews and legacy records cannot be published before preview backfill',async()=>{
 const f=fixture(),metadata={submissionKey:crypto.randomUUID(),title:'Ảnh kiểm tra preview',authorName:'Admin',collection:'imperial-echoes',rightsConfirmed:true,publish:true};
 const form=new FormData();form.append('image',new File([adminUploadPng],'original.png',{type:'image/png'}));form.append('metadata',JSON.stringify(metadata));
 assert.equal((await worker.fetch(new Request(origin+'/api/admin/artworks',{method:'POST',headers:{Origin:origin,...owner},body:form}),f.env)).status,400);
 assert.equal((await uploadAdmin(f,metadata)).status,201);const id=f.sqlite.prepare('SELECT id FROM artwork_submissions').get().id;f.sqlite.prepare('UPDATE artwork_submissions SET preview_version=0').run();
 assert.equal((await f.request('/api/catalog')).data.artworks.some(item=>item.id==='submission-'+id),false);
 assert.equal((await f.request('/api/admin/submissions/'+id,{method:'PATCH',headers:owner,body:{status:'accepted',version:1}})).status,400);
});

test('HTML and API responses carry security headers while Sites only permits trusted ChatGPT embedding',async()=>{
 const f=fixture();for(const path of ['/','/admin','/api/catalog','/api/not-found']){const response=await f.request(path);assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');assert.match(response.headers.get('Content-Security-Policy'),/script-src 'self';/);assert.match(response.headers.get('Content-Security-Policy'),/frame-ancestors 'self' https:\/\/chatgpt.com https:\/\/chat.openai.com/);assert.equal(response.headers.get('Referrer-Policy'),'strict-origin-when-cross-origin');assert.match(response.headers.get('Permissions-Policy'),/camera=\(\)/);}
});

test('retired migration routes stay inaccessible even with legacy credentials',async()=>{
 const f=fixture(),token='ee'.repeat(32); f.env.MEDIA_MIGRATION_TOKEN_HASH=createHash('sha256').update(token).digest('hex'); f.env.MEDIA_MIGRATION_EXPIRES_AT=String(Date.now()+60000);
 for(const path of ['/api/internal/media-list','/api/internal/media-upload','/api/admin/original-assets'])assert.equal((await f.request(path,{headers:{...owner,Authorization:'Bearer '+token}})).status,404);
});

function testTotp(secret){let bits=0,value=0,bytes=[];for(const char of secret){value=(value<<5)|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char);bits+=5;if(bits>=8){bits-=8;bytes.push((value>>>bits)&255);}}const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const digest=createHmac('sha1',Buffer.from(bytes)).update(counter).digest(),offset=digest[19]&15;return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');}
test('owner can enroll encrypted 2FA, use one-time recovery and revoke other sessions',async()=>{
 const f=fixture();f.env.VERCEL_BRIDGE_TOKEN='test-encryption-only-key';
 const action=(name,body={},headers=owner)=>f.request('/api/admin/security'+name,{method:'POST',headers,body:{password:TEST_PASSWORD,...body}});
 assert.equal((await f.request('/api/admin/security')).status,401);
 assert.equal((await action('/setup',{password:'incorrect'})).status,401);
 const setup=await action('/setup');assert.equal(setup.status,200);assert.match(setup.data.secret,/^[A-Z2-7]{32}$/);
 assert.doesNotMatch(f.sqlite.prepare("SELECT value_json FROM shop_settings WHERE key='admin_security'").get().value_json,new RegExp(setup.data.secret));
 assert.equal((await action('/enable',{code:'invalid'})).status,400);
 const enabled=await action('/enable',{code:testTotp(setup.data.secret)});assert.equal(enabled.status,200);assert.equal(enabled.data.recoveryCodes.length,10);
 const status=await f.request('/api/admin/security',{headers:owner});assert.deepEqual(status.data,{enabled:true,recoveryRemaining:10});
 const login=otp=>f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'test-owner',password:TEST_PASSWORD,otp}});
 assert.equal((await login()).status,401);assert.equal((await login(testTotp(setup.data.secret))).status,401,'used enrollment code cannot be replayed');
 const signed=await login(enabled.data.recoveryCodes[0]);assert.equal(signed.status,200);assert.equal((await login(enabled.data.recoveryCodes[0])).status,401,'backup code is one use');
 const cookie=signed.headers.get('Set-Cookie').match(/__Host-hueart_admin=[0-9a-f]+/)[0];
 assert.equal((await f.request('/api/session',{headers:{...ownerIdentity,Cookie:cookie}})).data.isAdmin,true);
 assert.equal((await action('/disable',{code:'invalid'})).status,401);
 assert.equal((await action('/disable',{code:enabled.data.recoveryCodes[1]})).status,200);
 assert.equal((await f.request('/api/session',{headers:{...ownerIdentity,Cookie:cookie}})).data.isAdmin,false,'other sessions revoked');
 assert.equal((await f.request('/api/session',{headers:owner})).data.isAdmin,true,'current session kept');
 assert.equal((await login()).status,200);
});

test('invalid uploads, pixel bombs, request spam and exhausted storage fail before persistence',async()=>{
 const f=fixture(),metadata={submissionKey:crypto.randomUUID(),title:'Kiểm tra tải ảnh',authorName:'Tác giả',authorPhone:'0901234567',collection:'imperial-echoes',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'};
 const send=async(image,preview=previewJpeg)=>{const form=new FormData();form.append('image',new File([image],'image.jpg',{type:'image/jpeg'}));for(const size of [160,480,960])form.append('preview'+size,new File([preview],'preview.jpg',{type:'image/jpeg'}));form.append('metadata',JSON.stringify({...metadata,submissionKey:crypto.randomUUID()}));return worker.fetch(new Request(origin+'/api/submissions',{method:'POST',headers:{Origin:origin},body:form}),f.env);};
 assert.equal((await send(previewJpeg.subarray(0,30))).status,400);
 const bomb=Buffer.from(previewJpeg);for(let i=2;i<bomb.length-9;i++)if(bomb[i]===255&&[192,193,194].includes(bomb[i+1])){bomb.writeUInt16BE(20001,i+5);break;}
 assert.equal((await send(bomb)).status,400);
 const broken=Buffer.from(previewJpeg);broken.fill(0,Math.floor(broken.length/2),broken.length-2);assert.equal((await send(previewJpeg,broken)).status,400);
 f.env.MAX_MEDIA_STORAGE_MB='32';assert.equal((await send(previewJpeg)).status,503);assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM media_upload_reservations').get().n,0);
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM artwork_submissions').get().n,0);
 for(let i=0;i<31;i++)await f.request('/api/orders',{method:'POST',body:{invalid:true}});
 assert.equal((await f.request('/api/orders',{method:'POST',body:{invalid:true}})).status,429);
 assert.equal((await f.request('/api/orders',{method:'POST',body:{invalid:true}})).status,429);
 const big=await f.request('/api/orders',{method:'POST',headers:{'CF-Connecting-IP':'different-ip'},body:{note:'x'.repeat(33000)}});assert.equal(big.status,413);
});

function sessionCookie(result){return result.headers.getSetCookie().find(value=>value.includes('Max-Age=28800')).split(';')[0];}
test('admin and sub-admin upload reusable banners separately from artworks and publish with version checks',async()=>{
 const f=await subAdminFixture();
 const changed=await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:TEST_PASSWORD,newPassword:'new-banner-test-password'}});
 const staff={...ownerIdentity,Cookie:sessionCookie(changed)};
 const rgba=new Uint8Array(1600*500*4).fill(128),image=jpeg.encode({width:1600,height:500,data:rgba},70).data;
 const upload=async(headers,bytes=image)=>{const form=new FormData();form.append('name','Banner mùa thu');form.append('image',new File([bytes],'banner.jpg',{type:'image/jpeg'}));return worker.fetch(new Request(origin+'/api/admin/homepage-banners',{method:'POST',headers:{Origin:origin,...headers},body:form}),f.env);};
 assert.equal((await upload({})).status,401);
 assert.equal((await upload(staff,previewJpeg)).status,400,'dimensions enforced on server');
 assert.equal((await upload({...staff,Origin:'https://invalid.example'})).status,403);
 const response=await upload(staff);assert.equal(response.status,201);const banner=await response.json();
 assert.equal((await f.request('/api/admin/homepage-banners',{headers:owner})).data.banners.length,1);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM artwork_submissions').get().count,0);
 assert.equal((await f.request(banner.imageUrl)).status,200,'public banner can be displayed without admin login');
 assert.equal((await f.request(banner.thumbnailUrl)).status,200);
 assert.equal((await f.request('/api/homepage-settings')).data.backgroundBannerId,undefined,'upload alone does not publish');
 const settings=(await f.request('/api/homepage-settings')).data;
 const saved=await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:staff,body:{...settings,backgroundBannerId:banner.id,backgroundBannerUrl:'https://attacker.example/x'}});
 assert.equal(saved.status,200);assert.equal(saved.data.backgroundBannerUrl,banner.imageUrl,'server constructs URL');
 assert.equal((await f.request('/api/homepage-settings')).data.backgroundBannerUrl,banner.imageUrl);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:owner,body:{...settings,backgroundBannerId:banner.id}})).status,409);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:owner,body:{...saved.data,backgroundBannerId:crypto.randomUUID()}})).status,400);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:owner,body:{...saved.data,backgroundBannerId:''}})).status,200);
 assert.equal((await f.request('/api/admin/homepage-banners',{headers:staff})).data.banners[0].id,banner.id,'previous banners remain reusable');
 assert.equal((await f.request('/api/homepage-banners/'+crypto.randomUUID())).status,404);
});
test('banner validation rejects corrupt JPEGs and releases quota when the library is full',async()=>{
 const f=fixture(),rgba=new Uint8Array(1600*500*4),bytes=jpeg.encode({width:1600,height:500,data:rgba},70).data;
 const upload=async(image)=>{const form=new FormData();form.append('name','Test banner');form.append('image',new File([image],'banner.jpg',{type:'image/jpeg'}));return worker.fetch(new Request(origin+'/api/admin/homepage-banners',{method:'POST',headers:{Origin:origin,...owner},body:form}),f.env);};
 assert.equal((await upload(bytes.subarray(0,100))).status,400);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM media_upload_reservations').get().n,0);
 for(let i=0;i<50;i++)f.sqlite.prepare('INSERT INTO shop_settings (key,value_json,version,updated_at) VALUES (?,?,1,?)').run('homepage_banner:'+i,JSON.stringify({ready:true}),'2026-11-28');
 assert.equal((await upload(bytes)).status,400);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM media_upload_reservations').get().n,0,'failed upload frees quota');
});
test('additional admin has full access alongside owner and sub-admin, with server-selected roles',async()=>{
 const f=await subAdminFixture();
 f.env.ADDITIONAL_ADMIN_USERNAME='quangvinh111285';f.env.ADDITIONAL_ADMIN_PASSWORD_HASH=TEST_HASH;
 const login=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'QUANGVINH111285',password:TEST_PASSWORD,role:'sub-admin'}});
 assert.equal(login.status,200);assert.equal(login.data.role,'admin');assert.equal(login.data.mustChangePassword,false);
 const headers={...ownerIdentity,Cookie:sessionCookie(login)};
 const session=await f.request('/api/session',{headers});assert.equal(session.data.username,'quangvinh111285');assert.equal(session.data.role,'admin');
 for(const path of ['/api/admin/orders','/api/admin/payment-settings','/api/admin/security'])assert.equal((await f.request(path,{headers})).status,200);
 assert.equal((await f.request('/api/session',{headers:owner})).data.role,'admin');
 assert.equal((await f.request('/api/session',{headers:f.headers})).data.role,'sub-admin');
 assert.equal((await f.request('/api/admin/payment-settings',{headers:f.headers})).status,403);
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'quangvinh111285',password:'wrong-password'}})).status,401);
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',body:{username:'quangvinh111285',password:TEST_PASSWORD}})).status,401,'Sites identity gate remains required');
 f.env.ADDITIONAL_ADMIN_PASSWORD_HASH=TEST_HASH.slice(0,-1)+(TEST_HASH.endsWith('0')?'1':'0');
 assert.equal((await f.request('/api/session',{headers})).data.isAdmin,false,'rotating the additional password revokes its sessions');
 assert.equal((await f.request('/api/session',{headers:owner})).data.isAdmin,true);
 delete f.env.ADDITIONAL_ADMIN_USERNAME;delete f.env.ADDITIONAL_ADMIN_PASSWORD_HASH;
 assert.equal((await f.request('/api/session',{headers})).data.isAdmin,false,'removing configuration disables the account');
});

test('additional admin 2FA and recovery are isolated from the owner and sub-admin',async()=>{
 const f=await subAdminFixture();f.env.VERCEL_BRIDGE_TOKEN='test-encryption-only-key';
 f.env.ADDITIONAL_ADMIN_USERNAME='quangvinh111285';f.env.ADDITIONAL_ADMIN_PASSWORD_HASH=TEST_HASH;
 const login=()=>f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'quangvinh111285',password:TEST_PASSWORD}});
 const first=await login(),second=await login();assert.equal(first.status,200);assert.equal(second.status,200);
 const headers={...ownerIdentity,Cookie:sessionCookie(first)},otherHeaders={...ownerIdentity,Cookie:sessionCookie(second)};
 const action=(name,body={},actor=headers)=>f.request('/api/admin/security'+name,{method:'POST',headers:actor,body:{password:TEST_PASSWORD,...body}});
 const setup=await action('/setup');assert.equal(setup.status,200);
 const enabled=await action('/enable',{code:testTotp(setup.data.secret)});assert.equal(enabled.status,200);
 assert.equal((await f.request('/api/session?username=quangvinh111285')).data.twoFactorEnabled,true);
 assert.equal((await f.request('/api/session?username=test-owner')).data.twoFactorEnabled,false);
 assert.equal((await f.request('/api/session?username=Thanhfab')).data.twoFactorEnabled,false);
 assert.equal((await f.request('/api/session',{headers})).data.isAdmin,true);
 assert.equal((await f.request('/api/session',{headers:otherHeaders})).data.isAdmin,false);
 assert.equal((await f.request('/api/session',{headers:owner})).data.isAdmin,true);
 assert.equal((await f.request('/api/session',{headers:f.headers})).data.isAdmin,true);
 assert.equal((await login()).status,401,'additional admin needs its own second factor');
 const ownerSetup=await action('/setup',{},owner);assert.equal(ownerSetup.status,200);
 const ownerEnabled=await action('/enable',{code:testTotp(ownerSetup.data.secret)},owner);assert.equal(ownerEnabled.status,200);
 assert.equal((await f.request('/api/session',{headers})).data.isAdmin,true,'owner enrollment preserves additional admin sessions');
 assert.equal((await action('/disable',{code:ownerEnabled.data.recoveryCodes[0]})).status,401,'owner recovery cannot disable additional admin 2FA');
 assert.equal((await action('/disable',{code:enabled.data.recoveryCodes[0]})).status,200);
 assert.equal((await f.request('/api/admin/security',{headers:owner})).data.enabled,true,'additional admin cannot disable owner 2FA');
});

test('additional admin rejects colliding usernames and malformed password hashes',async()=>{
 for(const username of ['test-owner','THANHFAB','invalid name']){
  const f=await subAdminFixture();f.env.ADDITIONAL_ADMIN_USERNAME=username;f.env.ADDITIONAL_ADMIN_PASSWORD_HASH=TEST_HASH;
  assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'new-admin',password:TEST_PASSWORD}})).status,503);
 }
 const f=fixture();f.env.ADDITIONAL_ADMIN_USERNAME='quangvinh111285';f.env.ADDITIONAL_ADMIN_PASSWORD_HASH='invalid';
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'quangvinh111285',password:TEST_PASSWORD}})).status,503);
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'test-owner',password:TEST_PASSWORD}})).status,200,'owner login remains available to repair configuration');
});

async function subAdminFixture(){
 const f=fixture();f.env.SUB_ADMIN_USERNAME='Thanhfab';f.env.SUB_ADMIN_PASSWORD_HASH=TEST_HASH;
 const login=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'Thanhfab',password:TEST_PASSWORD,role:'admin'}});
 assert.equal(login.status,200);assert.equal(login.data.role,'sub-admin');assert.equal(login.data.mustChangePassword,true);
 const headers={...ownerIdentity,Cookie:sessionCookie(login)};
 return {...f,headers};
}
test('sub-admin is provisioned once, must change password, cannot promote itself and cannot enter owner-only settings',async()=>{
 const f=await subAdminFixture();
 for(const path of ['/api/admin/orders','/api/admin/catalog','/api/admin/homepage-settings','/api/admin/payment-settings','/api/admin/security'])assert.equal((await f.request(path,{headers:f.headers})).status,403);
 assert.equal((await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:'wrong',newPassword:'new-private-test-password'}})).status,401);
 assert.equal((await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:TEST_PASSWORD,newPassword:'short'}})).status,400);
 assert.equal((await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,sameOrigin:false,body:{password:TEST_PASSWORD,newPassword:'new-private-test-password'}})).status,403);
 const changed=await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:TEST_PASSWORD,newPassword:'new-private-test-password',role:'admin'}});assert.equal(changed.status,200);assert.equal(changed.data.role,'sub-admin');assert.equal(changed.data.mustChangePassword,false);
 assert.equal((await f.request('/api/session',{headers:f.headers})).data.isAdmin,false,'old session revoked');
 const headers={...ownerIdentity,Cookie:sessionCookie(changed)};
 const session=(await f.request('/api/session',{headers})).data;assert.equal(session.role,'sub-admin');assert.equal(session.username,'Thanhfab');assert.equal(session.mustChangePassword,false);
 for(const path of ['/api/admin/orders','/api/admin/catalog','/api/admin/submissions','/api/admin/contact-settings','/api/admin/homepage-settings'])assert.equal((await f.request(path,{headers})).status,200,path);
 for(const path of ['/api/admin/payment-settings','/api/admin/security','/api/admin/security/setup','/api/admin/security/enable','/api/admin/security/disable'])for(const method of ['GET','POST','PATCH'])assert.equal((await f.request(path,{headers,method,...(method==='GET'?{}:{body:{version:0,password:TEST_PASSWORD,role:'admin'}})})).status,403,path+method);
 assert.equal((await f.request('/api/admin/payment-settings',{headers:owner})).status,200);assert.equal((await f.request('/api/admin/security',{headers:owner})).status,200);
 const row=f.sqlite.prepare('SELECT * FROM staff_accounts').get();assert.notEqual(row.password_hash,TEST_HASH);assert.doesNotMatch(row.password_hash,/new-private-test-password/);assert.equal(row.must_change_password,0);
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'thanhfab',password:TEST_PASSWORD}})).status,401,'bootstrap never restores temporary password');
 const next=await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'THANHFAB',password:'new-private-test-password'}});assert.equal(next.status,200);assert.equal(next.data.role,'sub-admin');
 f.sqlite.prepare('UPDATE staff_accounts SET disabled=1').run();assert.equal((await f.request('/api/session',{headers})).data.isAdmin,false);
 assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body:{username:'Thanhfab',password:'new-private-test-password'}})).status,401);
});
test('both roles can update localized homepage content and approved background, with validation and conflict protection',async()=>{
 const f=await subAdminFixture(),changed=await f.request('/api/admin-auth/change-password',{method:'POST',headers:f.headers,body:{password:TEST_PASSWORD,newPassword:'new-private-test-password'}}),headers={...ownerIdentity,Cookie:sessionCookie(changed)};
 const initial=await f.request('/api/homepage-settings');assert.equal(initial.status,200);assert.equal(initial.data.eyebrow.vi,'Góc nhìn từ xứ Huế');assert.equal(initial.data.tagline.vi,'Mang 1 tác phẩm nghệ thuật về với bạn');
 const settings={...initial.data,eyebrow:{vi:'Góc nhìn mới',en:'A new perspective',fr:'Un nouveau regard'},tagline:{vi:'Một tác phẩm dành cho bạn',en:'A work for you',fr:'Une œuvre pour vous'},backgroundArtworkId:artId};
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',body:settings})).status,401);
 const update=await f.request('/api/admin/homepage-settings',{method:'PATCH',headers,body:settings});assert.equal(update.status,200);assert.equal(update.data.version,1);
 const publicSettings=await f.request('/api/homepage-settings');assert.deepEqual(publicSettings.data,update.data);assert.doesNotMatch(JSON.stringify(publicSettings.data),/password|account_id|token|highResUrl/);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:owner,body:settings})).status,409);
 for(const invalid of [{...update.data,backgroundArtworkId:'https://evil.example/original.jpg'},{...update.data,eyebrow:{vi:'',en:'',fr:''}},{...update.data,tagline:{vi:'x'.repeat(241),en:'',fr:''}}])assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers,body:invalid})).status,400);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',headers:owner,body:update.data})).status,200);
});
test('login options show 2FA only when enabled and relevant to the entered owner account',async()=>{
 const f=fixture();assert.equal((await f.request('/api/session')).data.twoFactorEnabled,false);
 f.sqlite.prepare("INSERT INTO shop_settings (key,value_json,version,updated_at) VALUES ('admin_security',?,1,?)").run(JSON.stringify({enabled:true,epoch:0}),new Date().toISOString());
 assert.equal((await f.request('/api/session')).data.twoFactorEnabled,true);
 assert.equal((await f.request('/api/session?username=test-owner')).data.twoFactorEnabled,true);
 assert.equal((await f.request('/api/session?username=Thanhfab')).data.twoFactorEnabled,false);
 const body={username:'test-owner',password:TEST_PASSWORD};assert.equal((await f.request('/api/admin-auth/login',{method:'POST',headers:ownerIdentity,body})).status,401);
});
