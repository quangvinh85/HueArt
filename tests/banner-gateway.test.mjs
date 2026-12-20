import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {bannerGateway} from '../server/banner-gateway.generated.mjs';
const origin='https://shop.example',prefix='hueart-banners/preview/',manifest=prefix+'manifest.json';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture-service',bridgeToken:'cd'.repeat(32),blobToken:'fixture-private-token',prefix};
const cookie=role=>'__Host-hueart_admin='+({admin:'ab',staff:'cd',temporary:'ef'}[role]||'aa').repeat(32);
const oldSettings={version:7,eyebrow:{vi:'Giới thiệu cũ',en:'Old title',fr:'Ancien titre'},tagline:{vi:'Mô tả cũ',en:'Old text',fr:'Ancien texte'},backgroundArtworkId:'legacy-art'};
const image=jpeg.encode({width:1600,height:500,data:new Uint8Array(1600*500*4).fill(128)},70).data;
function fixture(){
 const files=new Map(),calls=[];let revision=0;const faults={conflict:false,lostResponse:false,sourceDown:false,initialReaders:null};
 const operations={
  async get(key,options){
   calls.push({op:'get',key,options});
   if(key===manifest&&faults.initialReaders){const sync=faults.initialReaders;if(++sync.readers<=2){if(sync.readers===2)sync.release();await sync.promise;return null;}}
   const file=files.get(key);if(!file)return null;
   const compressed=key===manifest&&file.bytes.length>1024&&options.headers?.['Accept-Encoding']!=='identity';
   return {statusCode:200,blob:{etag:compressed?'W/"'+file.etag+'"':file.etag},stream:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(file.bytes));controller.close();}})};
  },
  async put(key,body,options){
   calls.push({op:'put',key,options});assert.equal(options.access,'private');assert.equal(options.token,config.blobToken);
   const previous=files.get(key);
   if(key===manifest&&faults.conflict){faults.conflict=false;throw new BlobPreconditionFailedError();}
   if(options.ifMatch&&previous?.etag!==options.ifMatch)throw new BlobPreconditionFailedError();
   if(previous&&!options.ifMatch&&!options.allowOverwrite)throw new Error('Blob already exists');
   const bytes=typeof body==='string'?Buffer.from(body):new Uint8Array(body);files.set(key,{bytes,etag:'etag-'+(++revision)});
   if(key===manifest&&faults.lostResponse){faults.lostResponse=false;throw new Error('Lost response after write');}
   return {etag:'etag-'+revision};
  },
  async del(keys){for(const key of Array.isArray(keys)?keys:[keys]){calls.push({op:'del',key});files.delete(key);}},
 };
 const send=async(url,init)=>{
  const route=new URL(url).pathname;calls.push({op:'legacy',route,method:init.method});assert.equal(init.method,'GET','banner layer must never write to the legacy backend');
  assert.equal(init.headers.get('Authorization'),'Bearer '+config.bridgeToken);
  if(faults.sourceDown)throw new Error('Unavailable');
  if(route==='/api/session'){
   const value=init.headers.get('Cookie'),role=value===cookie('admin')?'admin':value===cookie('staff')||value===cookie('temporary')?'sub-admin':null;
   return Response.json({isAdmin:Boolean(role),role,mustChangePassword:value===cookie('temporary'),username:role==='admin'?'vinhhuong119':'fixture-staff'});
  }
  if(route==='/api/homepage-settings')return Response.json(oldSettings);
  if(route==='/api/catalog')return Response.json({artworks:[{id:'legacy-art'}]});
  throw new Error('Unexpected legacy request '+route);
 };
 const request=(path,{method='GET',role,body,headers={}}={})=>bannerGateway(new Request(origin+path,{method,headers:{Origin:origin,...(role?{Cookie:cookie(role)}:{}),...(body instanceof FormData?{}:body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),config,send,operations);
 const upload=(role='admin',name='Banner mùa thu')=>{const form=new FormData();form.append('name',name);form.append('image',new File([image],'banner.jpg',{type:'image/jpeg'}));return request('/api/admin/homepage-banners',{method:'POST',role,body:form});};
 return {files,calls,faults,request,upload};
}
test('gateway leaves orders, submissions, login and other legacy APIs untouched',async()=>{
 const f=fixture();for(const path of ['/api/orders','/api/submissions','/api/session','/api/admin/orders','/api/admin-auth/login'])assert.equal(await f.request(path),null);
 assert.equal(f.calls.length,0);
 assert.deepEqual(await(await f.request('/api/homepage-settings')).json(),{...oldSettings,backgroundBannerId:'',backgroundBannerUrl:''});
});

test('legacy saved banners are served as 1600x500 with cache-busted URLs and originals unchanged',async()=>{
 const f=fixture(),banner=await(await f.upload()).json();
 const legacy=jpeg.encode({width:1600,height:900,data:new Uint8Array(1600*900*4).fill(128)},70).data;
 const oldThumb=jpeg.encode({width:320,height:180,data:new Uint8Array(320*180*4).fill(128)},70).data;
 f.files.get(prefix+banner.id+'.jpg').bytes=legacy;f.files.get(prefix+banner.id+'-thumb.jpg').bytes=oldThumb;
 const file=f.files.get(manifest),state=JSON.parse(file.bytes);state.banners[0].height=900;state.settings={...oldSettings,backgroundBannerId:banner.id};file.bytes=Buffer.from(JSON.stringify(state));
 const before=f.calls.filter(call=>call.op==='put').length;
 const settings=await(await f.request('/api/homepage-settings')).json();assert.match(settings.backgroundBannerUrl,/format=wide-v1/);
 const full=jpeg.decode(Buffer.from(await(await f.request(settings.backgroundBannerUrl)).arrayBuffer()));assert.deepEqual([full.width,full.height],[1600,500]);
 const library=await(await f.request('/api/admin/homepage-banners',{role:'admin'})).json();assert.equal(library.banners[0].height,500);
 const thumb=jpeg.decode(Buffer.from(await(await f.request(library.banners[0].thumbnailUrl)).arrayBuffer()));assert.deepEqual([thumb.width,thumb.height],[320,100]);
 assert.deepEqual(f.files.get(prefix+banner.id+'.jpg').bytes,legacy);assert.equal(f.calls.filter(call=>call.op==='put').length,before);
});
test('all banner writes require a valid old admin/sub-admin session and same-origin requests',async()=>{
 const f=fixture();assert.equal((await f.upload('invalid')).status,401);assert.equal((await f.upload('temporary')).status,403);
 assert.equal(f.calls.filter(call=>call.op==='put'||call.op==='get').length,0);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:oldSettings,headers:{Origin:'https://evil.example'}})).status,403);
 f.faults.sourceDown=true;assert.equal((await f.upload('staff')).status,503);
 assert.equal(f.calls.filter(call=>call.op==='put').length,0);
});
test('admin uploads, sub-admin reuses and saves banners without changing legacy data',async()=>{
 const f=fixture(),response=await f.upload();assert.equal(response.status,201);const banner=await response.json();
 assert.equal(banner.width,1600);assert.equal(banner.height,500);
 const full=jpeg.decode(f.files.get(prefix+banner.id+'.jpg').bytes),thumb=jpeg.decode(f.files.get(prefix+banner.id+'-thumb.jpg').bytes);
 assert.deepEqual([full.width,full.height,thumb.width,thumb.height],[1600,500,320,100]);
 assert.equal('creator' in banner,false);assert.equal('fingerprint' in banner,false);assert.equal('bytes' in banner,false);
 assert.equal((await(await f.request('/api/admin/homepage-banners',{role:'staff'})).json()).banners.length,1);
 assert.equal((await(await f.request('/api/homepage-settings')).json()).backgroundBannerId,'','upload is draft only');
 const saved=await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'staff',body:{...oldSettings,backgroundBannerId:banner.id,backgroundBannerUrl:'https://evil.example'}});
 assert.equal(saved.status,200);const settings=await saved.json();assert.equal(settings.version,8);assert.equal(settings.backgroundBannerUrl,banner.imageUrl);
 assert.equal((await(await f.request('/api/homepage-settings')).json()).backgroundBannerUrl,banner.imageUrl);
 assert.equal((await f.upload()).status,200,'retry deduplicates identical upload');
 assert.equal((await(await f.request('/api/admin/homepage-banners',{role:'admin'})).json()).banners.length,1);
 assert.equal((await f.request(banner.imageUrl)).status,200);assert.equal((await f.request(banner.thumbnailUrl)).status,200);
 assert.equal((await f.request(banner.imageUrl,{method:'HEAD'})).status,200);
 const restored=await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:{...settings,backgroundBannerId:''}});assert.equal(restored.status,200);
 assert.equal((await(await f.request('/api/admin/homepage-banners',{role:'admin'})).json()).banners.length,1,'previous banner remains saved');
 assert.equal(f.calls.filter(call=>call.op==='legacy'&&call.method!=='GET').length,0);
});
test('stale settings, unknown banner IDs and arbitrary public image keys are rejected',async()=>{
 const f=fixture(),banner=await(await f.upload()).json();
 const saved=await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:{...oldSettings,backgroundBannerId:banner.id}});assert.equal(saved.status,200);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:oldSettings})).status,409);
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:{...await saved.json(),backgroundBannerId:crypto.randomUUID()}})).status,400);
 assert.equal((await f.request('/api/homepage-banners/'+crypto.randomUUID())).status,404);
 assert.equal(await f.request('/api/homepage-banners/../../original'),null);
});
test('conditional manifest writes prevent concurrent uploads from losing saved banners',async()=>{
 const f=fixture();let release;const promise=new Promise(resolve=>{release=resolve;});f.faults.initialReaders={readers:0,promise,release};
 const results=await Promise.all([f.upload('admin','First'),f.upload('staff','Second')]);
 assert.deepEqual(results.map(response=>response.status).sort(),[201,409]);
 f.faults.initialReaders=null;
 const state=await(await f.request('/api/admin/homepage-banners',{role:'admin'})).json();assert.equal(state.banners.length,1);
 assert.equal((await f.request(state.banners[0].imageUrl)).status,200);
 assert.equal([...f.files.keys()].filter(key=>key.endsWith('.jpg')).length,2,'only the conflicting request files are cleaned up');
});
test('lost manifest response preserves a successfully saved banner',async()=>{
 const f=fixture();f.faults.lostResponse=true;const response=await f.upload();assert.equal(response.status,201);const banner=await response.json();
 assert.equal((await f.request(banner.imageUrl)).status,200);assert.equal(f.calls.some(call=>call.op==='del'),false);
});
test('preview and production prefixes cannot be redirected by user-supplied data',async()=>{
 const response=await bannerGateway(new Request(origin+'/api/homepage-settings'),{...config,prefix:'../../production/'});assert.equal(response.status,503);
});

test('retention keeps five banners, preserves the live background and removes retired image files',async()=>{
 const f=fixture(),first=await(await f.upload('admin','First live')).json();
 assert.equal((await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:{...oldSettings,backgroundBannerId:first.id}})).status,200);
 const ids=[];for(let i=0;i<6;i++){const response=await f.upload('admin','New '+i);assert.equal(response.status,201);ids.push((await response.json()).id);}
 const gallery=(await(await f.request('/api/admin/homepage-banners',{role:'admin'})).json()).banners;
 assert.equal(gallery.length,5);assert.ok(gallery.some(item=>item.id===first.id));
 assert.equal((await f.request(first.imageUrl)).status,200);assert.equal((await f.request('/api/homepage-banners/'+ids[0])).status,404);
 assert.equal([...f.files.keys()].filter(key=>key.endsWith('.jpg')).length,10);
 assert.ok([...f.files.entries()].filter(([key])=>key.endsWith('.jpg')).every(([,file])=>file.bytes.length<=500*1024));
 assert.equal(JSON.parse(Buffer.from(f.files.get(manifest).bytes)).uploads.length,7,'rate records survive retention');
});

test('saving a selected banner after multiple uploads uses a strong uncompressed manifest ETag',async()=>{
 const f=fixture();assert.equal((await f.upload('admin','First banner')).status,201);
 const initialSave=await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:oldSettings});assert.equal(initialSave.status,200);const current=await initialSave.json();
 const second=await f.upload('admin','Second banner');assert.equal(second.status,201);const banner=await second.json();
 assert.ok(f.files.get(manifest).bytes.length>1024,'manifest is large enough for compression');
 const saved=await f.request('/api/admin/homepage-settings',{method:'PATCH',role:'admin',body:{...current,backgroundBannerId:banner.id}});
 assert.equal(saved.status,200);assert.equal((await(await f.request('/api/homepage-settings')).json()).backgroundBannerUrl,banner.imageUrl);
});
