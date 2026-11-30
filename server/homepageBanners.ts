import {prepareBanner} from './bannerImage';
import {ApiError} from './orders';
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
  const {name,full,thumb}=await prepareBanner(request);
  const id=crypto.randomUUID(),key=prefix+id,objectKey='homepage-banners/'+id;
  const banner={id,name:name.trim(),imageUrl:'/api/homepage-banners/'+id,thumbnailUrl:'/api/homepage-banners/'+id+'?size=thumb',width:1600,height:500,createdAt:new Date().toISOString(),ready:false};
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
