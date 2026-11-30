import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {validateArtworkPrices} from './artworkPricing';
import {SALE_OPTIONS,priceCents} from '../src/shop/catalog';
import {readBoundedBytes} from './limits';
import {ApiError} from './orders';

type Prices=Record<string,number>;
type Confirmed={version:number;adminNote:string;pricesCents:Prices;operationId?:string};
type Pending={baseVersion:number;adminNote:string;pricesCents:Prices;operationId:string;claimId:string;startedAt:number;conflict?:boolean};
type State={schema:1;confirmed:Confirmed;pending?:Pending};
type Config=VercelBackendConfig&{blobToken?:string};
type Operations=Pick<typeof import('@vercel/blob'),'get'|'put'>;
const initialNote='Thêm trực tiếp từ thư viện admin';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const equal=(a:Prices,b:Prices)=>SALE_OPTIONS.every(({id})=>a[id]===b[id]);
const uncertain='Chưa xác định lần lưu trước đã hoàn tất. Giá trên cửa hàng vẫn lấy từ backend. Vui lòng không gửi lại giá khác để tránh ghi đè.';
const conflict='Giá hoặc hồ sơ đã được cập nhật ngoài thư viện. Chưa thể xác minh phiên bản để lưu an toàn. Vui lòng liên hệ người quản lý hệ thống.';

// Compatibility adapter for legacy admin uploads. The initial row contract is
// accepted/version 1/fixed note; only an exact CAS may bootstrap that record.
// All subsequent writes use acknowledged versions, never guessed versions.
export async function libraryPricingGateway(request:Request,config:Config,send:typeof fetch=fetch,operations:Operations={get,put}):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/admin\/library-prices\/submission-([0-9a-f-]{36})$/.exec(url.pathname);
 if(!match)return null;
 const id=match[1],artworkId='submission-'+id;
 const legacy=(path:string,init:RequestInit={})=>proxyApi(new Request(new URL(path,url.origin),{...init,headers:{Cookie:request.headers.get('Cookie')||'',Origin:url.origin,...init.headers}}),config,send);
 try{
  if(!uuid.test(id))throw new ApiError(404,'Không tìm thấy tác phẩm.');
  if(!['GET','PATCH','POST'].includes(request.method))throw new ApiError(405,'Phương thức không được hỗ trợ.');
  if(request.method!=='GET'&&request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng trang quản trị của cửa hàng.');
  const auth=await legacy('/api/session');if(!auth.ok)throw new ApiError(503,'Chưa xác minh được đăng nhập.');
  const session=await auth.json();
  if(!session.isAdmin||!['admin','sub-admin'].includes(session.role))throw new ApiError(401,'Vui lòng đăng nhập quản trị.');
  if(session.mustChangePassword)throw new ApiError(403,'Vui lòng đổi mật khẩu tạm trước khi tiếp tục.');
  const catalog=await legacy('/api/admin/catalog?q='+encodeURIComponent(artworkId));if(!catalog.ok)return catalog;
  const entry=(await catalog.json()).items?.find((item:any)=>item.artwork?.id===artworkId);
  if(!entry||entry.deleted)throw new ApiError(404,'Không tìm thấy tác phẩm trong thư viện.');
  if(entry.source!=='admin')throw new ApiError(400,'Chức năng này dành cho ảnh admin tải lên.');
  const token=config.blobToken;
  if(!token||!/^[0-9a-f]{64}$/.test(config.bridgeToken||''))throw new ApiError(503,'Chưa sẵn sàng lưu phiên bản giá. Vui lòng thử lại sau.');
  const namespace=createHash('sha256').update(config.backendUrl||'').digest('hex').slice(0,16);
  const key='hueart-library-pricing/'+namespace+'/'+id+'.json';
  const currentPrices=Object.fromEntries(SALE_OPTIONS.map(({id})=>[id,priceCents(entry.artwork,id)]));
  const initial=():State=>({schema:1,confirmed:{version:1,adminNote:initialNote,pricesCents:currentPrices}});
  function validate(state:State){
   if(state?.schema!==1||!Number.isSafeInteger(state.confirmed?.version)||state.confirmed.version<1||typeof state.confirmed.adminNote!=='string'||state.confirmed.adminNote.length>2000)throw new Error('Invalid pricing snapshot');
   validateArtworkPrices(state.confirmed.pricesCents);
   if(state.pending){const p=state.pending;if(!uuid.test(p.operationId)||!uuid.test(p.claimId)||p.baseVersion!==state.confirmed.version||p.adminNote!==state.confirmed.adminNote||!Number.isFinite(p.startedAt))throw new Error('Invalid pricing intent');validateArtworkPrices(p.pricesCents);}
   return state;
  }
  async function read(){
   const object=await operations.get(key,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}});
   if(!object)return {state:initial(),etag:null as string|null};
   if(object.statusCode!==200||!object.stream||!object.blob.etag)throw new Error('Pricing snapshot unavailable');
   const bytes=await readBoundedBytes(new Request(url,{method:'POST',body:object.stream,duplex:'half'} as RequestInit),16384);
   return {state:validate(JSON.parse(new TextDecoder().decode(bytes))),etag:object.blob.etag};
  }
  async function mutate(change:(state:State)=>boolean){
   for(let attempt=0;attempt<3;attempt++){
    const {state,etag}=await read();if(!change(state))return state;
    validate(state);
    try{await operations.put(key,JSON.stringify(state),{token,access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:Boolean(etag),...(etag?{ifMatch:etag}:{}),cacheControlMaxAge:60});return state;}
    catch(error){if(!(error instanceof BlobPreconditionFailedError))throw error;}
   }
   throw new ApiError(409,'Giá đang được người khác cập nhật. Vui lòng tải lại.');
  }
  const expose=(state:State)=>({id,version:state.confirmed.version,pricesCents:currentPrices,canSave:!state.pending&&equal(currentPrices,state.confirmed.pricesCents),...(state.pending?{error:state.pending.conflict?conflict:uncertain}:!equal(currentPrices,state.confirmed.pricesCents)?{error:conflict}:{})});
  const signingKey=createHmac('sha256',config.bridgeToken!).update('hueart-library-pricing-receipt-v1').digest();
  function sign(confirmed:Confirmed,operationId:string){
   const payload=Buffer.from(JSON.stringify({namespace,id,operationId,...confirmed,expiresAt:Date.now()+7*86400000})).toString('base64url');
   return payload+'.'+createHmac('sha256',signingKey).update(payload).digest('base64url');
  }
  function verify(value:unknown){
   if(typeof value!=='string'||value.length>8192)throw new ApiError(400,'Biên nhận lưu giá không hợp lệ.');
   const [payload,signature,...rest]=value.split('.'),expected=createHmac('sha256',signingKey).update(payload||'').digest();
   const supplied=Buffer.from(signature||'','base64url');
   if(rest.length||supplied.length!==expected.length||!timingSafeEqual(expected,supplied))throw new ApiError(400,'Biên nhận lưu giá không hợp lệ.');
   let receipt:any;try{receipt=JSON.parse(Buffer.from(payload,'base64url').toString());}catch{throw new ApiError(400,'Biên nhận lưu giá không hợp lệ.');}
   if(receipt.namespace!==namespace||receipt.id!==id||!uuid.test(receipt.operationId)||!Number.isSafeInteger(receipt.version)||receipt.version<2||typeof receipt.adminNote!=='string'||receipt.adminNote.length>2000||!Number.isFinite(receipt.expiresAt)||receipt.expiresAt<Date.now())throw new ApiError(400,'Biên nhận lưu giá không hợp lệ hoặc đã hết hạn.');
   validateArtworkPrices(receipt.pricesCents);return receipt;
  }
  async function confirm(confirmed:Confirmed,operationId:string){
   return mutate(state=>{
    if(state.confirmed.version>confirmed.version)return false;
    if(state.confirmed.version===confirmed.version){if(state.confirmed.operationId!==operationId||!equal(state.confirmed.pricesCents,confirmed.pricesCents))throw new ApiError(409,conflict);return false;}
    if(state.pending?.operationId!==operationId||state.pending.baseVersion+1!==confirmed.version||state.pending.adminNote!==confirmed.adminNote||!equal(state.pending.pricesCents,confirmed.pricesCents))throw new ApiError(409,conflict);
    state.confirmed={...confirmed,operationId};delete state.pending;return true;
   });
  }
  if(request.method==='GET')return reply(expose((await read()).state));
  let input:any;try{input=JSON.parse(new TextDecoder().decode(await readBoundedBytes(request,16384)));}catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,'Dữ liệu không hợp lệ.');}
  if(request.method==='POST'){
   const receipt=verify(input?.receipt),state=await confirm({version:receipt.version,pricesCents:receipt.pricesCents,adminNote:receipt.adminNote},receipt.operationId);
   return reply(expose(state));
  }
  const pricesCents=validateArtworkPrices(input?.pricesCents),operationId=input?.operationId;
  if(typeof operationId!=='string'||!uuid.test(operationId)||!Number.isSafeInteger(input.version)||input.version<1)throw new ApiError(400,'Phiên bản giá không hợp lệ. Vui lòng tải lại.');
  let snapshot:State;const claimId=crypto.randomUUID();
  try{
   snapshot=await mutate(state=>{
    if(state.confirmed.operationId===operationId){if(!equal(state.confirmed.pricesCents,pricesCents))throw new ApiError(409,conflict);return false;}
    if(state.confirmed.version!==input.version)throw new ApiError(409,'Giá đã thay đổi. Vui lòng tải lại.');
    // Only the request that creates the claim may dispatch. Even the same
    // operation must not dispatch twice while its first response is unknown.
    if(state.pending)throw new ApiError(409,state.pending.conflict?conflict:'Đang xử lý lần lưu giá trước. Vui lòng tải lại.');
    if(!equal(currentPrices,state.confirmed.pricesCents))throw new ApiError(409,conflict);
    state.pending={baseVersion:input.version,adminNote:state.confirmed.adminNote,pricesCents,operationId,claimId,startedAt:Date.now()};return true;
   });
  }catch(error){
   // A lost Blob response can have committed the intent. Reading it is safe;
   // sending an unrecorded legacy mutation is not.
   if(error instanceof ApiError)throw error;
   const recovered=await read(),intent=recovered.state.pending;if(!intent||intent.claimId!==claimId||intent.operationId!==operationId||!equal(intent.pricesCents,pricesCents))throw error;snapshot=recovered.state;
  }
  if(snapshot.confirmed.operationId===operationId)return reply({id,...snapshot.confirmed,repairReceipt:sign(snapshot.confirmed,operationId),repairPending:false});
  const pending=snapshot.pending!;
  const response=await legacy('/api/admin/submissions/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'accepted',adminNote:pending.adminNote,version:pending.baseVersion,pricesCents})});
  if(!response.ok){
   // 409 or a timeout cannot establish a new safe version. Never try version+1.
   if(response.status===409||response.status>=500){if(response.status===409)await mutate(state=>{if(!state.pending||state.pending.operationId!==operationId)return false;state.pending.conflict=true;return true;});throw new ApiError(response.status===409?409:503,response.status===409?conflict:uncertain);}
   await mutate(state=>{if(state.pending?.operationId!==operationId)return false;delete state.pending;return true;});return response;
  }
  let saved:any;try{saved=await response.json();}catch{throw new ApiError(503,uncertain);}
  if(saved.id!==id||saved.version!==pending.baseVersion+1||saved.status!=='accepted'||saved.adminNote!==pending.adminNote||!saved.pricesCents||!equal(saved.pricesCents,pricesCents))throw new ApiError(503,uncertain);
  const confirmed={version:saved.version,adminNote:saved.adminNote,pricesCents},repairReceipt=sign(confirmed,operationId);
  let repairPending=false;
  try{await confirm(confirmed,operationId);}catch{try{const recovered=(await read()).state;repairPending=recovered.confirmed.operationId!==operationId;}catch{repairPending=true;}}
  return reply({id,...confirmed,repairReceipt,repairPending});
 }catch(error){if(error instanceof ApiError)return reply({error:error.message},error.status);return reply({error:'Chưa lưu được phiên bản giá an toàn. Vui lòng tải lại và thử lại.'},503);}
}
