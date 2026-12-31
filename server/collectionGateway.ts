import {get,put} from '@vercel/blob';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {collectionStore,collectionKey,legacyCollection,type CollectionOperations} from './collectionStore';
import {isArtworkCollection} from '../src/shop/collections';
import {isRevokedStaff} from './revokedStaff';
import {ApiError} from './orders';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function collectionGateway(request:Request,config:VercelBackendConfig&{blobToken?:string},send:typeof fetch=fetch,operations:CollectionOperations={get,put}):Promise<Response|null>{
 const url=new URL(request.url),catalog=url.pathname==='/api/catalog'&&request.method==='GET',admin=url.pathname==='/api/admin/catalog'&&request.method==='GET';
 const edit=/^\/api\/admin\/catalog\/([a-z0-9-]{1,100})$/.exec(url.pathname);
 if(!catalog&&!admin&&!(edit&&request.method==='PATCH'))return null;
 if(!config.blobToken)return null;
 const store=collectionStore(config,operations);
 try{
  if(catalog||admin){
   // Let the legacy backend authenticate/filter first; never read private data
   // for a rejected admin request. Public projection exposes collection only.
   const response=await proxyApi(request,config,send);if(!response.ok)return response;
   const data=await response.json(),entries=await store.entries();
   const decorate=(art:any)=>({...art,collection:entries[collectionKey(art.id)]?.collection||art.collection});
   return reply(catalog?{...data,artworks:data.artworks.map(decorate)}:{...data,items:data.items.map((item:any)=>({...item,artwork:decorate(item.artwork)}))});
  }
  if(request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng trang quản trị của cửa hàng.');
  const auth=await proxyApi(new Request(new URL('/api/session',url),{headers:{Cookie:request.headers.get('Cookie')||''}}),config,send);
  if(!auth.ok)throw new ApiError(503,'Chưa xác minh được đăng nhập.');
  const session=await auth.json();
  if(!session.isAdmin||!['admin','sub-admin'].includes(session.role)||isRevokedStaff(session.username))throw new ApiError(401,'Vui lòng đăng nhập quản trị.');
  if(session.mustChangePassword)throw new ApiError(403,'Vui lòng đổi mật khẩu tạm trước khi tiếp tục.');
  const input=await request.clone().json();if(input.action!=='save')return proxyApi(request,config,send);
  if(!isArtworkCollection(input.collection)||!Number.isSafeInteger(input.version)||input.version<0)throw new ApiError(400,'Thông tin bộ sưu tập không hợp lệ.');
  // Preflight storage before making a metadata change in the legacy database.
  await store.entries();
  const headers=new Headers(request.headers);headers.delete('Content-Length');headers.set('Content-Type','application/json');
  const response=await proxyApi(new Request(request.url,{method:'PATCH',headers,body:JSON.stringify({...input,collection:legacyCollection(input.collection)})}),config,send);
  if(!response.ok)return response;
  const result=await response.json();if(result.ok!==true)throw new Error('Unconfirmed catalogue save');
  try{await store.saved(edit![1],input.collection,input.version+1);}
  catch{return reply({...result,collectionSaved:false,error:'Thông tin ảnh đã lưu nhưng chưa lưu được bộ sưu tập. Vui lòng mở lại ảnh, chọn lại bộ sưu tập và lưu.'});}
  return reply({...result,collectionSaved:true});
 }catch(error){return reply({error:error instanceof ApiError?error.message:'Chưa tải hoặc lưu được bộ sưu tập. Vui lòng thử lại.'},error instanceof ApiError?error.status:503);}
}
