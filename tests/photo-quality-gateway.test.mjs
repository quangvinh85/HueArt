import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {photoQualityGateway,photoQualityPrefix,highQualityPhotos} from '../server/photo-quality-gateway.generated.mjs';
import {imagePreview,imagePreviewFallback} from '../src/shop/imagePreviews.ts';
const origin='https://shop.example',id='12345678-1234-4234-8234-123456789012',ref='DHT-ART-12345678';
const config={backendUrl:'https://legacy.example',serviceToken:'fixture',bridgeToken:'cd'.repeat(32),blobToken:'fixture-private'};
const cookie=who=>'__Host-hueart_admin='+({owner:'ab',staff:'cd',revoked:'ef',temporary:'12',anonymous:'00'}[who]||'00').repeat(32);
const original=Buffer.from('PRIVATE ORIGINAL SOURCE'),legacy=Buffer.from('OLD WATERMARKED PREVIEW');
function fixture(){
 const files=new Map(),calls=[];let reads=0,renders=0;
 const fault={hidden:false,deleted:false,blob:false,put:false,lostAck:false,head405:false,rejected:false};
 const role=value=>value===cookie('owner')?'admin':value===cookie('staff')?'sub-admin':value===cookie('revoked')?'revoked':value===cookie('temporary')?'temporary':null;
 const operations={async get(key,options){reads++;assert.equal(options.access,'private');assert.equal(options.useCache,false);if(fault.blob)throw new Error('offline');const bytes=files.get(key);return bytes?{statusCode:200,blob:{etag:'fixture',contentType:'image/jpeg'},stream:new Blob([bytes]).stream()}:null;},async put(key,bytes,options){assert.equal(options.access,'private');assert.equal(options.allowOverwrite,false);assert.equal(options.contentType,'image/jpeg');if(fault.put)throw new Error('offline');if(files.has(key))throw new Error('exists');files.set(key,Buffer.from(bytes));if(fault.lostAck){fault.lostAck=false;throw new Error('lost acknowledgement');}return {};}};
 const renderer=async source=>{renders++;assert.deepEqual(Buffer.from(source),original);return [960,1920].map(size=>({size,width:size,height:Math.round(size*2/3),bytes:Buffer.from('WATERMARKED HIGH '+size)}));};
 const send=async(url,init)=>{
  const u=new URL(url),path=u.pathname;calls.push({path,method:init.method});assert.equal(u.origin,config.backendUrl);
  if(path==='/api/session'){const r=role(init.headers.get('Cookie'));return Response.json({isAdmin:Boolean(r),role:r==='temporary'||r==='revoked'?'sub-admin':r,username:r==='revoked'?'Thanhfab':'fixture-staff',mustChangePassword:r==='temporary'});}
  if(path==='/api/admin/catalog')return Response.json({items:fault.deleted?[]:[{artwork:{id:'submission-'+id},source:'submission',deleted:false}]});
  if(path==='/api/admin/submissions/'+id+'/original')return new Response(original,{headers:{'Content-Type':'image/jpeg'}});
  if(path==='/api/catalog/'+id+'/preview'){
   assert.equal(u.searchParams.get('w'),'960');if(fault.hidden)return new Response(null,{status:404});
   if(init.method==='HEAD')return new Response(null,{status:fault.head405?405:200});
   return new Response(legacy,{headers:{'Content-Type':'image/jpeg'}});
  }
  throw new Error('Unexpected legacy route '+path);
 };
 const next=async request=>{
  calls.push({path:'next',method:request.method});
  if(fault.rejected||request.headers.get('Origin')!==origin)return Response.json({error:'not accepted'},{status:400});
  const image=(await request.formData()).get('image');assert.deepEqual(Buffer.from(await image.arrayBuffer()),original);
  return Response.json({reference:ref,artworkId:'submission-'+id,marker:'native receipt'},{status:201});
 };
 const request=(path,{method='GET',body,who='owner',headers={}}={})=>photoQualityGateway(new Request(origin+path,{method,headers:{Origin:origin,Cookie:cookie(who),...headers},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),config,next,send,operations,renderer);
 const upload=(admin=false)=>{const form=new FormData();form.append('image',new File([original],'original.jpg',{type:'image/jpeg'}));form.append('metadata','{}');return request(admin?'/api/admin/artworks':'/api/submissions',{method:'POST',body:form});};
 const repair=(who='owner',headers={})=>request('/api/admin/photo-previews/submission-'+id,{method:'POST',body:{},who,headers});
 const publicPhoto=()=>request('/api/catalog/'+id+'/preview?w=1920&quality=high',{who:'anonymous'});
 return {files,calls,fault,request,upload,repair,publicPhoto,reads:()=>reads,renders:()=>renders};
}

test('new uploads retain the native receipt and exact original bytes while producing private derivatives',async()=>{
 for(const admin of [false,true]){const f=fixture(),r=await f.upload(admin);assert.equal(r.status,201);assert.equal((await r.json()).marker,'native receipt');assert.equal(f.renders(),1);assert.equal(f.files.size,2);for(const [key,bytes]of f.files){assert.ok(key.startsWith(photoQualityPrefix(config.backendUrl)));assert.notDeepEqual(bytes,original);}
 const shown=await f.publicPhoto();assert.equal(shown.status,200);assert.equal(shown.headers.get('X-HueArt-Preview'),'high');assert.equal(await shown.text(),'WATERMARKED HIGH 1920');}
});

test('preview generation failure never fails a completed upload or writes to the legacy original',async()=>{
 const f=fixture();f.fault.put=true;const r=await f.upload();assert.equal(r.status,201);assert.equal((await r.json()).reference,ref);assert.equal(f.files.size,0);assert.equal(await(await f.publicPhoto()).text(),legacy.toString());assert.ok(!f.calls.some(c=>c.path.endsWith('/original')));
 const rejected=fixture();rejected.fault.rejected=true;assert.equal((await rejected.upload()).status,400);assert.equal(rejected.renders(),0);assert.equal(rejected.reads(),0);
});

test('admin and sub-admin repair existing previews; re-running avoids decoding or reading originals again',async()=>{
 for(const who of ['owner','staff']){const f=fixture();assert.equal((await f.repair(who)).status,200);assert.equal(f.renders(),1);const first=f.calls.filter(c=>c.path.endsWith('/original')).length;
 const repeated=await f.repair(who);assert.equal((await repeated.json()).reused,true);assert.equal(f.renders(),1);assert.equal(f.calls.filter(c=>c.path.endsWith('/original')).length,first);}
});

test('repair authorization and Origin checks precede private image and Blob access',async()=>{
 for(const who of ['anonymous','revoked','temporary']){const f=fixture();assert.ok([401,403].includes((await f.repair(who)).status));assert.equal(f.reads(),0);assert.ok(!f.calls.some(c=>c.path.endsWith('/original')));}
 const f=fixture();assert.equal((await f.repair('owner',{Origin:'https://evil.example'})).status,403);assert.equal(f.calls.length,0);assert.equal(f.reads(),0);
 f.fault.deleted=true;assert.equal((await f.repair()).status,404);assert.equal(f.reads(),0);
});

test('withdrawn images cannot read or serve a previously generated preview',async()=>{
 const f=fixture();await f.repair();const before=f.reads();f.fault.hidden=true;
 assert.equal((await f.publicPhoto()).status,404);assert.equal(f.reads(),before);assert.ok(f.files.size>0);
});

test('public requests never retrieve originals, and storage outages fall back to the bounded watermarked legacy preview',async()=>{
 const f=fixture();assert.equal(await(await f.publicPhoto()).text(),legacy.toString());assert.ok(!f.calls.some(c=>c.path.startsWith('/api/admin/')));
 await f.repair();f.fault.blob=true;const r=await f.publicPhoto();assert.equal(r.status,200);assert.equal(await r.text(),legacy.toString());
 assert.equal((await f.request('/api/catalog/'+id+'/preview?w=8000&quality=high')).status,400);
});

test('old Workers without HEAD support remain usable; lost Blob acknowledgements are idempotent',async()=>{
 const f=fixture();f.fault.lostAck=true;assert.equal((await f.repair()).status,200);f.fault.head405=true;
 const r=await f.publicPhoto();assert.equal(r.status,200);assert.equal(await r.text(),'WATERMARKED HIGH 1920');assert.equal(r.headers.get('Cache-Control'),'no-store');
 const head=await f.request('/api/catalog/'+id+'/preview?w=1920&quality=high',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
});

test('responsive sources use the high-quality variants without false width descriptors or a raw-original fallback',()=>{
 const src='/api/catalog/'+id+'/preview';assert.deepEqual(imagePreview(src,'card'),{src:src+'?w=960&quality=high'});assert.deepEqual(imagePreview(src,'zoom'),{src:src+'?w=1920&quality=high'});assert.deepEqual(imagePreviewFallback(src,'zoom'),{src:src+'?w=960'});
 const portrait='/images/preview-v2/thien-mu-pagoda-960.jpg';assert.equal(imagePreview(portrait,'detail').src,'/images/preview-v3/thien-mu-pagoda-1920.jpg');assert.ok(!('srcSet' in imagePreview(portrait)));assert.equal(imagePreviewFallback(portrait).src,portrait);assert.deepEqual(imagePreview('blob:private-draft'),{src:'blob:private-draft'});
});

test('renderer preserves originals, strips metadata, respects orientation and stamps all four quadrants',async()=>{
 const source=await sharp({create:{width:2400,height:1600,channels:3,background:'#14283c'}}).jpeg({quality:98}).withMetadata({orientation:6}).toBuffer(),hash=createHash('sha256').update(source).digest('hex');
 const rendered=await highQualityPhotos(source);assert.equal(rendered.length,2);assert.equal(hash,createHash('sha256').update(source).digest('hex'));
 for(const p of rendered){const meta=await sharp(p.bytes).metadata();assert.ok(meta.width<=p.size&&meta.height<=p.size);assert.ok(meta.height>meta.width);assert.equal(meta.exif,undefined);assert.equal(meta.icc,undefined);
 const {data,info}=await sharp(p.bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
 for(const qx of [0,1])for(const qy of [0,1]){let light=0;for(let y=Math.floor(qy*info.height/2);y<Math.floor((qy+1)*info.height/2);y++)for(let x=Math.floor(qx*info.width/2);x<Math.floor((qx+1)*info.width/2);x++)if(data[(y*info.width+x)*info.channels]>65)light++;assert.ok(light>20,'each quadrant needs baked-in watermark pixels');}}
 assert.equal(Math.max(rendered[1].width,rendered[1].height),1920);
});

test('renderer does not invent resolution for a small source and rejects non-photo inputs',async()=>{
 const source=await sharp({create:{width:60,height:40,channels:3,background:'#102030'}}).png().toBuffer();for(const p of await highQualityPhotos(source)){assert.equal(p.width,60);assert.equal(p.height,40);}
 await assert.rejects(highQualityPhotos(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>')));
});
