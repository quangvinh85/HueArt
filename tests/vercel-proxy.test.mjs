import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {pbkdf2Sync} from 'node:crypto';
import {Readable,Writable} from 'node:stream';
import {finished} from 'node:stream/promises';
import {proxyApi,MAX_VERCEL_BODY} from '../.work-tests/vercel-proxy.mjs';
import handler from '../.work-tests/vercel-handler.mjs';
import worker from '../.work-tests/vercel-worker.mjs';
const previewJpeg=readFileSync(new URL('./fixtures/preview.jpg',import.meta.url));
function addPreviews(form){for(const size of [160,480,960])form.append('preview'+size,new File([previewJpeg],'preview.jpg',{type:'image/jpeg'}));}
const publicOrigin='https://hue-art2.vercel.app';
const config={backendUrl:'https://backend.example',serviceToken:'test-service-token',bridgeToken:'cd'.repeat(32)};
const password='fixture-password-only';
const salt='02'.repeat(24);
const passwordHash='pbkdf2-sha256$100000$'+salt+'$'+pbkdf2Sync(password,Buffer.from(salt,'hex'),100000,32,'sha256').toString('hex');
const makeRequest=(path,body,cookie)=>new Request(publicOrigin+path,{method:body?'POST':'GET',headers:{Origin:publicOrigin,'x-forwarded-for':'203.0.113.10',...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});

test('Vercel proxy rejects missing configuration and cross-origin writes',async()=>{
 assert.equal((await proxyApi(makeRequest('/api/health'),{})).status,503);
 assert.equal((await proxyApi(new Request(publicOrigin+'/api/orders',{method:'POST',body:'{}'}),config)).status,403);
 assert.equal((await proxyApi(makeRequest('/api/private-unknown'),config)).status,404);
});

test('proxy supplies only server-side credentials and strips caller identity headers',async()=>{
 const request=new Request(publicOrigin+'/api/session',{headers:{Authorization:'attacker-token','oai-authenticated-user-id':'spoofed-owner',Cookie:'tracking=private; __Host-hueart_admin='+'ab'.repeat(32),'x-forwarded-for':'203.0.113.1'}});
 let sent=false;
 const result=await proxyApi(request,config,async(url,init)=>{
  sent=true;assert.equal(new URL(url).origin,config.backendUrl);
  assert.equal(init.headers.get('Authorization'),'Bearer '+config.bridgeToken);
  assert.equal(init.headers.get('OAI-Sites-Authorization'),'Bearer '+config.serviceToken);
  assert.equal(init.headers.get('oai-authenticated-user-id'),null);
  assert.equal(init.headers.get('Cookie'),'__Host-hueart_admin='+'ab'.repeat(32));
  assert.equal(init.headers.get('X-HueArt-Client-IP'),'203.0.113.1');
  return Response.json({isAdmin:false});
 });
 assert.equal(sent,true);assert.equal(result.status,200);
});

test('proxy rewrites mutation origin after validating the public origin and preserves session cookies',async()=>{
 const request=makeRequest('/api/admin-auth/login',{username:'test',password:'fixture-only'});
 const result=await proxyApi(request,config,async(url,init)=>{
  assert.equal(init.headers.get('Origin'),'https://backend.example');
  assert.equal(JSON.parse(new TextDecoder().decode(init.body)).username,'test');
  const response=Response.json({isAdmin:true});response.headers.append('Set-Cookie','__Host-hueart_admin='+'aa'.repeat(32)+'; Path=/; HttpOnly; Secure; SameSite=None; Partitioned');response.headers.append('Set-Cookie','unrelated_backend_cookie=do-not-forward; Path=/');return response;
 });
 assert.equal(result.headers.getSetCookie().length,1);assert.match(result.headers.get('Set-Cookie'),/HttpOnly/);assert.doesNotMatch(result.headers.get('Set-Cookie'),/unrelated_backend_cookie/);
});

test('proxy refuses redirects and oversize upload bodies without leaking credentials',async()=>{
 const redirected=await proxyApi(makeRequest('/api/session'),config,async()=>Response.redirect('https://other.example/',307));
 assert.equal(redirected.status,502);
 assert.doesNotMatch(await redirected.text(),new RegExp(config.bridgeToken));
 const large=new Request(publicOrigin+'/api/submissions',{method:'POST',headers:{Origin:publicOrigin,'Content-Type':'application/octet-stream'},body:new Uint8Array(MAX_VERCEL_BODY+1)});
 assert.equal((await proxyApi(large,config)).status,413);
});

test('Vercel can log in, manage orders and log out without Sites browser identity',async()=>{
 const sqlite=new DatabaseSync(':memory:');
 for(const file of readdirSync(new URL('../drizzle/',import.meta.url)).filter(file=>file.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
 const env={ADMIN_EMAIL:'owner@example.com',ADMIN_USERNAME:'fixture-owner',ADMIN_PASSWORD_HASH:passwordHash,VERCEL_BRIDGE_TOKEN:config.bridgeToken,BUCKET:{},DB:{prepare(sql){const statement=sqlite.prepare(sql);let values=[];return{bind(...next){values=next;return this;},async first(){return statement.get(...values)||null;},async all(){return{results:statement.all(...values)};},async run(){return{meta:{changes:Number(statement.run(...values).changes)}};}};}}};
 const send=(url,init)=>worker.fetch(new Request(url,init),env);
 const proxy=(path,body,cookie)=>proxyApi(makeRequest(path,body,cookie),config,send);
 assert.equal((await proxy('/api/health')).status,200);
 const before=await(await proxy('/api/session')).json();assert.equal(before.ownerAuthenticated,true);assert.equal(before.isAdmin,false);
 assert.equal((await proxy('/api/admin/orders')).status,403);
 assert.equal((await proxy('/api/admin-auth/login',{username:'fixture-owner',password:'wrong'})).status,401);
 const login=await proxy('/api/admin-auth/login',{username:'fixture-owner',password});assert.equal(login.status,200);
 const cookies=login.headers.getSetCookie();assert.ok(cookies.some(value=>value.includes('SameSite=Lax')&&value.includes('HttpOnly')&&value.includes('Secure')));
 const cookie=cookies.find(value=>value.includes('Max-Age=28800')).split(';')[0];
 assert.equal((await(await proxy('/api/session',null,cookie)).json()).isAdmin,true);
 env.ADDITIONAL_ADMIN_USERNAME='quangvinh111285';env.ADDITIONAL_ADMIN_PASSWORD_HASH=passwordHash;
 const additional=await proxy('/api/admin-auth/login',{username:'quangvinh111285',password});
 assert.equal(additional.status,200);assert.equal((await additional.clone().json()).role,'admin');
 const extraCookie=additional.headers.getSetCookie().find(value=>value.includes('Max-Age=28800')).split(';')[0];
 assert.equal((await proxy('/api/admin/payment-settings',null,extraCookie)).status,200);
 assert.equal((await(await proxy('/api/session',null,extraCookie)).json()).username,'quangvinh111285');
 assert.equal((await proxy('/api/admin-auth/logout',{},extraCookie)).status,200);
 assert.equal((await proxy('/api/admin/orders',null,extraCookie)).status,403);
 assert.equal((await(await proxy('/api/session',null,cookie)).json()).isAdmin,true,'additional admin logout preserves owner session');
 const order=await proxy('/api/orders',{checkoutKey:crypto.randomUUID(),items:[{artworkId:'meridian-gate-twilight',optionId:'high-resolution',quantity:1}],customer:{name:'Khách Vercel',phone:'0901234567'},rightsAccepted:false});assert.equal(order.status,201);
 const orders=await(await proxy('/api/admin/orders',null,cookie)).json();assert.equal(orders.total,1);assert.equal(orders.orders[0].customer.name,'Khách Vercel');
 const settingsRequest=new Request(publicOrigin+'/api/admin/payment-settings',{method:'PATCH',headers:{Origin:publicOrigin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({version:0,exchangeRate:26000,transferEnabled:true,codEnabled:true,bank:{bankName:'Test bank',bankBin:'970422',accountNumber:'0000000123456',accountName:'TEST ONLY'}})});
 assert.equal((await proxyApi(settingsRequest,config,send)).status,200);
 assert.equal((await(await proxy('/api/payment-settings')).json()).transferEnabled,true);
 const contactRequest=new Request(publicOrigin+'/api/admin/contact-settings',{method:'PATCH',headers:{Origin:publicOrigin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({version:0,zaloEnabled:true,zaloPhone:'+84901234567',messengerEnabled:true,messengerUrl:'https://facebook.com/fixture.page'})});
 assert.equal((await proxyApi(contactRequest,config,send)).status,200);
 const contact=await(await proxy('/api/contact-settings')).json();assert.equal(contact.zaloPhone,'0901234567');assert.equal(contact.messengerUrl,'https://m.me/fixture.page');

 const customerKey=sqlite.prepare('SELECT checkout_key FROM orders').get().checkout_key,orderNumber=orders.orders[0].orderNumber;
 const reportRequest=new Request(publicOrigin+'/api/order-payment/'+orderNumber+'/report',{method:'POST',headers:{Origin:publicOrigin,'X-HueArt-Checkout-Key':customerKey,'Content-Type':'application/json'},body:JSON.stringify({method:'transfer',reference:'TEST-REF'})});
 const report=await proxyApi(reportRequest,config,send);assert.equal(report.status,200);assert.equal((await report.json()).paymentStatus,'reported');
 const uploadForm=new FormData();uploadForm.append('image',new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvhoAAAAASUVORK5CYII=','base64')],'admin.png',{type:'image/png'}));addPreviews(uploadForm);uploadForm.append('metadata',JSON.stringify({submissionKey:crypto.randomUUID(),title:'Uploaded via Vercel',authorName:'Test owner',rightsConfirmed:true,collection:'imperial-echoes',publish:true}));
 env.BUCKET={async put(){},async get(){return null},async delete(){}};
 const uploadResponse=await proxyApi(new Request(publicOrigin+'/api/admin/artworks',{method:'POST',headers:{Origin:publicOrigin,Cookie:cookie},body:uploadForm}),config,send);assert.equal(uploadResponse.status,201);const uploaded=await uploadResponse.json();assert.ok((await(await proxy('/api/catalog')).json()).artworks.some(art=>art.id===uploaded.artworkId));
 const library=await(await proxy('/api/admin/catalog',null,cookie)).json();assert.equal(library.stats.visible,13);
 const mutation=new Request(publicOrigin+'/api/admin/catalog/meridian-gate-twilight',{method:'PATCH',headers:{Origin:publicOrigin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({action:'trash',version:0})});
 assert.equal((await proxyApi(mutation,config,send)).status,200);
 assert.equal((await(await proxy('/api/catalog')).json()).artworks.some(a=>a.id==='meridian-gate-twilight'),false);
 const advice=await(await proxy('/api/curator',{query:'A royal photograph',language:'en'})).json();assert.ok(advice.recommendations);assert.equal(advice.recommendations.some(a=>a.artworkId==='meridian-gate-twilight'),false);
 assert.equal((await proxy('/api/admin-auth/logout',{},cookie)).status,200);
 assert.equal((await proxy('/api/admin/orders',null,cookie)).status,403);
});

class CaptureResponse extends Writable{
 statusCode=200;headersSent=false;headers=new Map();chunks=[];
 setHeader(name,value){this.headers.set(name.toLowerCase(),value);}
 _write(chunk,encoding,done){this.headersSent=true;this.chunks.push(Buffer.from(chunk));done();}
 get text(){return Buffer.concat(this.chunks).toString('utf8');}
}

test('Vercel Node handler handles parsed JSON and streams the backend response',async()=>{
 const saved={};for(const key of ['VERCEL_URL','HUEART_BACKEND_URL','HUEART_BACKEND_SERVICE_TOKEN','HUEART_BACKEND_BRIDGE_TOKEN'])saved[key]=process.env[key];
 Object.assign(process.env,{VERCEL_URL:'hue-art2.vercel.app',HUEART_BACKEND_URL:config.backendUrl,HUEART_BACKEND_SERVICE_TOKEN:config.serviceToken,HUEART_BACKEND_BRIDGE_TOKEN:config.bridgeToken});
 const originalFetch=globalThis.fetch;
 try{
  globalThis.fetch=async(url,init)=>{assert.equal(new URL(url).pathname,'/api/admin-auth/login');assert.equal(JSON.parse(new TextDecoder().decode(init.body)).username,'fixture-owner');return Response.json({isAdmin:true});};
  const req=Readable.from([]);Object.assign(req,{method:'POST',url:'/api/backend?__hueart_route=admin-auth%2Flogin',headers:{host:'hue-art2.vercel.app',origin:publicOrigin,'content-type':'application/json'},body:{username:'fixture-owner',password:'fixture-only'}});
  const res=new CaptureResponse();await handler(req,res);await finished(res);
  assert.equal(res.statusCode,200);assert.equal(JSON.parse(res.text).isAdmin,true);
 }finally{globalThis.fetch=originalFetch;for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('Node API preserves raw multipart file bytes and boundary when helpers are disabled',async()=>{
 const saved=Object.fromEntries(['HUEART_BACKEND_URL','HUEART_BACKEND_SERVICE_TOKEN','HUEART_BACKEND_BRIDGE_TOKEN'].map(key=>[key,process.env[key]]));
 Object.assign(process.env,{HUEART_BACKEND_URL:config.backendUrl,HUEART_BACKEND_SERVICE_TOKEN:config.serviceToken,HUEART_BACKEND_BRIDGE_TOKEN:config.bridgeToken});
 const originalFetch=globalThis.fetch;
 try{
  const bytes=Buffer.from([0xff,0xd8,0xff,0x00,0x80,0xfe]);const form=new FormData();form.append('image',new File([bytes],'photo.jpg',{type:'image/jpeg'}));form.append('metadata',JSON.stringify({title:'Ảnh thử'}));
  const source=new Request(publicOrigin+'/api/backend?__hueart_route=admin%2Fartworks',{method:'POST',body:form});const raw=Buffer.from(await source.arrayBuffer());
  globalThis.fetch=async(url,init)=>{assert.equal(new URL(url).pathname,'/api/admin/artworks');const forwarded=await new Request(url,init).formData();assert.deepEqual(Buffer.from(await forwarded.get('image').arrayBuffer()),bytes);assert.equal(JSON.parse(forwarded.get('metadata')).title,'Ảnh thử');return Response.json({artworkId:'fixture'}, {status:201});};
  const req=Readable.from([raw]);Object.assign(req,{method:'POST',url:new URL(source.url).pathname+new URL(source.url).search,headers:{host:'hue-art2.vercel.app',origin:publicOrigin,'content-type':source.headers.get('Content-Type')}});const res=new CaptureResponse();await handler(req,res);await finished(res);assert.equal(res.statusCode,201);
 }finally{globalThis.fetch=originalFetch;for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('production proxy allows banner library, counters and secured Zalo notification routes',async()=>{
 for(const path of ['/api/admin/homepage-banners','/api/homepage-banners/00000000-0000-4000-8000-000000000000','/api/site-stats','/api/admin/zalo-notifications','/api/admin/zalo-notifications/test','/api/admin/zalo-notifications/recipient','/api/admin/zalo-notifications/00000000-0000-4000-8000-000000000000/retry']){
  const method=path.endsWith('test')||path.endsWith('recipient')||path.endsWith('retry')?'POST':'GET';
  let called=false;const response=await proxyApi(new Request('https://shop.example'+path,{method,headers:{Origin:'https://shop.example'}}),config,async(url)=>{called=true;assert.equal(new URL(url).pathname,path);return Response.json({ok:true});});
  assert.equal(response.status,200);assert.equal(called,true);
 }
});

test('proxy never forwards internal migration routes or accepts a caller Authorization as a migration credential',async()=>{
 let forwarded=false;const response=await proxyApi(new Request(publicOrigin+'/api/internal/media-list',{headers:{Authorization:'Bearer '+'ee'.repeat(32)}}),config,async()=>{forwarded=true;return Response.json({ok:true});});assert.equal(response.status,404);assert.equal(forwarded,false);
});

test('Vercel sub-admin changes its temporary password and edits the storefront while owner-only APIs stay forbidden',async()=>{
 const sqlite=new DatabaseSync(':memory:');for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
 const env={ADMIN_EMAIL:'owner@example.com',ADMIN_USERNAME:'fixture-owner',ADMIN_PASSWORD_HASH:passwordHash,SUB_ADMIN_USERNAME:'fixture-staff',SUB_ADMIN_PASSWORD_HASH:passwordHash,VERCEL_BRIDGE_TOKEN:config.bridgeToken,BUCKET:{},DB:{prepare(sql){const statement=sqlite.prepare(sql);let values=[];return{bind(...next){values=next;return this;},async first(){return statement.get(...values)||null;},async all(){return{results:statement.all(...values)};},async run(){return{meta:{changes:Number(statement.run(...values).changes)}};}};}}};
 const send=(url,init)=>worker.fetch(new Request(url,init),env),proxy=(path,body,cookie)=>proxyApi(makeRequest(path,body,cookie),config,send),cookie=r=>r.headers.getSetCookie().find(c=>c.includes('Max-Age=28800')).split(';')[0];
 const login=await proxy('/api/admin-auth/login',{username:'fixture-staff',password});assert.equal(login.status,200);const first=cookie(login);assert.equal((await proxy('/api/admin/orders',null,first)).status,403);
 const changed=await proxy('/api/admin-auth/change-password',{password,newPassword:'new-proxy-staff-password'},first);assert.equal(changed.status,200);const current=cookie(changed),identity=await(await proxy('/api/session',null,current)).json();assert.equal(identity.role,'sub-admin');assert.equal(identity.mustChangePassword,false);
 for(const path of ['/api/admin/security','/api/admin/payment-settings'])assert.equal((await proxy(path,null,current)).status,403);
 const settings=await(await proxy('/api/homepage-settings')).json();assert.equal((await proxy('/api/admin/homepage-settings',null,current)).status,200);
 const update=new Request(publicOrigin+'/api/admin/homepage-settings',{method:'PATCH',headers:{Origin:publicOrigin,Cookie:current,'Content-Type':'application/json'},body:JSON.stringify({...settings,eyebrow:{...settings.eyebrow,vi:'Nội dung qua Vercel'}})});assert.equal((await proxyApi(update,config,send)).status,200);
 assert.equal((await(await proxy('/api/homepage-settings')).json()).eyebrow.vi,'Nội dung qua Vercel');assert.equal((await(await proxy('/api/session',null,first)).json()).isAdmin,false);
});


test('Node entrypoint blocks revoked staff logins before contacting any backend',async()=>{
 const previous=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('must not send');};
 try{
  for(const username of ['Thanhfab',' THANHFAB ','thanhfab']){
   const req=Readable.from([]);Object.assign(req,{method:'POST',url:'/api/backend?__hueart_route=admin-auth%2Flogin',headers:{host:'hue-art2.vercel.app',origin:publicOrigin,'content-type':'application/json'},body:{username,password:'fixture-only'}});
   const res=new CaptureResponse();await handler(req,res);await finished(res);assert.equal(res.statusCode,401);assert.match(res.headers.get('set-cookie').join(';'),/Max-Age=0/);
  }
  assert.equal(calls,0);
 }finally{globalThis.fetch=previous;}
});

test('revoked existing sessions cannot reach legacy or Blob admin APIs, even with spoofed identity headers',async()=>{
 const keys=['HUEART_BACKEND_URL','HUEART_BACKEND_SERVICE_TOKEN','HUEART_BACKEND_BRIDGE_TOKEN'],saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),previous=globalThis.fetch;
 Object.assign(process.env,{HUEART_BACKEND_URL:config.backendUrl,HUEART_BACKEND_SERVICE_TOKEN:config.serviceToken,HUEART_BACKEND_BRIDGE_TOKEN:config.bridgeToken});
 try{
  for(const route of ['session','admin/orders','admin/photo-previews/submission-12345678-1234-4234-8234-123456789012','admin/homepage-banners','admin/zalo-notifications','admin/library-prices/submission-12345678-1234-4234-8234-123456789012','admin/submissions','admin-auth/change-password']){
   const seen=[];globalThis.fetch=async(url,init)=>{const path=new URL(url).pathname;seen.push(path);if(path==='/api/session')return Response.json({isAdmin:true,role:'sub-admin',username:'Thanhfab',ownerAuthenticated:true});assert.equal(path,'/api/admin-auth/logout');assert.equal(init.method,'POST');return Response.json({isAdmin:false});};
   const req=Readable.from([]);Object.assign(req,{method:'GET',url:'/api/backend?__hueart_route='+encodeURIComponent(route),headers:{host:'hue-art2.vercel.app',origin:publicOrigin,cookie:'__Host-hueart_admin='+'ab'.repeat(32),'x-hueart-username':'vinhhuong119','oai-authenticated-user-email':'owner@example.com'}});
   const res=new CaptureResponse();await handler(req,res);await finished(res);assert.equal(res.statusCode,route==='session'?200:403,route);if(route==='session')assert.equal(JSON.parse(res.text).isAdmin,false);assert.match(res.headers.get('set-cookie').join(';'),/Max-Age=0/);assert.deepEqual(seen,['/api/session','/api/admin-auth/logout']);
  }
  globalThis.fetch=async()=>new Response('unavailable',{status:503});const req=Readable.from([]);Object.assign(req,{method:'GET',url:'/api/backend?__hueart_route=admin/orders',headers:{host:'hue-art2.vercel.app',cookie:'__Host-hueart_admin='+'ab'.repeat(32)}});const res=new CaptureResponse();await handler(req,res);await finished(res);assert.equal(res.statusCode,503);
  const paths=[];globalThis.fetch=async(url)=>{const path=new URL(url).pathname;paths.push(path);return path==='/api/session'?Response.json({isAdmin:true,role:'admin',username:'vinhhuong119'}):Response.json({orders:[]});};const ownerReq=Readable.from([]);Object.assign(ownerReq,{method:'GET',url:'/api/backend?__hueart_route=admin/orders',headers:{host:'hue-art2.vercel.app',cookie:'__Host-hueart_admin='+'ab'.repeat(32)}});const ownerRes=new CaptureResponse();await handler(ownerReq,ownerRes);await finished(ownerRes);assert.equal(ownerRes.statusCode,200);assert.deepEqual(paths,['/api/session','/api/admin/orders']);
 }finally{globalThis.fetch=previous;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});


test('HEAD is a read-only guard only for public photo previews',async()=>{
 let calls=0;
 const r=await proxyApi(new Request(publicOrigin+'/api/catalog/12345678-1234-4234-8234-123456789012/preview?w=960',{method:'HEAD'}),config,async(url,init)=>{calls++;assert.equal(init.method,'HEAD');return new Response(null,{headers:{'Content-Type':'image/jpeg'}});});
 assert.equal(r.status,200);assert.equal(calls,1);
 assert.equal((await proxyApi(new Request(publicOrigin+'/api/session',{method:'HEAD'}),config,async()=>{throw new Error('must not forward');})).status,405);
});
