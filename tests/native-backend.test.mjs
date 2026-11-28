import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@libsql/client';
import {pbkdf2Sync} from 'node:crypto';
import {applyMigrations} from '../scripts/migrate-turso.mjs';
import {nativeApi,nativeConfiguration} from '../.work-tests/native-tests/nativeBackend.mjs';
import {tursoDatabase,connectTurso} from '../.work-tests/native-tests/tursoAdapter.mjs';
import {privateBlobBucket} from '../.work-tests/native-tests/blobBucket.mjs';
const password='fixture-native-password',salt='01'.repeat(24),hash='pbkdf2-sha256$100000$'+salt+'$'+pbkdf2Sync(password,Buffer.from(salt,'hex'),100000,32,'sha256').toString('hex');
const config={TURSO_DATABASE_URL:'libsql://preview.example',TURSO_AUTH_TOKEN:'fixture-db-only',BLOB_READ_WRITE_TOKEN:'fixture-blob-only',HUEART_NATIVE_SECRET:'ab'.repeat(32),HUEART_BLOB_PREFIX:'hueart/preview-test/',HUEART_DATASET:'preview',HUEART_PRODUCTION_DATABASE_URL:'libsql://production.example',ADMIN_USERNAME:'vinhhuong119',ADMIN_PASSWORD_HASH:hash,VERCEL_ENV:'preview'};
async function fixture(){
 const client=createClient({url:'file::memory:',intMode:'number'});await applyMigrations(client);
 const env={DB:tursoDatabase(client),BUCKET:{async get(){return null;},async put(){},async delete(){}},VERCEL_BRIDGE_TOKEN:config.HUEART_NATIVE_SECRET,ADMIN_EMAIL:'',ADMIN_USERNAME:'vinhhuong119',ADMIN_PASSWORD_HASH:hash,ADDITIONAL_ADMIN_USERNAME:'quangvinh111285',ADDITIONAL_ADMIN_PASSWORD_HASH:hash,SUB_ADMIN_USERNAME:'Thanhfab',SUB_ADMIN_PASSWORD_HASH:hash,ASSETS:{async fetch(){return new Response('',{status:404});}}};
 const request=(path,body,cookie,headers={})=>nativeApi(new Request('https://preview.example'+path,{method:body?'POST':'GET',headers:{Origin:'https://preview.example',...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})}),config,env);
 return {client,env,request};
}
test('Turso prepared statements support the existing SQL and idempotent migrations',async()=>{
 const f=await fixture();try{
  assert.equal((await applyMigrations(f.client)).applied,0);
  const row=await f.env.DB.prepare('SELECT COUNT(*) AS n FROM orders').first();assert.deepEqual(row,{n:0});
  const result=await f.env.DB.prepare('INSERT INTO site_visits (session_id) VALUES (?) RETURNING session_id').bind('fixture').first();assert.equal(result.session_id,'fixture');
  assert.equal((await f.env.DB.prepare('SELECT * FROM site_visits').all()).results.length,1);
  assert.equal((await f.env.DB.prepare('DELETE FROM site_visits WHERE session_id=?').bind('fixture').run()).meta.changes,1);
 }finally{f.client.close();}
});
test('migration refuses unknown existing data rather than resetting it',async()=>{
 const client=createClient({url:'file::memory:'});try{await client.execute('CREATE TABLE precious (id TEXT)');await assert.rejects(applyMigrations(client),/nonempty/);assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name='precious'")).rows.length,1);}finally{client.close();}
});
test('standalone fails closed for missing settings and prevents shared production/preview datasets',async()=>{
 assert.throws(()=>nativeConfiguration({}),/Missing/);
 assert.throws(()=>nativeConfiguration({...config,HUEART_BLOB_PREFIX:'hueart/production/'}),/isolated/);
 assert.throws(()=>nativeConfiguration({...config,TURSO_DATABASE_URL:config.HUEART_PRODUCTION_DATABASE_URL}),/separate/);
 assert.throws(()=>connectTurso('file:./database.sqlite','test'),/remote/);
 const result=await nativeApi(new Request('https://preview.example/api/session'),{});assert.equal(result.status,503);
});
test('native API strips spoofed identity, authenticates new admin and preserves owner/sub-admin roles',async()=>{
 const f=await fixture();try{
  assert.equal((await f.request('/api/admin/orders',null,null,{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.com',Authorization:'Bearer attacker'})).status,403);
  assert.equal((await f.request('/api/admin-auth/login',{username:'quangvinh111285',password},null,{Origin:'https://evil.example'})).status,403);
  const login=await f.request('/api/admin-auth/login',{username:'quangvinh111285',password});assert.equal(login.status,200);
  const cookies=login.headers.getSetCookie(),cookie=cookies.find(value=>value.includes('Max-Age=28800')).split(';')[0];
  assert.match(cookies.join(';'),/HttpOnly/);assert.match(cookies.join(';'),/SameSite=Lax/);assert.match(cookies.join(';'),/Secure/);
  const identity=await(await f.request('/api/session',null,cookie)).json();assert.equal(identity.username,'quangvinh111285');assert.equal(identity.role,'admin');
  assert.equal((await f.request('/api/admin/homepage-banners',null,cookie)).status,200);
  assert.equal((await f.request('/api/admin/payment-settings',null,cookie)).status,200);
  assert.equal((await f.request('/api/admin-auth/logout',{},cookie)).status,200);
  assert.equal((await f.request('/api/admin/orders',null,cookie)).status,403);
  const owner=await f.request('/api/admin-auth/login',{username:'vinhhuong119',password});assert.equal(owner.status,200);assert.equal((await owner.json()).role,'admin');
  const staff=await f.request('/api/admin-auth/login',{username:'Thanhfab',password,role:'admin'});assert.equal(staff.status,200);assert.equal((await staff.json()).role,'sub-admin');
 }finally{f.client.close();}
});
test('private Blob adapter never exposes originals and rejects path traversal',async()=>{
 const seen=[];const operations={async put(...args){seen.push(['put',...args]);return{};},async get(...args){seen.push(['get',...args]);return {statusCode:200,stream:new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1,2]));controller.close();}})};},async del(...args){seen.push(['del',...args]);}};
 const bucket=privateBlobBucket('fixture-token','hueart/preview-test/',operations);
 await bucket.put('catalogue/originals/example',new Uint8Array([1,2]),{httpMetadata:{contentType:'image/jpeg'}});
 const object=await bucket.get('catalogue/originals/example');assert.deepEqual([...new Uint8Array(await new Response(object.body).arrayBuffer())],[1,2]);
 assert.equal(seen[0][3].access,'private');assert.equal(seen[0][3].addRandomSuffix,false);assert.equal(seen[1][2].useCache,false);
 await assert.rejects(bucket.get('../private'),/Invalid object key/);await assert.rejects(bucket.get('https://evil.example'),/Invalid object key/);
});
