import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {zaloGateway} from '../server/zalo-gateway.generated.mjs';
const origin='https://preview.example',key='hueart-zalo/preview/notifications.json',token='123456:fixture-only-token';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture-service',bridgeToken:'cd'.repeat(32),blobToken:'fixture-private-token',environment:'preview'};
const body={checkoutKey:'12345678-1234-4234-8234-123456789012',customer:{name:'Khách thử',phone:'0901234567',address:'Huế',email:'',note:'Giao buổi sáng'},items:[{artworkId:'fixture-art',optionId:'high-resolution',quantity:1}],paymentMethod:'contact'};
function fixture(){
 const files=new Map(),calls=[];let etag=0;
 const state={admin:true,temporary:false,legacyEnabled:false,failSend:false,failChat:'',failCheckout:false,conflict:false,blobDown:false,sendCount:0,createdAt:()=>new Date().toISOString()};
 const operations={
  async get(name,options){assert.equal(options.access,'private');assert.equal(options.useCache,false);assert.equal(options.headers['Accept-Encoding'],'identity');if(state.blobDown)throw new Error('Fixture store down');const value=files.get(name);return value?{statusCode:200,blob:{etag:value.etag},stream:new ReadableStream({start(c){c.enqueue(Buffer.from(value.text));c.close();}})}:null;},
  async put(name,text,options){assert.equal(options.access,'private');const old=files.get(name);if(state.conflict){state.conflict=false;throw new BlobPreconditionFailedError();}if(old&&options.ifMatch!==old.etag||!old&&options.ifMatch)throw new BlobPreconditionFailedError();files.set(name,{text,etag:'etag-'+(++etag)});return {};}
 };
 const send=async(url,init)=>{
  const target=new URL(url);calls.push({path:target.pathname,host:target.hostname,body:init.body});
  if(target.hostname==='bot-api.zaloplatforms.com'){
   assert.equal(init.redirect,'error');assert.ok(init.signal);const method=target.pathname.split('/').at(-1);
   if(method==='getMe')return Response.json({ok:true,result:{account_name:'Bot fixture'}});
   if(method==='getWebhookInfo')return Response.json({ok:true,result:{url:''}});
   if(method==='getUpdates')return Response.json({ok:true,result:{event_name:'message.text.received',message:{date:Date.now(),from:{is_bot:false,display_name:'Second owner'},chat:{id:'second-chat',chat_type:'PRIVATE'},text:'HUEART-ABCDEF123456'}}});
   assert.equal(method,'sendMessage');state.sendCount++;if(state.failSend)throw new Error('Network failure '+url);
   const message=JSON.parse(init.body);assert.ok(['confirmed-chat','second-chat'].includes(message.chat_id));assert.ok(message.text.length<=2000);if(state.failChat===message.chat_id)throw new Error('Fixture receiver offline failure');
   return Response.json({ok:true,result:{message_id:'fixture-message'}});
  }
  assert.equal(target.origin,config.backendUrl);assert.equal(init.headers.get('Authorization'),'Bearer '+config.bridgeToken);
  if(target.pathname==='/api/session')return Response.json({isAdmin:state.admin,role:'admin',mustChangePassword:state.temporary});
  if(target.pathname==='/api/admin/zalo-notifications'){assert.equal(init.method,'GET','new gateway never enables or rewrites legacy notifier');return Response.json({enabled:state.legacyEnabled,chatId:'confirmed-chat',tokenConfigured:true,version:12,deliveries:[]});}
  if(target.pathname==='/api/catalog')return Response.json({artworks:[{id:'fixture-art',titles:{vi:'Ảnh đã lưu'},imageUrl:'/fixture.jpg'}]});
  if(target.pathname==='/api/orders')return Response.json(state.failCheckout?{error:'Fixture checkout error'}:{orderNumber:'DHT-20261129-1234ABCD',createdAt:state.createdAt(),status:'new',subtotalCents:500,shippingCents:0,exchangeRate:26000},{status:state.failCheckout?400:201});
  throw new Error('Unexpected route '+target.pathname);
 };
 const request=(path='/api/admin/zalo-notifications',method='GET',input,headers={})=>zaloGateway(new Request(origin+path,{method,headers:{Origin:origin,Cookie:'__Host-hueart_admin='+('ab'.repeat(32)),...headers},...(input?{body:JSON.stringify(input)}:{})}),config,send,operations);
 const savedState=()=>JSON.parse(files.get(key).text);
 const patch=(input)=>request('/api/admin/zalo-notifications','PATCH',input);
 async function connect(){const r=await patch({version:0,enabled:false,chatId:'confirmed-chat',token});assert.equal(r.status,200);return r.json();}
 async function enable(){await connect();assert.equal((await request('/api/admin/zalo-notifications/test','POST')).status,200);const r=await patch({version:1,enabled:true,chatId:'confirmed-chat'});assert.equal(r.status,200);return r.json();}
 return {files,state,calls,request,savedState,patch,connect,enable};
}

test('gateway preserves the confirmed legacy destination and asks only for a token update',async()=>{
 const f=fixture();const r=await f.request();const settings=await r.json();assert.equal(settings.requiresToken,true);assert.equal(settings.chatId,'confirmed-chat');assert.equal(settings.version,0);assert.equal(settings.tokenConfigured,false);assert.equal(f.files.size,0);
});

test('admin, temporary password and same-origin checks precede credential/storage access',async()=>{
 const f=fixture();f.state.admin=false;assert.equal((await f.request()).status,401);assert.equal(f.files.size,0);
 f.state.admin=true;f.state.temporary=true;assert.equal((await f.request()).status,403);
 f.state.temporary=false;assert.equal((await f.request('/api/admin/zalo-notifications','PATCH',{token},{Origin:'https://evil.example'})).status,403);
 assert.equal(f.state.sendCount,0);
});

test('credentials stay encrypted in private storage and tests are sent directly from Vercel',async()=>{
 const f=fixture();const settings=await f.connect();assert.equal(settings.tokenConfigured,true);assert.equal(JSON.stringify(settings).includes(token),false);assert.equal(f.files.get(key).text.includes(token),false);
 const premature=await f.patch({version:1,enabled:true,chatId:'confirmed-chat'});assert.equal(premature.status,400);
 assert.equal((await f.request('/api/admin/zalo-notifications/test','POST')).status,200);assert.equal(f.state.sendCount,1);
 assert.ok(!f.calls.some(call=>call.host==='legacy.example'&&call.path.endsWith('/test')));
 assert.equal((await f.patch({version:1,enabled:true,chatId:'confirmed-chat'})).status,200);
});

test('failed direct delivery stays disabled, masks credentials and retains the saved connection',async()=>{
 const f=fixture();await f.connect();f.state.failSend=true;const r=await f.request('/api/admin/zalo-notifications/test','POST');assert.equal(r.status,502);assert.equal((await r.text()).includes(token),false);
 const settings=await(await f.request()).json();assert.equal(settings.enabled,false);assert.equal(settings.tokenConfigured,true);assert.equal(settings.requiresToken,false);
 assert.equal((await f.patch({version:1,enabled:true,chatId:'confirmed-chat'})).status,400);
});

test('activation refuses competing legacy delivery and config CAS protects concurrent edits',async()=>{
 const f=fixture();await f.connect();await f.request('/api/admin/zalo-notifications/test','POST');f.state.legacyEnabled=true;
 assert.equal((await f.patch({version:1,enabled:true,chatId:'confirmed-chat'})).status,409);assert.equal(f.savedState().enabled,false);
 f.state.legacyEnabled=false;f.state.conflict=true;assert.equal((await f.patch({version:1,enabled:true,chatId:'confirmed-chat'})).status,200);
 assert.equal((await f.patch({version:1,enabled:false,chatId:'confirmed-chat'})).status,409);
});

test('successful checkout preserves the backend receipt and sends the new order once even on retries',async()=>{
 const f=fixture();await f.enable();const prior=f.state.sendCount;
 const r=await f.request('/api/orders','POST',body);assert.equal(r.status,201);assert.equal((await r.json()).orderNumber,'DHT-20261129-1234ABCD');assert.equal(f.state.sendCount,prior+1);
 const message=JSON.parse(f.calls.filter(call=>call.path.endsWith('/sendMessage')).at(-1).body);assert.match(message.text,/ĐƠN HÀNG MỚI/);assert.match(message.text,/Khách thử/);assert.match(message.text,/Ảnh đã lưu/);assert.match(message.text,/130.000 VND/);
 assert.equal(f.savedState().deliveries[0].status,'sent');assert.equal(f.savedState().deliveries[0].payload,undefined);
 await f.request('/api/orders','POST',body);assert.equal(f.state.sendCount,prior+1);
});

test('concurrent repeated checkout requests claim only one delivery',async()=>{
 const f=fixture();await f.enable();const prior=f.state.sendCount;
 const responses=await Promise.all([f.request('/api/orders','POST',body),f.request('/api/orders','POST',body)]);assert.ok(responses.every(r=>r.status===201));assert.equal(f.state.sendCount,prior+1);
});

test('Zalo failure never fails checkout; encrypted pending content supports explicit admin retry',async()=>{
 const f=fixture();await f.enable();f.state.failSend=true;
 assert.equal((await f.request('/api/orders','POST',body)).status,201);let row=f.savedState().deliveries[0];assert.equal(row.status,'failed');assert.ok(row.payload);assert.equal(f.files.get(key).text.includes(body.customer.phone),false);
 const prior=f.state.sendCount;await f.request('/api/orders','POST',body);assert.equal(f.state.sendCount,prior,'uncertain delivery never retries automatically');
 f.state.failSend=false;assert.equal((await f.request('/api/admin/zalo-notifications/DHT-20261129-1234ABCD/retry','POST')).status,200);row=f.savedState().deliveries[0];assert.equal(row.status,'sent');assert.equal(row.attempts,2);assert.equal(row.payload,undefined);
});

test('failed checkout, historical receipts and disabled settings never send a new-order message',async()=>{
 const f=fixture();assert.equal(await f.request('/api/orders','POST',body),null);await f.enable();const prior=f.state.sendCount;
 f.state.failCheckout=true;assert.equal((await f.request('/api/orders','POST',body)).status,400);f.state.failCheckout=false;f.state.createdAt=()=>new Date(Date.now()-3600000).toISOString();
 assert.equal((await f.request('/api/orders','POST',body)).status,201);assert.equal(f.state.sendCount,prior);
});

test('preview and production state are isolated and storage failure leaves checkout available',async()=>{
 const f=fixture();await f.enable();assert.ok(f.files.has(key));assert.ok(!f.files.has('hueart-zalo/production/notifications.json'));
 f.state.blobDown=true;assert.equal(await f.request('/api/orders','POST',body),null);
});

test('stored token can discover a second account without exposing credentials to the browser',async()=>{
 const f=fixture();await f.enable();const verified=await f.request('/api/admin/zalo-notifications/connect','POST',{action:'verify'});assert.equal(verified.status,200);assert.equal((await verified.text()).includes(token),false);
 const found=await f.request('/api/admin/zalo-notifications/connect','POST',{action:'discover',code:'HUEART-ABCDEF123456',listen:true});assert.equal(found.status,200);assert.equal((await found.json()).chatId,'second-chat');
});

test('adding a tested second recipient keeps first recipient and active notification state',async()=>{
 const f=fixture();await f.enable();const result=await f.patch({version:2,enabled:false,chatId:'second-chat',phone:'0901234568',name:'Second owner',recipientMode:'add'});assert.equal(result.status,200);
 const settings=await result.json();assert.equal(settings.enabled,true);assert.deepEqual(settings.recipients.map(item=>item.chatId),['confirmed-chat','second-chat']);
 const before=f.state.sendCount;await f.request('/api/orders','POST',body);assert.equal(f.state.sendCount,before+2);
 assert.ok(f.savedState().deliveries[0].targets.every(target=>target.status==='sent'));
});

test('partial delivery failure retries only the failed recipient, not the successful account',async()=>{
 const f=fixture();await f.enable();await f.patch({version:2,enabled:false,chatId:'second-chat',recipientMode:'add'});f.state.failChat='second-chat';
 await f.request('/api/orders','POST',body);let row=f.savedState().deliveries[0];assert.equal(row.status,'failed');assert.deepEqual(row.targets.map(target=>target.status),['sent','failed']);
 const before=f.state.sendCount;f.state.failChat='';assert.equal((await f.request('/api/admin/zalo-notifications/DHT-20261129-1234ABCD/retry','POST')).status,200);assert.equal(f.state.sendCount,before+1);
 row=f.savedState().deliveries[0];assert.equal(row.status,'sent');assert.equal(row.payload,undefined);
});

test('duplicate accounts and failed new-recipient tests never replace or pause the first recipient',async()=>{
 const f=fixture();await f.enable();assert.equal((await f.patch({version:2,enabled:false,chatId:'confirmed-chat',recipientMode:'add'})).status,409);
 f.state.failChat='second-chat';assert.equal((await f.patch({version:2,enabled:false,chatId:'second-chat',recipientMode:'add'})).status,502);
 assert.equal(f.savedState().enabled,true);assert.equal(f.savedState().recipients.length,1);
});
