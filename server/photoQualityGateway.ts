import {get,put} from '@vercel/blob';
import {createHash} from 'node:crypto';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {isRevokedStaff} from './revokedStaff';
import {readBoundedBytes} from './limits';
import {highQualityPhotos,PHOTO_PREVIEW_SIZES} from './highQualityPhotos';
import {ApiError} from './orders';
type Config=VercelBackendConfig&{blobToken?:string};
type Operations=Pick<typeof import('@vercel/blob'),'get'|'put'>;
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reference=(id:string)=>'DHT-ART-'+id.slice(0,8).toUpperCase();
// Shared by deployments using the same database, so no duplicate photo library.
export const photoQualityPrefix=(backendUrl:string)=>'hueart-photo-previews/v1/'+createHash('sha256').update(backendUrl).digest('hex').slice(0,16)+'/';
export async function photoQualityGateway(request:Request,config:Config,next:(request:Request)=>Promise<Response>,send:typeof fetch=fetch,operations:Operations={get,put},render=highQualityPhotos):Promise<Response|null>{
 const url=new URL(request.url),photo=/^\/api\/catalog\/([0-9a-f-]{36})\/preview$/.exec(url.pathname),repair=/^\/api\/admin\/photo-previews\/submission-([0-9a-f-]{36})$/.exec(url.pathname);
 const upload=request.method==='POST'&&['/api/submissions','/api/admin/artworks'].includes(url.pathname);
 if(!(photo&&['GET','HEAD'].includes(request.method)&&url.searchParams.get('quality')==='high')&&!repair&&!upload)return null;
 const token=config.blobToken,prefix=photoQualityPrefix(config.backendUrl||'');
 const key=(ref:string,size:number)=>prefix+ref+'/'+size+'.jpg';
 const legacy=(path:string,init:RequestInit={})=>proxyApi(new Request(new URL(path,url),{...init,headers:{Cookie:request.headers.get('Cookie')||'',Origin:url.origin,...init.headers}}),config,send);
 async function read(path:string){return operations.get(path,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:AbortSignal.timeout(6500)});}
 async function presence(ref:string){
  return Promise.all(PHOTO_PREVIEW_SIZES.map(async size=>{const object=await read(key(ref,size));if(object){if(object.statusCode!==200)throw new Error('Preview unavailable');await object.stream?.cancel();}return Boolean(object);}));
 }
 async function store(ref:string,source:Uint8Array,known?:boolean[]){
  if(!token)throw new ApiError(503,'Kho ảnh xem trước chưa sẵn sàng.');
  const exists=known||await presence(ref);
  if(exists.every(Boolean))return;
  const previews=await render(source);
  for(let i=0;i<previews.length;i++)if(!exists[i]){
   const item=previews[i];
   try{await operations.put(key(ref,item.size),Buffer.from(item.bytes),{token,access:'private',contentType:'image/jpeg',addRandomSuffix:false,allowOverwrite:false,cacheControlMaxAge:60,abortSignal:AbortSignal.timeout(6500)});}
   catch(error){const recovered=await read(key(ref,item.size));if(!recovered||recovered.statusCode!==200)throw error;await recovered.stream?.cancel();}
  }
 }
 if(upload){
  const started=Date.now(),copy=request.clone();
  const response=await next(request);
  if(!response.ok||!token)return response;
  try{
   const receipt=await response.clone().json();
   if(!/^DHT-ART-[A-F0-9]{8}$/.test(receipt.reference)||Date.now()-started>35000)return response;
   const form=await copy.formData(),image=form.get('image');
   if(image instanceof File&&image.size<=8*1024*1024)await store(receipt.reference,new Uint8Array(await image.arrayBuffer()));
  }catch{console.warn('High quality photo preview deferred; original upload remains saved');}
  return response;
 }
 try{
  if(repair){
   if(request.method!=='POST')throw new ApiError(405,'Phương thức không được hỗ trợ.');
   if(request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng trang quản trị cửa hàng.');
   if(!uuid.test(repair[1]))throw new ApiError(404,'Không tìm thấy tác phẩm.');
   const auth=await legacy('/api/session');if(!auth.ok)throw new ApiError(503,'Chưa xác minh được đăng nhập.');
   const session=await auth.json();if(!session.isAdmin||!['admin','sub-admin'].includes(session.role)||isRevokedStaff(session.username))throw new ApiError(401,'Vui lòng đăng nhập quản trị.');
   if(session.mustChangePassword)throw new ApiError(403,'Vui lòng đổi mật khẩu tạm trước khi tiếp tục.');
   if(!token)throw new ApiError(503,'Kho ảnh xem trước chưa sẵn sàng.');
   const id=repair[1],catalog=await legacy('/api/admin/catalog?q='+encodeURIComponent('submission-'+id));if(!catalog.ok)return catalog;
   const item=(await catalog.json()).items?.find((item:any)=>item.artwork?.id==='submission-'+id);
   if(!item||item.deleted||!['admin','submission'].includes(item.source))throw new ApiError(404,'Không tìm thấy tác phẩm đã duyệt.');
   const present=await presence(reference(id));if(present.every(Boolean))return json({ok:true,reused:true});
   const original=await legacy('/api/admin/submissions/'+id+'/original');if(!original.ok)return json({error:'Chưa đọc được ảnh gốc. Vui lòng thử lại.'},original.status);
   const bytes=await readBoundedBytes(new Request(request.url,{method:'POST',body:original.body,duplex:'half'} as RequestInit),8*1024*1024);
   await store(reference(id),bytes,present);return json({ok:true});
  }
  const id=photo![1],size=Number(url.searchParams.get('w')||1920);
  if(!uuid.test(id)||!PHOTO_PREVIEW_SIZES.includes(size as 960|1920))throw new ApiError(400,'Kích thước ảnh xem trước không hợp lệ.');
  const fallbackPath='/api/catalog/'+id+'/preview?w=960';
  // Publication/visibility is checked on every request, before private storage.
  // HEAD is restricted to catalogue previews by the proxy. Older Workers may
  // require GET; that response is retained as the safe fallback in that case.
  let guard=await legacy(fallbackPath,{method:'HEAD'}),fallback:Response|null=null;
  if(guard.status===405){fallback=await legacy(fallbackPath);guard=fallback;}
  if(!guard.ok)return guard;
  if(token){try{
   const object=await read(key(reference(id),size));
   if(object?.statusCode===200&&object.stream){
    const bytes=request.method==='HEAD'?null:await readBoundedBytes(new Request(request.url,{method:'POST',body:object.stream,duplex:'half'} as RequestInit),3*1024*1024);
    if(request.method==='HEAD')await object.stream.cancel();
    await fallback?.body?.cancel();
    return new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'X-HueArt-Preview':'high'}});
   }
  }catch{/* Keep an already public, watermarked legacy preview available. */}}
  return request.method==='HEAD'?guard:fallback||legacy(fallbackPath);
 }catch(error){return json({error:error instanceof ApiError?error.message:'Chưa tạo được ảnh xem trước. Ảnh gốc vẫn được giữ nguyên; vui lòng thử lại.'},error instanceof ApiError?error.status:503);}
}

export {highQualityPhotos};
