import jpeg from 'jpeg-js';
import {ApiError} from './orders';
import {readMultipart,jpegSize} from './media';
import {limitRequest,reserveMedia,releaseMedia} from './limits';

const prefix='homepage_banner:';
const validId=(id:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export async function findBanner(env:any,id:string){
 if(!validId(id))return null;
 const row=await env.DB.prepare('SELECT value_json FROM shop_settings WHERE key=?').bind(prefix+id).first();
 const banner=row?JSON.parse(row.value_json):null;return banner?.ready?banner:null;
}
export async function homepageBanners(request:Request,env:any,rateKey:string){
 const path=new URL(request.url).pathname;
 if(path==='/api/admin/homepage-banners'&&request.method==='GET'){
  const rows=await env.DB.prepare("SELECT value_json FROM shop_settings WHERE key LIKE 'homepage_banner:%' ORDER BY updated_at DESC LIMIT 50").all();
  return Response.json({banners:rows.results.map((r:any)=>JSON.parse(r.value_json)).filter((b:any)=>b.ready)});
 }
 if(path==='/api/admin/homepage-banners'&&request.method==='POST'){
  if(!env.BUCKET)throw new ApiError(503,'Kho ảnh nền chưa được cấu hình.');
  await limitRequest(env,'homepage-banner:'+rateKey,20,3600);
  if(!request.headers.get('Content-Type')?.startsWith('multipart/form-data'))throw new ApiError(415,'Vui lòng tải ảnh qua biểu mẫu.');
  const form=await readMultipart(request,2*1048576+16384),image=form.get('image'),name=form.get('name');
  if(!(image instanceof File)||image.type!=='image/jpeg'||!image.size||image.size>2*1048576)throw new ApiError(400,'Ảnh nền sau khi cắt phải là JPG, tối đa 2 MB.');
  if(typeof name!=='string'||!name.trim()||name.length>100)throw new ApiError(400,'Tên ảnh nền tối đa 100 ký tự.');
  const bytes=new Uint8Array(await image.arrayBuffer()),size=jpegSize(bytes);
  if(size?.width!==1600||size.height!==900)throw new ApiError(400,'Ảnh nền phải có kích thước 1600 × 900 px (16:9).');
  let decoded;
  try{decoded=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:1.5,maxMemoryUsageInMB:48});}catch{throw new ApiError(400,'Không giải mã được ảnh nền.');}
  if(decoded.width!==1600||decoded.height!==900)throw new ApiError(400,'Kích thước ảnh nền không hợp lệ.');
  // Re-encode to remove metadata and reject malformed image payloads.
  const full=new Uint8Array(jpeg.encode(decoded,82).data),small=new Uint8Array(320*180*4);
  for(let y=0;y<180;y++)for(let x=0;x<320;x++){const p=((y*5)*1600+x*5)*4;small.set(decoded.data.subarray(p,p+4),(y*320+x)*4);}
  const thumb=new Uint8Array(jpeg.encode({width:320,height:180,data:small},70).data);
  const id=crypto.randomUUID(),key=prefix+id,objectKey='homepage-banners/'+id;
  const banner={id,name:name.trim(),imageUrl:'/api/homepage-banners/'+id,thumbnailUrl:'/api/homepage-banners/'+id+'?size=thumb',width:1600,height:900,createdAt:new Date().toISOString(),ready:false};
  await reserveMedia(env,'banner-'+id,full.length+thumb.length);
  try{
   const slot=await env.DB.prepare("INSERT INTO shop_settings (key,value_json,version,updated_at) SELECT ?,?,1,? WHERE (SELECT COUNT(*) FROM shop_settings WHERE key LIKE 'homepage_banner:%')<50").bind(key,JSON.stringify(banner),banner.createdAt).run();
   if(!slot.meta.changes)throw new ApiError(400,'Thư viện đã đủ 50 ảnh nền.');
   await env.BUCKET.put(objectKey+'.jpg',full,{httpMetadata:{contentType:'image/jpeg'}});
   await env.BUCKET.put(objectKey+'-thumb.jpg',thumb,{httpMetadata:{contentType:'image/jpeg'}});
   banner.ready=true;
   await env.DB.prepare('UPDATE shop_settings SET value_json=? WHERE key=?').bind(JSON.stringify(banner),key).run();
  }catch(error){
   // If a database response was lost after commit, retain the saved banner.
   if(await findBanner(env,id))return Response.json(await findBanner(env,id),{status:201});
   try{await env.BUCKET.delete(objectKey+'.jpg');await env.BUCKET.delete(objectKey+'-thumb.jpg');await env.DB.prepare('DELETE FROM shop_settings WHERE key=?').bind(key).run();await releaseMedia(env,'banner-'+id);}catch{/* Retain the reservation if cleanup is incomplete. */}
   throw error;
  }
  // Keep this reservation to count the persistent banner against the shared storage budget.
  return Response.json(banner,{status:201});
 }
 const id=path.slice('/api/homepage-banners/'.length),banner=await findBanner(env,id);
 if(!banner||!['GET','HEAD'].includes(request.method))throw new ApiError(404,'Không tìm thấy ảnh nền.');
 const thumb=new URL(request.url).searchParams.get('size')==='thumb';
 const object=await env.BUCKET?.get('homepage-banners/'+id+(thumb?'-thumb':'')+'.jpg');
 if(!object)throw new ApiError(404,'Không tìm thấy ảnh nền.');
 return new Response(request.method==='HEAD'?null:object.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
}
