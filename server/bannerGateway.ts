import {get,put,del,BlobPreconditionFailedError} from '@vercel/blob';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {prepareBanner,normalizeSavedBanner} from './bannerImage';
import {readBoundedBytes} from './limits';
import {ApiError} from './orders';
import type {HomepageSettings,HomepageBanner,HomepageText} from '../src/shop/homepageTypes';

type Entry=HomepageBanner&{fingerprint:string;bytes:number;creator:string};
type State={revision:number;banners:Entry[];settings?:HomepageSettings;uploads?:{creator:string;at:number}[]};
type Config=VercelBackendConfig&{blobToken?:string;prefix:string};
type Operations=Pick<typeof import('@vercel/blob'),'get'|'put'|'del'>;
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const uuid=(id:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
const publicBanner=({fingerprint,bytes,creator,...banner}:Entry):HomepageBanner=>banner.height===900?{...banner,height:500,imageUrl:banner.imageUrl+'?format=wide-v1',thumbnailUrl:banner.thumbnailUrl+'&format=wide-v1'}:banner;
export const isBannerRoute=(path:string)=>path==='/api/homepage-settings'||path==='/api/admin/homepage-settings'||path==='/api/admin/homepage-banners'||/^\/api\/homepage-banners\/[0-9a-f-]{36}$/.test(path);
const cleanText=(value:any,max:number):HomepageText=>{
 if(!value||['vi','en','fr'].some(lang=>typeof value[lang]!=='string'||value[lang].length>max||/[\u0000-\u001f]/.test(value[lang]))||!value.vi.trim())throw new ApiError(400,'Nội dung giao diện không hợp lệ hoặc quá dài.');
 return {vi:value.vi.trim(),en:value.en.trim(),fr:value.fr.trim()};
};

export async function bannerGateway(request:Request,config:Config,send:typeof fetch=fetch,operations:Operations={get,put,del}):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname;
 if(!isBannerRoute(path))return null;
 try{
  if(!config.blobToken||!/^hueart-banners\/(production|preview)\/$/.test(config.prefix))throw new ApiError(503,'Kho banner chưa được cấu hình.');
  const writing=['POST','PATCH'].includes(request.method);
  if(!['GET','HEAD','POST','PATCH'].includes(request.method))throw new ApiError(405,'Phương thức không được hỗ trợ.');
  if(writing&&request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Nguồn gửi yêu cầu không hợp lệ.');
  const legacy=async(route:string)=>{
   const target=new URL(route,url.origin),headers=new Headers();
   for(const name of ['Cookie','Accept','x-vercel-forwarded-for','x-forwarded-for']){const value=request.headers.get(name);if(value)headers.set(name,value);}
   return proxyApi(new Request(target,{headers}),config,send);
  };
  let actor='';
  if(path.startsWith('/api/admin/')){
   const result=await legacy('/api/session');
   if(!result.ok)throw new ApiError(503,'Không xác minh được phiên với backend cũ. Vui lòng thử lại.');
   const session=await result.json();
   if(!session.isAdmin||!['admin','sub-admin'].includes(session.role))throw new ApiError(401,'Vui lòng đăng nhập quản trị.');
   if(session.mustChangePassword)throw new ApiError(403,'Vui lòng đổi mật khẩu tạm trước khi sử dụng.');
   actor=String(session.username||session.role);
  }
  const token=config.blobToken,key=config.prefix+'manifest.json';
  const readState=async()=>{
   // Compressed JSON can carry a weak representation ETag that cannot be used for ifMatch.
   const object=await operations.get(key,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}});
   if(!object)return {state:{revision:0,banners:[]} as State,etag:null as string|null};
   if(object.statusCode!==200||!object.stream||!object.blob.etag)throw new Error('Banner manifest unavailable');
   const bytes=await readBoundedBytes(new Request(url,{method:'POST',body:object.stream,duplex:'half'} as RequestInit),131072);
   const state=JSON.parse(new TextDecoder().decode(bytes)) as State;
   if(!Number.isInteger(state.revision)||!Array.isArray(state.banners)||state.banners.length>50||state.banners.some(entry=>!uuid(entry.id)))throw new Error('Invalid banner manifest');
   return {state,etag:object.blob.etag};
  };
  const writeState=async(state:State,etag:string|null)=>{
   try{await operations.put(key,JSON.stringify({...state,revision:state.revision+1}),{token,access:'private',contentType:'application/json',addRandomSuffix:false,cacheControlMaxAge:60,...(etag?{ifMatch:etag}:{allowOverwrite:false})});}
   catch(error){if(error instanceof BlobPreconditionFailedError||/already exists/i.test(error instanceof Error?error.message:''))throw new ApiError(409,'Thư viện vừa thay đổi. Vui lòng tải lại trước khi lưu.');throw error;}
  };
  const {state,etag}=await readState();
  const decorate=(settings:HomepageSettings)=>{
   const banner=state.banners.find(item=>item.id===settings.backgroundBannerId);
   return {...settings,backgroundBannerId:banner?.id||'',backgroundBannerUrl:banner?publicBanner(banner).imageUrl:''};
  };
  const currentSettings=async():Promise<HomepageSettings>=>{
   if(state.settings)return decorate(state.settings);
   const response=await legacy('/api/homepage-settings');
   if(!response.ok)throw new ApiError(503,'Không tải được cài đặt hiện tại từ backend cũ.');
   return decorate(await response.json());
  };
  if(path==='/api/admin/homepage-banners'&&request.method==='GET')return json({banners:state.banners.map(publicBanner)});
  if(path==='/api/admin/homepage-banners'&&request.method==='POST'){
   const image=await prepareBanner(request);
   const fingerprint=createHash('sha256').update(image.name).update(image.full).digest('hex');
   const existing=state.banners.find(entry=>entry.fingerprint===fingerprint);if(existing)return json(publicBanner(existing));
   const uploads=(state.uploads||state.banners.map(entry=>({creator:entry.creator,at:Date.parse(entry.createdAt)}))).filter(entry=>entry.at>Date.now()-3600000);
   if(uploads.filter(entry=>entry.creator===actor).length>=20)throw new ApiError(429,'Tối đa 20 ảnh nền mới mỗi giờ.');
   const bytes=image.full.length+image.thumb.length;
   if(state.banners.reduce((sum,item)=>sum+item.bytes,0)+bytes>128*1048576)throw new ApiError(400,'Thư viện banner đã đạt hạn mức dung lượng.');
   const id=crypto.randomUUID(),imageKey=config.prefix+id+'.jpg',thumbKey=config.prefix+id+'-thumb.jpg';
   const banner:Entry={id,name:image.name,imageUrl:'/api/homepage-banners/'+id,thumbnailUrl:'/api/homepage-banners/'+id+'?size=thumb',width:1600,height:500,createdAt:new Date().toISOString(),fingerprint,bytes,creator:actor};
   const retained=[banner,...state.banners].slice(0,5),active=state.banners.find(item=>item.id===state.settings?.backgroundBannerId);
   if(active&&!retained.some(item=>item.id===active.id))retained[4]=active;
   const removed=state.banners.filter(item=>!retained.some(keep=>keep.id===item.id));
   const cleanup=async()=>{if(removed.length)try{await operations.del(removed.flatMap(item=>[config.prefix+item.id+'.jpg',config.prefix+item.id+'-thumb.jpg']),{token});}catch{console.error('Retired banner cleanup failed');}};
   try{
    await operations.put(imageKey,Buffer.from(image.full),{token,access:'private',contentType:'image/jpeg',addRandomSuffix:false});
    await operations.put(thumbKey,Buffer.from(image.thumb),{token,access:'private',contentType:'image/jpeg',addRandomSuffix:false});
    await writeState({...state,banners:retained,uploads:[...uploads,{creator:actor,at:Date.now()}]},etag);
   }catch(error){
    // A lost write response must never delete a successfully published file.
    const after=await readState();if(after.state.banners.some(item=>item.id===id)){await cleanup();return json(publicBanner(banner),201);}
    try{await operations.del([imageKey,thumbKey],{token});}catch{console.error('Unused banner cleanup failed');}
    throw error;
   }
   await cleanup();return json(publicBanner(banner),201);
  }
  if(['/api/homepage-settings','/api/admin/homepage-settings'].includes(path)){
   if(request.method==='GET')return json(await currentSettings());
   if(request.method!=='PATCH'||!actor)throw new ApiError(405,'Phương thức không được hỗ trợ.');
   const current=await currentSettings();
   let data:any;try{data=JSON.parse(new TextDecoder().decode(await readBoundedBytes(request,32768)));}catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,'Nội dung không phải JSON hợp lệ.');}
   if(data.version!==current.version)throw new ApiError(409,'Giao diện vừa thay đổi. Vui lòng tải lại trước khi lưu.');
   const bannerId=data.backgroundBannerId||'';
   if(typeof bannerId!=='string'||bannerId&&!state.banners.some(item=>item.id===bannerId))throw new ApiError(400,'Vui lòng chọn banner đã lưu.');
   if(typeof data.backgroundArtworkId!=='string')throw new ApiError(400,'Ảnh tác phẩm không hợp lệ.');
   if(!bannerId){const result=await legacy('/api/catalog');if(!result.ok)throw new ApiError(503,'Không tải được thư viện tác phẩm.');if(!(await result.json()).artworks.some((item:any)=>item.id===data.backgroundArtworkId))throw new ApiError(400,'Vui lòng chọn tác phẩm đang hiển thị.');}
   const settings:HomepageSettings={version:current.version+1,eyebrow:cleanText(data.eyebrow,80),tagline:cleanText(data.tagline,240),backgroundArtworkId:data.backgroundArtworkId,...(bannerId?{backgroundBannerId:bannerId}:{})};
   await writeState({...state,settings},etag);
   return json(decorate(settings));
  }
  const id=path.slice('/api/homepage-banners/'.length),banner=state.banners.find(item=>item.id===id);
  if(!banner||!['GET','HEAD'].includes(request.method))throw new ApiError(404,'Không tìm thấy banner.');
  const image=await operations.get(config.prefix+id+(url.searchParams.get('size')==='thumb'?'-thumb':'')+'.jpg',{token,access:'private',useCache:false});
  if(!image||image.statusCode!==200||!image.stream)throw new ApiError(404,'Không tìm thấy ảnh banner.');
  if(request.method==='HEAD')await image.stream.cancel();
  const body=request.method==='HEAD'?null:normalizeSavedBanner(await readBoundedBytes(new Request(url,{method:'POST',body:image.stream,duplex:'half'} as RequestInit),2*1048576),url.searchParams.get('size')==='thumb');
  return new Response(body?new Uint8Array(body).buffer:null,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400, immutable','X-Content-Type-Options':'nosniff'}});
 }catch(error){
  if(error instanceof ApiError)return json({error:error.message},error.status);
  console.error('Banner service failed',error instanceof Error?error.name:'Unknown');
  return json({error:'Kho banner tạm thời chưa phản hồi. Dữ liệu đơn hàng và tác phẩm vẫn ở backend cũ.'},503);
 }
}
