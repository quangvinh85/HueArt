import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {collectionGateway} from '../server/collection-gateway.generated.mjs';
import {revenueGateway} from '../server/revenue-gateway.generated.mjs';
const origin='https://shop.example',uuid='12345678-1234-4234-8234-123456789012',id='submission-'+uuid,reference='DHT-ART-12345678';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture',bridgeToken:'cd'.repeat(32),blobToken:'fixture',environment:'preview'};
function fixture(){
 const files=new Map(),rows=[],calls=[];let revision=0,reads=0,version=0,collection='perfume-river';
 const faults={manifest:false,lostAck:false,conflict:false,defer:null};
 const operations={
  async get(key,options){reads++;assert.equal(options.access,'private');assert.equal(options.useCache,false);assert.equal(options.headers['Accept-Encoding'],'identity');const f=files.get(key);return f?{statusCode:200,blob:{etag:f.etag},stream:new Blob([f.text]).stream()}:null;},
  async put(key,text,options){
   const manifest=key.includes('hueart-collections/');if(manifest&&faults.manifest)throw new Error('offline');
   const f=files.get(key);if(faults.conflict&&manifest){faults.conflict=false;throw new BlobPreconditionFailedError();}
   if((options.ifMatch&&f?.etag!==options.ifMatch)||(f&&!options.allowOverwrite))throw new BlobPreconditionFailedError();
   files.set(key,{text,etag:'etag-'+(++revision)});if(manifest&&faults.lostAck){faults.lostAck=false;throw new Error('lost acknowledgement');}return {};
  },
 };
 const send=async(url,init)=>{
  const path=new URL(url).pathname;calls.push(path);
  const authorized=init.headers.get('Cookie')==='__Host-hueart_admin='+('ab'.repeat(32));
  if(path==='/api/session')return Response.json({isAdmin:authorized,role:authorized?'admin':null,username:'vinhhuong119'});
  if(path.startsWith('/api/admin/')&&!authorized)return Response.json({error:'sign in'},{status:401});
  if(path==='/api/submissions'){
   const form=await new Request(url,init).formData(),meta=JSON.parse(form.get('metadata'));assert.notEqual(meta.collection,'landscapes','legacy backend does not support landscapes');
   if(!rows.length)rows.push({id:uuid,reference,collection:meta.collection,createdAt:new Date().toISOString(),revenueTerms:{version:'2026-11-07-v2'}});
   return Response.json({reference},{status:201});
  }
  if(path==='/api/admin/submissions')return Response.json({submissions:rows});
  if(path==='/api/admin/submissions/'+uuid)return Response.json({...rows[0],status:'accepted'});
  if(path==='/api/catalog')return Response.json({artworks:[{id,collection},{id:'original-art',collection:'imperial-echoes'}]});
  if(path==='/api/admin/catalog')return Response.json({items:[{artwork:{id,collection},version}]});
  if(path==='/api/admin/catalog/'+id){
   const input=JSON.parse(new TextDecoder().decode(init.body));assert.notEqual(input.collection,'landscapes');
   if(input.version!==version)return Response.json({error:'conflict'},{status:409});
   version++;collection=input.collection;
   if(faults.defer&&input.version===0){faults.defer.started();await faults.defer.promise;}
   return Response.json({ok:true});
  }
  throw new Error('Unexpected route '+path);
 };
 const request=async(path,{method='GET',body,auth=true,headers={}}={})=>{
  const req=new Request(origin+path,{method,headers:{Origin:origin,...(auth?{Cookie:'__Host-hueart_admin='+('ab'.repeat(32))}:{}),...headers},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})});
  return await revenueGateway(req,config,send,operations)||await collectionGateway(req,config,send,operations);
 };
 const key=crypto.randomUUID();
 function upload(category='landscapes'){
  const form=new FormData();form.append('image',new File([new Uint8Array([255,216,255,100])],'photo.jpg',{type:'image/jpeg'}));form.append('metadata',JSON.stringify({submissionKey:key,collection:category,rightsConfirmed:true,revenueTermsAccepted:true,revenueTermsVersion:'2026-11-29-v3'}));return request('/api/submissions',{method:'POST',body:form});
 }
 const save=(collection,version)=>request('/api/admin/catalog/'+id,{method:'PATCH',body:{action:'save',collection,version}});
 const publicCollection=async()=>{const r=await request('/api/catalog');assert.equal(r.status,200);return (await r.json()).artworks[0].collection;};
 return {files,rows,calls,faults,request,upload,save,publicCollection,reads:()=>reads};
}

test('landscape submission survives the four-category backend, review and both catalogues',async()=>{
 const f=fixture();assert.equal((await f.upload()).status,201);assert.equal(f.rows[0].collection,'perfume-river');
 const listed=await (await f.request('/api/admin/submissions')).json();assert.equal(listed.submissions[0].collection,'landscapes');assert.equal(listed.submissions[0].revenueTerms.photographerPercent,70);
 assert.equal((await f.request('/api/admin/submissions/'+uuid,{method:'PATCH',body:{status:'accepted'}})).status,200);
 assert.equal(await f.publicCollection(),'landscapes');
 const admin=await (await f.request('/api/admin/catalog')).json();assert.equal(admin.items[0].artwork.collection,'landscapes');
 const before=f.reads(),catalog=await (await f.request('/api/catalog')).json();assert.equal(f.reads()-before,1);assert.equal(catalog.artworks[1].collection,'imperial-echoes');
});

test('a failed category write blocks approval until the same upload repairs the receipt',async()=>{
 const f=fixture();f.faults.manifest=true;assert.equal((await f.upload()).status,503);assert.equal(f.rows.length,1);
 assert.equal((await f.request('/api/admin/submissions/'+uuid,{method:'PATCH',body:{status:'accepted'}})).status,409);
 f.faults.manifest=false;assert.equal((await f.upload()).status,201);assert.equal(f.rows.length,1);assert.equal(await f.publicCollection(),'landscapes');
});

test('replayed uploads preserve later admin collection changes and reject altered initial category',async()=>{
 const f=fixture();await f.upload();assert.equal((await f.save('living-traditions',0)).status,200);assert.equal(await f.publicCollection(),'living-traditions');
 assert.equal((await f.upload()).status,201);assert.equal(await f.publicCollection(),'living-traditions');assert.equal((await f.upload('perfume-river')).status,409);
});

test('all existing categories and pre-adapter catalogues remain unchanged',async()=>{
 for(const c of ['imperial-echoes','perfume-river','living-traditions','poetic-monochrome']){const f=fixture();assert.equal((await f.upload(c)).status,201);assert.equal(await f.publicCollection(),c);}
 const f=fixture();assert.equal(await f.publicCollection(),'perfume-river');assert.equal((await f.upload('invalid')).status,400);assert.equal(f.rows.length,0);
});

test('unauthenticated and cross-site admin writes cannot access storage',async()=>{
 const f=fixture();assert.equal((await f.request('/api/admin/catalog',{auth:false})).status,401);assert.equal(f.reads(),0);
 assert.equal((await f.request('/api/admin/catalog/'+id,{auth:false,method:'PATCH',body:{action:'save',version:0,collection:'landscapes'}})).status,401);assert.equal(f.reads(),0);
 assert.equal((await f.request('/api/admin/catalog/'+id,{method:'PATCH',headers:{Origin:'https://evil.example'},body:{action:'save',version:0,collection:'landscapes'}})).status,403);assert.equal(f.reads(),0);
});

test('lost storage acknowledgement and CAS conflicts are safe to retry',async()=>{
 const f=fixture();f.faults.lostAck=true;assert.equal((await f.upload()).status,201);f.faults.conflict=true;assert.equal((await f.save('imperial-echoes',0)).status,200);assert.equal(await f.publicCollection(),'imperial-echoes');
});

test('admin metadata save reports partial collection failure and a fresh version can repair it',async()=>{
 const f=fixture();await f.upload();f.faults.manifest=true;
 const result=await(await f.save('living-traditions',0)).json();assert.equal(result.collectionSaved,false);assert.match(result.error,/mở lại ảnh/);assert.equal(await f.publicCollection(),'landscapes');
 f.faults.manifest=false;assert.equal((await f.save('living-traditions',0)).status,409);assert.equal((await f.save('living-traditions',1)).status,200);assert.equal(await f.publicCollection(),'living-traditions');
});

test('an earlier delayed metadata acknowledgement cannot undo a later category save',async()=>{
 const f=fixture();await f.upload();let release,started;
 const pending=new Promise(r=>started=r);f.faults.defer={promise:new Promise(r=>release=r),started};
 const first=f.save('imperial-echoes',0);await pending;assert.equal((await f.save('living-traditions',1)).status,200);release();assert.equal((await first).status,200);assert.equal(await f.publicCollection(),'living-traditions');
});
