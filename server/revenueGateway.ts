import {collectionStore,legacyCollection} from './collectionStore';
import {isArtworkCollection} from '../src/shop/collections';
import {get,put} from '@vercel/blob';
import {createHash} from 'node:crypto';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {REVENUE_POLICY} from '../src/shop/revenueTerms';
import {ApiError} from './orders';
import {readBoundedBytes} from './limits';
type Config=VercelBackendConfig&{blobToken?:string;environment:'production'|'preview';backendRevenueVersion?:string};
type Operations=Pick<typeof import('@vercel/blob'),'get'|'put'>;
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const route='/api/admin/submissions',reference=/^DHT-ART-[A-F0-9]{8}$/;
// New consent is authoritative here; the legacy worker remains an upload transport.
// Historical consent remains unchanged, and a missing new receipt blocks approval.
export async function revenueGateway(request:Request,config:Config,send:typeof fetch=fetch,operations:Operations={get,put}):Promise<Response|null>{
 const url=new URL(request.url),upload=url.pathname==='/api/submissions'&&request.method==='POST';
 const list=url.pathname===route&&request.method==='GET',review=/^\/api\/admin\/submissions\/[0-9a-f-]{36}$/.test(url.pathname)&&request.method==='PATCH';
 if(!upload&&!list&&!review)return null;
 // Consent belongs to the underlying submission, including submissions made on
 // Preview against the same legacy database. Do not split its audit trail by host.
 const token=config.blobToken,prefix='hueart-consents/'+createHash('sha256').update(config.backendUrl||'').digest('hex').slice(0,16)+'/',activation=prefix+REVENUE_POLICY.version+'-activation.json';
 const old=(path:string,init:RequestInit={})=>proxyApi(new Request(new URL(path,url.origin),{...init,headers:{Cookie:request.headers.get('Cookie')||'',Origin:url.origin,...init.headers}}),config,send);
 async function read(key:string){
  const object=await operations.get(key,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}});if(!object)return null;
  if(object.statusCode!==200||!object.stream)throw new Error('Consent receipt unavailable');
  return JSON.parse(new TextDecoder().decode(await readBoundedBytes(new Request(url,{method:'POST',body:object.stream,duplex:'half'} as RequestInit),8192)));
 }
 async function immutable(key:string,data:any,matches:(stored:any)=>boolean){
  const stored=await read(key);if(stored){if(!matches(stored))throw new ApiError(409,'Xác nhận tác phẩm đã thay đổi. Vui lòng liên hệ quản trị viên.');return stored;}
  try{await operations.put(key,JSON.stringify(data),{token,access:'private',addRandomSuffix:false,allowOverwrite:false,contentType:'application/json',cacheControlMaxAge:60});return data;}
  catch{const recovered=await read(key);if(recovered&&matches(recovered))return recovered;throw new ApiError(503,'Chưa lưu được xác nhận tỷ lệ 70/30. Giữ nguyên biểu mẫu và bấm gửi lại để hoàn tất.');}
 }
 try{
  if((upload||review)&&request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng website của cửa hàng.');
  if(upload){
   if(request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng gửi từ website cửa hàng.');
   if(!token)throw new ApiError(503,'Chưa lưu được xác nhận điều kiện cộng tác. Vui lòng thử lại sau.');
   if(!request.headers.get('Content-Type')?.startsWith('multipart/form-data'))throw new ApiError(415,'Định dạng gửi ảnh không hợp lệ.');
   const form=await request.formData(),raw=form.get('metadata');let data:any;
   try{if(typeof raw!=='string'||raw.length>12000)throw new Error();data=JSON.parse(raw);}catch{throw new ApiError(400,'Thông tin tác phẩm không hợp lệ.');}
   if(data.revenueTermsAccepted!==true)throw new ApiError(400,'Vui lòng đồng ý tác giả nhận 70% và phí quản lý 30% trước khi gửi.');
   if(data.revenueTermsVersion!==REVENUE_POLICY.version)throw new ApiError(409,'Điều kiện cộng tác đã thay đổi. Vui lòng tải lại biểu mẫu để đọc và xác nhận.');
   if(typeof data.submissionKey!=='string'||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(data.submissionKey)||!(form.get('image') instanceof File))throw new ApiError(400,'Thông tin tác phẩm không hợp lệ.');
   if(!isArtworkCollection(data.collection))throw new ApiError(400,'Vui lòng chọn bộ sưu tập.');
   const acceptedAt=new Date().toISOString(),submissionHash=createHash('sha256').update(data.submissionKey).digest('hex');
   await immutable(activation,{version:REVENUE_POLICY.version,startedAt:acceptedAt},stored=>stored.version===REVENUE_POLICY.version&&Number.isFinite(Date.parse(stored.startedAt)));
   // Adapt the old worker's transport fields. The separate receipts remain
   // authoritative for financial consent and the selected collection.
   form.set('metadata',JSON.stringify({...data,collection:legacyCollection(data.collection),revenueTermsVersion:config.backendRevenueVersion||'2026-11-07-v2'}));
   const headers=new Headers(request.headers);headers.delete('Content-Type');headers.delete('Content-Length');
   const response=await proxyApi(new Request(request.url,{method:'POST',headers,body:form}),config,send);if(!response.ok)return response;
   const receipt=await response.clone().json();if(!reference.test(receipt.reference))throw new Error('Invalid upload receipt');
   await collectionStore(config,operations).submitted(receipt.reference,submissionHash,data.collection,Boolean(await read(prefix+receipt.reference+'.json')));
   const canonical={reference:receipt.reference,submissionHash,...REVENUE_POLICY,acceptedAt};
   await immutable(prefix+receipt.reference+'.json',canonical,stored=>stored.reference===receipt.reference&&stored.submissionHash===submissionHash&&stored.version===REVENUE_POLICY.version);
   return response;
  }
  // Authentication remains owned by the existing backend; do not read Blob first.
  const listing=await old(route);if(!listing.ok)return listing;
  if(!token)throw new ApiError(503,'Chưa đối chiếu được xác nhận điều kiện cộng tác.');
  const payload=await listing.json(),active=await read(activation);
  async function decorate(row:any){
   if(!reference.test(row.reference))return row;
   const canonical=await read(prefix+row.reference+'.json');
   if(canonical){if(canonical.version!==REVENUE_POLICY.version||canonical.reference!==row.reference||!Number.isFinite(Date.parse(canonical.acceptedAt)))throw new Error('Invalid consent receipt');return {...row,revenueTerms:{...REVENUE_POLICY,acceptedAt:canonical.acceptedAt},revenueTermsPending:false};}
   if(active&&Date.parse(row.createdAt)>=Date.parse(active.startedAt)&&row.revenueTerms?.version!==REVENUE_POLICY.version)return {...row,revenueTerms:null,revenueTermsPending:true};
   return row;
  }
  if(list){const entries=await collectionStore(config,operations).entries();return json({...payload,submissions:await Promise.all(payload.submissions.map(async(row:any)=>({...await decorate(row),collection:entries[row.reference]?.collection||row.collection})))});}
  if(request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng trang quản trị.');
  const id=url.pathname.split('/').at(-1),row=payload.submissions.find((item:any)=>item.id===id);
  if(!row)throw new ApiError(404,'Hồ sơ không còn trong danh sách quản trị. Vui lòng tải lại.');
  const input=await request.clone().json(),checked=await decorate(row);
  if(input.status==='accepted'&&checked.revenueTermsPending)throw new ApiError(409,'Chưa đối chiếu được xác nhận tỷ lệ 70/30. Nhờ tác giả gửi lại cùng biểu mẫu trước khi duyệt.');
  const response=await proxyApi(request,config,send);if(!response.ok)return response;return json(await decorate(await response.json()));
 }catch(error){if(error instanceof ApiError)return json({error:error.message},error.status);return json({error:'Chưa đối chiếu được xác nhận điều kiện cộng tác. Vui lòng thử lại.'},503);}
}
