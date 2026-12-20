import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {DatabaseSync} from 'node:sqlite';
import {pbkdf2Sync} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {libraryPricingGateway} from '../server/library-pricing-gateway.generated.mjs';
import {proxyApi} from '../.work-tests/vercel-proxy.mjs';
import worker from '../.work-tests/vercel-worker.mjs';

const origin='https://shop.example',id='12345678-1234-4234-8234-123456789abc',artworkId='submission-'+id;
const route='/api/admin/library-prices/'+artworkId;
const note='Thêm trực tiếp từ thư viện admin';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture-service',bridgeToken:'cd'.repeat(32),blobToken:'fixture-private-token'};
const cookie=role=>'__Host-hueart_admin='+({admin:'ab',staff:'cd',temporary:'ef'}[role]||'aa').repeat(32);
const oldPrices={copyright:1000,'high-resolution':500,'framed-print':700};
const prices={copyright:10000,'high-resolution':5000,'framed-print':3000};
const request=(method='GET',body,role='admin',headers={})=>new Request(origin+route,{method,headers:{Origin:origin,Cookie:cookie(role),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});

function fixture(){
 const files=new Map(),calls=[],row={id,status:'accepted',version:1,adminNote:note,pricesCents:{...oldPrices}};
 const state={source:'admin',deleted:false,hidden:false,mismatch:false,backendUnknown:false,invalidAck:false,failClaim:false,failConfirmation:false,lostClaimAck:false,lostConfirmationAck:false,etag:0};
 const operations={
  async get(key,options){
   calls.push({op:'get',key,options});
   if(state.initialReaders&&state.initialReaders.readers<2){const sync=state.initialReaders;if(++sync.readers===2)sync.release();await sync.promise;return null;}
   const file=files.get(key);if(!file)return null;
   assert.equal(options.access,'private');assert.equal(options.useCache,false);
   assert.equal(options.headers?.['Accept-Encoding'],'identity','optimistic writes need a strong ETag');
   return {statusCode:200,blob:{etag:file.etag},stream:new ReadableStream({start(controller){controller.enqueue(file.bytes);controller.close();}})};
  },
  async put(key,body,options){
   calls.push({op:'put',key,options});assert.equal(options.access,'private');assert.equal(options.token,config.blobToken);
   const confirmed=calls.some(call=>call.op==='committed');
   if(state.failClaim&&!confirmed)throw new Error('Claim storage unavailable');
   if(state.failConfirmation&&confirmed)throw new Error('Confirmation storage unavailable');
   const previous=files.get(key);
   if(options.ifMatch&&previous?.etag!==options.ifMatch)throw new BlobPreconditionFailedError();
   if(previous&&!options.ifMatch&&!options.allowOverwrite){if(state.genericCreateConflict)throw new Error('Create-only write failed after a concurrent claim');throw new BlobPreconditionFailedError();}
   const bytes=typeof body==='string'?Buffer.from(body):new Uint8Array(body),etag='revision-'+(++state.etag);
   files.set(key,{bytes,etag});
   if(!confirmed&&state.lostClaimAck){state.lostClaimAck=false;throw new Error('Lost claim acknowledgement');}
   if(confirmed&&state.lostConfirmationAck){state.lostConfirmationAck=false;throw new Error('Lost confirmation acknowledgement');}
   return {etag};
  },
 };
 const send=async(url,init)=>{
  const target=new URL(url),path=target.pathname;calls.push({op:'legacy',path,method:init.method});
  assert.equal(target.origin,config.backendUrl);assert.equal(init.headers.get('Authorization'),'Bearer '+config.bridgeToken);
  const credential=init.headers.get('Cookie'),role=credential===cookie('admin')?'admin':credential===cookie('staff')||credential===cookie('temporary')?'sub-admin':null;
  if(path==='/api/session')return Response.json({isAdmin:Boolean(role),role,mustChangePassword:credential===cookie('temporary'),username:role==='admin'?'vinhhuong119':'fixture-staff'});
  if(!role)return Response.json({error:'Sign in'},{status:401});
  if(path==='/api/admin/catalog'){
   assert.equal(target.searchParams.get('q'),artworkId);
   return Response.json({items:[{source:state.source,hidden:state.hidden,deleted:state.deleted,version:19,artwork:{id:state.mismatch?'submission-'+crypto.randomUUID():artworkId,titles:{vi:'Ảnh Lê Tấn Thanh',en:'Hue photo',fr:'Photo de Hué'},pricesCents:{...row.pricesCents},imageUrl:'/api/catalog/'+id+'/preview',photographer:'LÊ TẤN THANH'}}]});
  }
  if(path==='/api/admin/submissions/'+id&&init.method==='PATCH'){
   if(state.beforePatch)await state.beforePatch();
   const input=JSON.parse(new TextDecoder().decode(init.body));calls.push({op:'patch',input});
   if(input.version!==row.version)return Response.json({error:'Hồ sơ đã thay đổi. Vui lòng tải lại.'},{status:409});
   assert.equal(input.status,'accepted');assert.equal(input.adminNote,note);
   Object.assign(row,{status:input.status,adminNote:input.adminNote,version:row.version+1,pricesCents:input.pricesCents});calls.push({op:'committed'});
   if(state.backendUnknown)throw new Error('Lost backend response after commit');
   return Response.json(state.invalidAck?{...row,pricesCents:oldPrices}:{...row});
  }
  throw new Error('Unexpected legacy route '+path);
 };
 const call=(method='GET',body,role='admin',headers={},overrides={})=>libraryPricingGateway(request(method,body,role,headers),{...config,...overrides},send,operations);
 const save=(version=1,values=prices,role='admin',operationId=crypto.randomUUID())=>call('PATCH',{version,pricesCents:values,operationId},role);
 return {files,calls,row,state,operations,send,call,save};
}

test('library pricing gateway only handles its own admin-upload route',async()=>{
 const f=fixture();
 for(const path of ['/api/catalog','/api/orders','/api/admin/catalog','/api/admin/submissions']){
  assert.equal(await libraryPricingGateway(new Request(origin+path),config,f.send,f.operations),null);
 }
 assert.equal(f.calls.length,0);
});

test('admin and sub-admin bootstrap pristine admin-upload rows then save actual backend prices',async()=>{
 for(const role of ['admin','staff']){
  const f=fixture(),initial=await(await f.call('GET',undefined,role)).json();
  assert.equal(initial.id,id);assert.equal(initial.version,1);assert.equal(initial.canSave,true);assert.deepEqual(initial.pricesCents,oldPrices);
  const response=await f.save(1,prices,role);assert.equal(response.status,200);const saved=await response.json();
  assert.equal(saved.version,2);assert.deepEqual(saved.pricesCents,prices);assert.equal(typeof saved.repairReceipt,'string');
  assert.deepEqual(f.row.pricesCents,prices);assert.equal(f.row.adminNote,note);assert.equal(f.row.status,'accepted');
  const reopened=await(await f.call('GET',undefined,role)).json();assert.equal(reopened.version,2);assert.equal(reopened.canSave,true);assert.deepEqual(reopened.pricesCents,prices);
  const changed={...prices,'high-resolution':1234};assert.equal((await f.save(2,changed,role)).status,200);assert.deepEqual(f.row.pricesCents,changed);assert.equal(f.row.version,3);
 }
});

test('authentication, password changes and same-origin checks precede persistence or price writes',async()=>{
 const f=fixture();
 assert.equal((await f.call('GET',undefined,'invalid')).status,401);
 assert.equal((await f.call('GET',undefined,'temporary')).status,403);
 assert.equal((await f.call('PATCH',{version:1,pricesCents:prices,operationId:crypto.randomUUID()},'admin',{Origin:'https://other.example'})).status,403);
 assert.equal((await f.call('POST',{receipt:'invalid'},'staff',{Origin:'https://other.example'})).status,403);
 assert.equal(f.calls.filter(call=>call.op==='put'||call.op==='patch').length,0);
});

test('exact catalogue identity and admin-upload source prevent editing originals, unrelated IDs or trash',async()=>{
 for(const changes of [{source:'original'},{source:'submission'},{deleted:true},{mismatch:true}]){
  const f=fixture();Object.assign(f.state,changes);const response=await f.save();assert.ok(response.status>=400&&response.status<500);
  assert.equal(f.calls.filter(call=>call.op==='patch'||call.op==='put').length,0);
 }
});

test('invalid cents, operation IDs and stale bootstrap versions cannot change prices',async()=>{
 const f=fixture();
 for(const value of [0,-1,1.5,1000001,'100',NaN]){
  const response=await f.save(1,{...prices,copyright:value});assert.equal(response.status,400);
 }
 assert.equal((await f.call('PATCH',{version:1,pricesCents:prices,operationId:'not-a-uuid'})).status,400);
 assert.equal(f.calls.filter(call=>call.op==='put'||call.op==='patch').length,0);
 f.row.version=3;f.row.adminNote='Unknown existing note';
 assert.equal((await f.save(3)).status,409,'a caller cannot choose an unconfirmed backend version');
 assert.equal(f.calls.filter(call=>call.op==='patch').length,0);
 assert.equal((await f.save()).status,409);assert.equal(f.row.adminNote,'Unknown existing note');assert.deepEqual(f.row.pricesCents,oldPrices);
 assert.equal(f.calls.filter(call=>call.op==='patch').length,1,'never probe later backend versions');
});

test('Blob claim failures prevent the backend mutation and missing storage cannot fall back to unsafe writes',async()=>{
 const f=fixture();f.state.failClaim=true;
 assert.equal((await f.save()).status,503);assert.equal(f.calls.filter(call=>call.op==='patch').length,0);
 assert.equal((await f.call('PATCH',{version:1,pricesCents:prices,operationId:crypto.randomUUID()},'admin',{}, {blobToken:undefined})).status,503);
 assert.equal(f.calls.filter(call=>call.op==='patch').length,0);
});

test('parallel price edits share backend state and only one initial version can commit',async()=>{
 const f=fixture(),other={...prices,copyright:2222};
 const results=await Promise.all([f.save(1,prices,'admin'),f.save(1,other,'staff')]);
 assert.equal(results.filter(result=>result.status===200).length,1);
 assert.equal(f.calls.filter(call=>call.op==='committed').length,1);assert.equal(f.row.version,2);
 assert.ok(results.filter(result=>result.status!==200).every(result=>[409,423,503].includes(result.status)));
 const current=await(await f.call()).json();assert.equal(current.version,2);assert.deepEqual(current.pricesCents,f.row.pricesCents);
});

test('a duplicate in-flight operation never dispatches another backend mutation; confirmed replay only returns its receipt',async()=>{
 const f=fixture(),operationId=crypto.randomUUID();let release,entered,dispatches=0;
 const held=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
 f.state.beforePatch=async()=>{if(++dispatches===1){entered();await held;}};
 const first=f.save(1,prices,'admin',operationId);await started;
 let duplicate;
 try{duplicate=await f.save(1,prices,'staff',operationId);assert.equal(duplicate.status,409);}finally{release();}
 assert.equal((await first).status,200);assert.equal(f.calls.filter(call=>call.op==='committed').length,1);
 const replay=await f.save(1,prices,'staff',operationId);assert.equal(replay.status,200);
 assert.equal(f.calls.filter(call=>call.op==='patch').length,1,'confirmed acknowledgement replay does not submit again');
});

test('lost create acknowledgements cannot transfer dispatch ownership between two requests sharing one operation ID',async()=>{
 const f=fixture(),operationId=crypto.randomUUID();let openReads,release,entered,dispatches=0;
 f.state.initialReaders={readers:0,promise:new Promise(resolve=>{openReads=resolve;}),release:()=>openReads()};
 f.state.genericCreateConflict=true;
 const held=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
 f.state.beforePatch=async()=>{if(++dispatches===1){entered();await held;}};
 const first=f.save(1,prices,'admin',operationId),second=f.save(1,prices,'staff',operationId);await started;
 try{const rejected=await Promise.race([first,second]);assert.ok([409,503].includes(rejected.status));}finally{release();}
 const results=await Promise.all([first,second]);assert.equal(results.filter(result=>result.status===200).length,1);
 assert.equal(f.calls.filter(call=>call.op==='patch').length,1,'only the HTTP invocation that owns the recorded claim dispatches');
});

test('lost Blob acknowledgements recover recorded claims and confirmations without repeating the backend save',async()=>{
 for(const flag of ['lostClaimAck','lostConfirmationAck']){
  const f=fixture();f.state[flag]=true;
  const response=await f.save();assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.version,2);
  assert.equal(f.calls.filter(call=>call.op==='committed').length,1);
  const current=await(await f.call()).json();assert.equal(current.version,2);assert.equal(current.canSave,true);
 }
});

test('an acknowledged save can repair failed Blob confirmation using its receipt without any further backend PATCH',async()=>{
 const f=fixture();f.state.failConfirmation=true;
 const response=await f.save();assert.ok([200,503].includes(response.status));const saved=await response.json();assert.equal(typeof saved.repairReceipt,'string');
 assert.equal(saved.repairPending,true);assert.deepEqual(f.row.pricesCents,prices);
 const blocked=await(await f.call()).json();assert.equal(blocked.canSave,false);
 const before=f.calls.filter(call=>call.op==='patch').length;f.state.failConfirmation=false;
 assert.equal((await f.call('POST',{receipt:saved.repairReceipt},'staff')).status,200);
 assert.equal((await f.call('POST',{receipt:saved.repairReceipt})).status,200,'repair is idempotent');
 assert.equal(f.calls.filter(call=>call.op==='patch').length,before);
 const current=await(await f.call()).json();assert.equal(current.version,2);assert.equal(current.canSave,true);
});

test('repair receipts cannot be forged, used anonymously, expired or roll back a later confirmed version',async()=>{
 const f=fixture(),saved=await(await f.save()).json(),receipt=saved.repairReceipt;
 assert.equal((await f.call('POST',{receipt},'invalid')).status,401);
 assert.ok((await f.call('POST',{receipt:receipt+'x'})).status>=400);
 const now=Date.now;Date.now=()=>now()+8*86400000;
 try{assert.ok((await f.call('POST',{receipt})).status>=400);}finally{Date.now=now;}
 assert.equal((await f.save(2,{...prices,'high-resolution':1234})).status,200);
 assert.equal((await f.call('POST',{receipt})).status,200);
 const current=await(await f.call()).json();assert.equal(current.version,3);assert.equal(current.pricesCents['high-resolution'],1234);
 assert.equal(f.calls.filter(call=>call.op==='committed').length,2);
});

test('an unknown backend acknowledgement stays blocked and never infers a confirmed revision from catalogue prices',async()=>{
 const f=fixture();f.state.backendUnknown=true;const operationId=crypto.randomUUID();
 const response=await f.save(1,prices,'admin',operationId);assert.ok(response.status>=400);const body=await response.json();assert.equal(body.repairReceipt,undefined);
 assert.equal(f.row.version,2);assert.deepEqual(f.row.pricesCents,prices);
 const current=await(await f.call()).json();assert.equal(current.canSave,false);
 const different=await f.save(1,{...prices,copyright:3333});assert.ok([409,423,503].includes(different.status));
 assert.equal(f.calls.filter(call=>call.op==='committed').length,1);
});

test('confirmed snapshots stop accepting writes when trusted catalogue prices were changed elsewhere',async()=>{
 const f=fixture();assert.equal((await f.save()).status,200);
 f.row.version++;f.row.pricesCents={...prices,copyright:9999};f.row.adminNote='Edited elsewhere';
 const current=await(await f.call()).json();assert.equal(current.canSave,false);
 assert.ok((await f.save(2)).status>=400);assert.equal(f.row.adminNote,'Edited elsewhere');assert.equal(f.row.pricesCents.copyright,9999);
 assert.equal(f.calls.filter(call=>call.op==='committed').length,1);
});

test('damaged version storage never becomes an empty version-one bootstrap',async()=>{
 const f=fixture();assert.equal((await f.save()).status,200);
 for(const [key,file]of f.files)f.files.set(key,{...file,bytes:Buffer.from('{invalid-json')});
 assert.equal((await f.call()).status,503);assert.equal((await f.save(1)).status,503);
 assert.equal(f.calls.filter(call=>call.op==='committed').length,1);
});

test('legacy Worker/D1 catalogue and checkout use saved admin-upload prices, and historical orders remain unchanged',async()=>{
 const sqlite=new DatabaseSync(':memory:');
 for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
 const salt='02'.repeat(24),password='fixture-pricing-password',hash='pbkdf2-sha256$100000$'+salt+'$'+pbkdf2Sync(password,Buffer.from(salt,'hex'),100000,32,'sha256').toString('hex');
 const env={ADMIN_EMAIL:'owner@example.com',ADMIN_USERNAME:'fixture-owner',ADMIN_PASSWORD_HASH:hash,VERCEL_BRIDGE_TOKEN:config.bridgeToken,BUCKET:{async put(){},async get(){return null;},async delete(){}},DB:{prepare(sql){const statement=sqlite.prepare(sql);let values=[];return{bind(...next){values=next;return this;},async first(){return statement.get(...values)||null;},async all(){return{results:statement.all(...values)};},async run(){return{meta:{changes:Number(statement.run(...values).changes)}};}};}}};
 const send=(url,init)=>worker.fetch(new Request(url,init),env);
 const raw=(path,method='GET',body,credential)=>proxyApi(new Request(origin+path,{method,headers:{Origin:origin,...(credential?{Cookie:credential}:{}),...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),config,send);
 const login=await raw('/api/admin-auth/login','POST',{username:'fixture-owner',password});assert.equal(login.status,200);
 const credential=login.headers.getSetCookie().find(value=>value.includes('Max-Age=28800')).split(';')[0];
 const form=new FormData(),image=readFileSync(new URL('./fixtures/preview.jpg',import.meta.url));form.append('image',new File([image],'photo.jpg',{type:'image/jpeg'}));
 for(const size of [160,480,960])form.append('preview'+size,new File([image],'preview.jpg',{type:'image/jpeg'}));
 form.append('metadata',JSON.stringify({submissionKey:crypto.randomUUID(),title:'Ảnh Lê Tấn Thanh',authorName:'LÊ TẤN THANH',rightsConfirmed:true,collection:'imperial-echoes',publish:true}));
 const uploaded=await raw('/api/admin/artworks','POST',form,credential);assert.equal(uploaded.status,201);const artwork=(await uploaded.json()).artworkId;
 assert.equal((await(await raw('/api/admin/submissions','GET',undefined,credential)).json()).submissions.length,0,'admin uploads remain absent from the contributor listing');
 const checkout=()=>raw('/api/orders','POST',{checkoutKey:crypto.randomUUID(),items:[{artworkId:artwork,optionId:'high-resolution',quantity:1}],customer:{name:'Khách thử nghiệm',phone:'0901234567'},rightsAccepted:false});
 const before=await(await checkout()).json();assert.equal(before.subtotalCents,500);
 const f=fixture(),gatewayRequest=new Request(origin+'/api/admin/library-prices/'+artwork,{method:'PATCH',headers:{Origin:origin,Cookie:credential,'Content-Type':'application/json'},body:JSON.stringify({version:1,operationId:crypto.randomUUID(),pricesCents:prices})});
 const saved=await libraryPricingGateway(gatewayRequest,config,send,f.operations);assert.equal(saved.status,200);
 const stored=sqlite.prepare('SELECT admin_pricing_json,admin_note,status,version FROM artwork_submissions').get();assert.deepEqual(JSON.parse(stored.admin_pricing_json),prices);assert.equal(stored.admin_note,note);assert.equal(stored.status,'accepted');assert.equal(stored.version,2);
 const visible=(await(await raw('/api/catalog')).json()).artworks.find(item=>item.id===artwork);assert.deepEqual(visible.pricesCents,prices);
 assert.equal((await(await checkout()).json()).subtotalCents,5000);
 const old=sqlite.prepare('SELECT subtotal_cents FROM orders WHERE order_number = ?').get(before.orderNumber);assert.equal(old.subtotal_cents,500);
});
