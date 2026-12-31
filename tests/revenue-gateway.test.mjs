import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {revenueGateway} from '../server/revenue-gateway.generated.mjs';
const origin='https://shop.example',id='12345678-1234-4234-8234-123456789012',reference='DHT-ART-1234ABCD';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture',bridgeToken:'cd'.repeat(32),blobToken:'fixture-private-token',environment:'preview'};
const prefix='hueart-consents/'+createHash('sha256').update(config.backendUrl).digest('hex').slice(0,16)+'/';
const current={version:'2026-11-29-v3',totalFeePercent:30,associationFundPercent:0,associationFundName:'',administrationPercent:30,photographerPercent:70};
const oldTerms={version:'2026-11-07-v2',totalFeePercent:20,associationFundPercent:10,administrationPercent:10,photographerPercent:80,acceptedAt:'2026-01-01T00:00:00.000Z'};
function fixture(){
 const files=new Map(),rows=[],calls=[];let reads=0;
 const state={failReceipt:false,lostResponse:false,rejected:false};
 const operations={async get(key,options){reads++;assert.equal(options.access,'private');assert.equal(options.useCache,false);const text=files.get(key);return text?{statusCode:200,blob:{etag:'fixture'},stream:new ReadableStream({start(c){c.enqueue(Buffer.from(text));c.close();}})}:null;},async put(key,text,options){assert.equal(options.access,'private');assert.equal(options.allowOverwrite,false);if(files.has(key))throw new Error('already exists');if(state.failReceipt&&key.endsWith(reference+'.json'))throw new Error('fixture failure');files.set(key,text);if(state.lostResponse&&key.endsWith(reference+'.json'))throw new Error('lost response');return {};}};
 const send=async(url,init)=>{
  const path=new URL(url).pathname;calls.push(path);assert.equal(new URL(url).origin,config.backendUrl);
  if(path==='/api/submissions'){
   if(state.rejected)return Response.json({error:'fixture invalid image'},{status:400});
   const req=new Request(url,init),form=await req.formData(),meta=JSON.parse(form.get('metadata'));assert.equal(meta.revenueTermsVersion,'2026-11-07-v2');assert.deepEqual(Array.from(new Uint8Array(await form.get('image').arrayBuffer())),[255,216,255,100]);
   if(!rows.length)rows.push({id,reference,createdAt:new Date().toISOString(),revenueTerms:{...oldTerms,acceptedAt:new Date().toISOString()}});
   return Response.json({reference},{status:rows.length===1?201:200});
  }
  if(!init.headers.get('Cookie')?.includes('ab'.repeat(32)))return Response.json({error:'sign in'},{status:401});
  if(path==='/api/admin/submissions')return Response.json({submissions:rows});
  if(path==='/api/admin/submissions/'+id&&init.method==='PATCH')return Response.json({...rows[0],status:JSON.parse(new TextDecoder().decode(init.body)).status});
  throw new Error('Unexpected route');
 };
 const metadata={collection:'imperial-echoes',submissionKey:crypto.randomUUID(),title:'Ảnh thử',authorName:'Tác giả riêng tư',authorPhone:'0901234567',rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:current.version};
 function request(path,method='GET',body,headers={}){return revenueGateway(new Request(origin+path,{method,headers:{Origin:origin,Cookie:'__Host-hueart_admin='+('ab'.repeat(32)),...headers},...(body?{body}:{})}),config,send,operations);}
 function upload(changes={},headers={}){const form=new FormData();form.append('image',new File([new Uint8Array([255,216,255,100])],'photo.jpg',{type:'image/jpeg'}));form.append('metadata',JSON.stringify({...metadata,...changes}));return request('/api/submissions','POST',form,headers);}
 return {files,rows,calls,state,request,upload,metadata,reads:()=>reads};
}

test('new contributor consent is 70/30, fixed by server, and multipart image bytes remain intact',async()=>{
 const f=fixture(),before=Date.now();const r=await f.upload({revenueTerms:{photographerPercent:100,totalFeePercent:0}});assert.equal(r.status,201);
 const stored=JSON.parse(f.files.get(prefix+reference+'.json'));for(const[key,value]of Object.entries(current))assert.equal(stored[key],value);assert.ok(Date.parse(stored.acceptedAt)>=before);assert.equal(f.files.get(prefix+reference+'.json').includes(f.metadata.authorPhone),false);
 const shown=(await(await f.request('/api/admin/submissions')).json()).submissions[0];assert.equal(shown.revenueTerms.photographerPercent,70);assert.equal(shown.revenueTerms.administrationPercent,30);assert.equal(shown.revenueTerms.associationFundPercent,0);
});

test('old browser consent and missing agreement are rejected before legacy upload',async()=>{
 const f=fixture();assert.equal((await f.upload({revenueTermsAccepted:false})).status,400);assert.equal((await f.upload({revenueTermsVersion:oldTerms.version})).status,409);assert.equal((await f.upload({}, {Origin:'https://evil.example'})).status,403);assert.equal(f.calls.length,0);assert.equal(f.files.size,0);
});

test('historical 80/20 consent is preserved without rewriting legacy rows',async()=>{
 const f=fixture();f.rows.push({id,reference,createdAt:'2026-01-01T00:00:00.000Z',revenueTerms:{...oldTerms}});const r=await f.request('/api/admin/submissions');assert.deepEqual((await r.json()).submissions[0].revenueTerms,oldTerms);assert.equal(f.files.size,0);
});

test('missing new consent after storage failure blocks approval and idempotent upload retry repairs it',async()=>{
 const f=fixture();f.state.failReceipt=true;assert.equal((await f.upload()).status,503);assert.equal(f.rows.length,1);
 const row=(await(await f.request('/api/admin/submissions')).json()).submissions[0];assert.equal(row.revenueTerms,null);assert.equal(row.revenueTermsPending,true);
 assert.equal((await f.request('/api/admin/submissions/'+id,'PATCH',JSON.stringify({status:'accepted',version:1}))).status,409);
 f.state.failReceipt=false;assert.equal((await f.upload()).status,201);assert.equal(f.rows.length,1);const approved=await f.request('/api/admin/submissions/'+id,'PATCH',JSON.stringify({status:'accepted',version:1}));assert.equal(approved.status,200);assert.equal((await approved.json()).revenueTerms.photographerPercent,70);
});

test('lost Blob acknowledgement is recovered and repeated upload preserves the first consent timestamp',async()=>{
 const f=fixture();f.state.lostResponse=true;assert.equal((await f.upload()).status,201);const first=f.files.get(prefix+reference+'.json');assert.equal((await f.upload()).status,201);assert.equal(f.files.get(prefix+reference+'.json'),first);
});

test('rejected upstream upload never writes a successful consent receipt',async()=>{
 const f=fixture();f.state.rejected=true;assert.equal((await f.upload()).status,400);assert.equal(f.files.has(prefix+reference+'.json'),false);
});

test('unauthenticated admin reads cannot access consent storage and existing references cannot be overwritten',async()=>{
 const f=fixture();assert.equal((await f.request('/api/admin/submissions','GET',undefined,{Cookie:''})).status,401);assert.equal(f.reads(),0);
 await f.upload();assert.equal((await f.upload({submissionKey:crypto.randomUUID()})).status,409);
});

test('unrelated routes and admin image uploads stay on their existing backend paths',async()=>{
 const f=fixture();assert.equal(await f.request('/api/admin/artworks'),null);assert.equal(await f.request('/api/admin/submissions/'+id+'/image'),null);assert.equal(f.calls.length,0);
});
