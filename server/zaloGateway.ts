import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {proxyApi,type VercelBackendConfig} from './vercelProxy';
import {ApiError,validateOrder} from './orders';
import {readBoundedBytes} from './limits';
import {PAYMENT_METHOD_LABELS} from '../src/shop/paymentTypes';
import {zaloConnect} from './zaloConnect';

type Config=VercelBackendConfig&{blobToken?:string;environment:'production'|'preview';suggestedPhones?:string[]};
type Secret={iv:string|number[];bytes:string|number[]};
type Recipient={chatId:string;phone:string;name:string};
type Target={chatId:string;status:'sending'|'sent'|'failed';error?:string};
type Delivery={order_id:string;order_number:string;status:'sending'|'sent'|'failed';attempts:number;created_at:string;last_attempt_at:string;sent_at:string|null;last_error:string;payload?:Secret;targets?:Target[]};
type State={version:number;enabled:boolean;chatId:string;recipients?:Recipient[];secret:Secret|null;connectionId:string;testedConnectionId?:string;testedAt?:number;lastTestAt?:number;enabledAt:number;deliveries:Delivery[]};
type Operations=Pick<typeof import('@vercel/blob'),'get'|'put'>;
const empty=():State=>({version:0,enabled:false,chatId:'',secret:null,connectionId:'',enabledAt:0,deliveries:[]});
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const orderId=/^DHT-[0-9]{8}-[A-F0-9]{8}$/;
export const isZaloGatewayRoute=(path:string)=>path==='/api/orders'||/^\/api\/admin\/zalo-notifications(?:\/(?:test|connect)|\/DHT-[0-9]{8}-[A-F0-9]{8}\/retry)?$/.test(path);
const recipients=(state:State):Recipient[]=>state.recipients?.length?state.recipients:state.chatId?[{chatId:state.chatId,phone:'',name:'Zalo đã xác nhận'}]:[];
const safe=(state:State)=>({version:state.version,enabled:state.enabled,chatId:state.chatId,recipients:recipients(state),tokenConfigured:Boolean(state.secret),requiresToken:false,deliveries:state.deliveries.slice(-30).reverse().map(({payload,...delivery})=>delivery)});
async function cryptKey(config:Config){
 if(!/^[0-9a-f]{64}$/.test(config.bridgeToken||''))throw new ApiError(503,'Chưa có khóa bảo mật thông báo Zalo.');
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode('hueart-vercel-zalo-v1:'+config.bridgeToken)),'AES-GCM',false,['encrypt','decrypt']);
}
const decode=(value:string|number[])=>typeof value==='string'?new Uint8Array(Buffer.from(value,'base64')):new Uint8Array(value);
async function seal(value:string,config:Config):Promise<Secret>{const iv=crypto.getRandomValues(new Uint8Array(12));return {iv:Buffer.from(iv).toString('base64'),bytes:Buffer.from(await crypto.subtle.encrypt({name:'AES-GCM',iv},await cryptKey(config),new TextEncoder().encode(value))).toString('base64')};}
async function open(secret:Secret,config:Config){return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(secret.iv)},await cryptKey(config),decode(secret.bytes)));}
export async function zaloGateway(request:Request,config:Config,send:typeof fetch=fetch,operations:Operations={get,put}):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname,checkout=path==='/api/orders'&&request.method==='POST';
 if(!isZaloGatewayRoute(path)||path==='/api/orders'&&!checkout)return null;
 const key='hueart-zalo/'+config.environment+'/notifications.json',token=config.blobToken;
 const expose=(state:State)=>({...safe(state),suggestedPhones:(config.suggestedPhones||[]).filter(phone=>/^0[0-9]{9}$/.test(phone)).slice(0,2)});
 const legacy=(route:string,init:RequestInit={})=>proxyApi(new Request(new URL(route,url.origin),{...init,headers:{Cookie:request.headers.get('Cookie')||'',Origin:url.origin,...init.headers}}),config,send);
 async function read(){
  const blob=await operations.get(key,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}});
  if(!blob)return {state:empty(),etag:null as string|null};
  if(blob.statusCode!==200||!blob.stream||!blob.blob.etag)throw new Error('State unavailable');
  const state=JSON.parse(new TextDecoder().decode(await readBoundedBytes(new Request(url,{method:'POST',body:blob.stream,duplex:'half'} as RequestInit),1048576))) as State;
  if(!Number.isInteger(state.version)||!Array.isArray(state.deliveries))throw new Error('Invalid state');
  return {state,etag:blob.blob.etag};
 }
 async function mutate(change:(state:State)=>void){
  for(let attempt=0;attempt<3;attempt++){
   const {state,etag}=await read();
   // Retain failures for manual recovery; old successful records no longer need customer data.
   state.deliveries=state.deliveries.filter(item=>item.status!=='sent'||Date.parse(item.created_at)>Date.now()-30*86400000);
   while(state.deliveries.length>=100){const oldest=state.deliveries.findIndex(item=>item.status==='sent'&&Date.parse(item.created_at)<Date.now()-900000);if(oldest<0)break;state.deliveries.splice(oldest,1);}
   change(state);
   const serialized=JSON.stringify(state);if(new TextEncoder().encode(serialized).length>1048576)throw new ApiError(503,'Lịch sử thông báo đã đầy. Vui lòng kiểm tra các tin gửi lỗi.');
   try{await operations.put(key,serialized,{token,access:'private',contentType:'application/json',addRandomSuffix:false,cacheControlMaxAge:60,...(etag?{ifMatch:etag}:{allowOverwrite:false})});return state;}
   catch(error){if(error instanceof BlobPreconditionFailedError||/already exists/i.test(error instanceof Error?error.message:''))continue;throw error;}
  }
  throw new ApiError(409,'Cài đặt vừa thay đổi. Vui lòng cập nhật trạng thái rồi thử lại.');
 }
 async function call(botToken:string,method:'getMe'|'sendMessage',body:unknown){
  let response:Response;
  try{response=await send(`https://bot-api.zaloplatforms.com/bot${botToken}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)});}
  catch{throw new ApiError(502,'Chưa xác định Zalo đã nhận tin. Kiểm tra Zalo trước khi gửi lại để tránh trùng tin.');}
  let data:any;try{data=await response.json();}catch{throw new ApiError(502,'Zalo trả về phản hồi không hợp lệ.');}
  if(!response.ok||data?.ok!==true){const code=Number(data?.error_code)||response.status;throw new ApiError(502,code===422?'Bot chưa được phép nhắn tới tài khoản nhận đơn. Mở chat với bot và gửi một tin nhắn rồi thử lại.':code===429?'Bot đã đạt hạn mức tin nhắn Zalo.':`Zalo từ chối gửi tin (mã ${code}). Vui lòng kiểm tra kết nối.`);}
  return data.result;
 }
 async function deliver(id:string,retry=false){
  let claimed=false,snapshot:State|undefined;
  await mutate(state=>{
   claimed=false;const row=state.deliveries.find(item=>item.order_id===id);
   if(!state.enabled||!state.secret||!row?.payload)return;
   if(retry&&row.status!=='sent'&&(row.status!=='sending'||Date.parse(row.last_attempt_at)<Date.now()-600000)){
    row.status='sending';row.attempts++;row.last_attempt_at=new Date().toISOString();row.last_error='';claimed=true;snapshot=structuredClone(state);
   }
  });
  if(!claimed||!snapshot)throw new ApiError(409,'Thông báo đã gửi hoặc đang xử lý. Vui lòng kiểm tra Zalo trước khi thử lại.');
  await sendClaimed(snapshot,id);
 }
 async function sendClaimed(state:State,id:string){
  const row=state.deliveries.find(item=>item.order_id===id)!,targets=row.targets||[{chatId:state.chatId,status:'sending' as const}];
  const botToken=await open(state.secret!,config),text=await open(row.payload!,config);
  for(const target of targets){
   if(target.status==='sent')continue;
   let failure='';
   try{await call(botToken,'sendMessage',{chat_id:target.chatId,text});}catch(error){failure=error instanceof ApiError?error.message:'Không gửi được thông báo Zalo.';}
   target.status=failure?'failed':'sent';target.error=failure;
   // Persist each account's result so retry never re-sends to an account already done.
   await mutate(current=>{const stored=current.deliveries.find(item=>item.order_id===id);if(stored&&stored.status==='sending'&&stored.attempts===row.attempts)stored.targets=structuredClone(targets);});
  }
  const failure=targets.filter(target=>target.status!=='sent').map(target=>target.error).filter(Boolean).join(' · ');
  await mutate(current=>{const stored=current.deliveries.find(item=>item.order_id===id);if(stored&&stored.status==='sending'&&stored.attempts===row.attempts){stored.status=failure?'failed':'sent';stored.last_error=failure;stored.sent_at=failure?null:new Date().toISOString();if(!failure)delete stored.payload;}});
 }
 try{
  if(!token){if(checkout)return null;throw new ApiError(503,'Kho bảo mật thông báo chưa sẵn sàng.');}
  if(checkout){
   let state:State;try{state=(await read()).state;}catch{console.error('Zalo state unavailable; checkout remains available');return null;}
   if(!state.enabled||!state.secret)return null;
   const copy=request.clone(),response=await proxyApi(request,config,send);
   if(!response.ok)return response;
   try{
    const receipt=await response.clone().json(),body=JSON.parse(new TextDecoder().decode(await readBoundedBytes(copy,32768)));
    const age=Date.now()-Date.parse(receipt.createdAt);
    if(!orderId.test(receipt.orderNumber)||!Number.isFinite(age)||age< -60000||age>900000||Date.parse(receipt.createdAt)<state.enabledAt||receipt.status!=='new')return response;
    if(state.deliveries.some(item=>item.order_id===receipt.orderNumber))return response;
    // Checkout has already validated this exact body. Catalogue is only for labels;
    // an unavailable/changed catalogue must not prevent a saved-order alert.
    let checked:any={name:String(body.customer.name).trim().slice(0,100),phone:String(body.customer.phone).trim().slice(0,30),address:String(body.customer.address||'').slice(0,500),note:String(body.customer.note||'').slice(0,1000),paymentMethod:receipt.paymentMethod,items:body.items.map((item:any)=>({title:String(item.artworkId),optionTitle:String(item.optionId),quantity:item.quantity}))};
    try{const catalogueResponse=await legacy('/api/catalog');if(catalogueResponse.ok)checked=validateOrder(body,(await catalogueResponse.json()).artworks);}catch{/* Keep IDs and authoritative receipt totals if labels are temporarily unavailable. */}
    const money=(cents:number)=>`${(cents/100).toLocaleString('vi-VN')} USD ~ ${Math.round(cents/100*receipt.exchangeRate).toLocaleString('vi-VN')} VND`;
    const footer=`Quản lý đơn: ${url.origin}/admin`;
    const lines=[`ĐƠN HÀNG MỚI · ${receipt.orderNumber}`,`Khách: ${checked.name}`,`Điện thoại: ${checked.phone}`,checked.address&&`Giao tới: ${checked.address.slice(0,300)}`,...checked.items.slice(0,6).map((item:any,i:number)=>`${i+1}. ${item.title.slice(0,65)} · ${item.optionTitle} × ${item.quantity}`),checked.items.length>6&&`Và ${checked.items.length-6} lựa chọn khác; xem đầy đủ trong admin.`,`Tiền ảnh: ${money(receipt.subtotalCents)}`,receipt.shippingCents===null?'Phí giao hàng: chờ báo phí':`Phí giao hàng: ${money(receipt.shippingCents)}`,`Tổng${receipt.shippingCents===null?' tạm tính':''}: ${money(receipt.subtotalCents+(receipt.shippingCents||0))}`,`Thanh toán: ${PAYMENT_METHOD_LABELS[checked.paymentMethod as keyof typeof PAYMENT_METHOD_LABELS]}`,checked.note&&`Ghi chú: ${checked.note.slice(0,180)}`].filter(Boolean).join('\n');
    const payload=await seal(lines.slice(0,1999-footer.length)+'\n'+footer,config);let claimed=false,snapshot:State|undefined;
    await mutate(current=>{
     claimed=false;if(!current.enabled||!current.secret||current.connectionId!==state.connectionId||current.deliveries.some(item=>item.order_id===receipt.orderNumber))return;
     if(current.deliveries.length>=100)throw new Error('Notification retention limit reached');
     current.deliveries.push({order_id:receipt.orderNumber,order_number:receipt.orderNumber,status:'sending',attempts:1,created_at:receipt.createdAt,last_attempt_at:new Date().toISOString(),sent_at:null,last_error:'',payload,targets:recipients(current).map(recipient=>({chatId:recipient.chatId,status:'sending'}))});claimed=true;snapshot=structuredClone(current);
    });
    if(claimed&&snapshot)await sendClaimed(snapshot,receipt.orderNumber);
   }catch{console.error('Zalo notification failed; order remains saved in legacy backend');}
   return response;
  }
  if(!['GET','PATCH','POST'].includes(request.method))throw new ApiError(405,'Phương thức không được hỗ trợ.');
  if(request.method!=='GET'&&request.headers.get('Origin')!==url.origin)throw new ApiError(403,'Vui lòng dùng trang quản trị của cửa hàng.');
  const auth=await legacy('/api/session');if(!auth.ok)throw new ApiError(503,'Chưa xác minh được đăng nhập.');const session=await auth.json();
  if(!session.isAdmin||!['admin','sub-admin'].includes(session.role))throw new ApiError(401,'Vui lòng đăng nhập quản trị.');
  if(session.mustChangePassword)throw new ApiError(403,'Vui lòng đổi mật khẩu tạm trước khi tiếp tục.');
  if(request.method==='GET'&&path==='/api/admin/zalo-notifications'){
   const {state}=await read();if(state.secret)return reply(expose(state));
   const old=await legacy('/api/admin/zalo-notifications');if(!old.ok)return old;const prior=await old.json();
   return reply({...expose(state),chatId:prior.chatId||'',requiresToken:Boolean(prior.tokenConfigured&&prior.chatId),legacyEnabled:Boolean(prior.enabled)});
  }
  if(request.method==='POST'&&path.endsWith('/connect')){
   const state=(await read()).state;if(!state.secret)throw new ApiError(400,'Vui lòng kết nối bot trước.');
   const input=JSON.parse(new TextDecoder().decode(await readBoundedBytes(request,4096)));
   const headers=new Headers(request.headers);headers.set('Content-Type','application/json');
   return zaloConnect(new Request(new URL('/api/admin/zalo-connect',url.origin),{method:'POST',headers,body:JSON.stringify({action:input.action,kind:'PRIVATE',code:input.code,listen:input.listen,token:await open(state.secret,config)})}),config,send);
  }
  if(request.method==='PATCH'&&path==='/api/admin/zalo-notifications'){
   const input=JSON.parse(new TextDecoder().decode(await readBoundedBytes(request,4096)));
   if(typeof input.enabled!=='boolean'||typeof input.chatId!=='string'||!input.chatId||!/^[a-zA-Z0-9_.:-]{1,150}$/.test(input.chatId)||!Number.isInteger(input.version)||input.token!==undefined&&(typeof input.token!=='string'||!/^[a-zA-Z0-9_:-]{10,300}$/.test(input.token)))throw new ApiError(400,'Cài đặt thông báo không hợp lệ.');
   let secret:Secret|undefined;
   const phone=typeof input.phone==='string'&&/^0[0-9]{9}$/.test(input.phone)?input.phone:'';
   const name=typeof input.name==='string'?input.name.slice(0,100):'Zalo đã xác nhận';
   if(input.recipientMode==='add'){
    const current=(await read()).state;if(!current.secret||secret||input.token)throw new ApiError(400,'Dùng kết nối bot đã lưu để thêm nơi nhận.');
    if(current.version!==input.version)throw new ApiError(409,'Cài đặt đã thay đổi. Vui lòng cập nhật trạng thái rồi thử lại.');
    if(recipients(current).some(item=>item.chatId===input.chatId))throw new ApiError(409,'Tài khoản Zalo này đã có trong danh sách nhận đơn.');
    if(recipients(current).length>=2)throw new ApiError(400,'Đã có hai tài khoản Zalo nhận đơn.');
    await call(await open(current.secret,config),'sendMessage',{chat_id:input.chatId,text:'HUEARTPHOTO: Tài khoản này đã xác nhận để nhận thông báo đơn hàng cùng cửa hàng.'});
    const next=await mutate(state=>{
     if(state.version!==input.version)throw new ApiError(409,'Cài đặt đã thay đổi. Vui lòng cập nhật trạng thái rồi thử lại.');
     const list=recipients(state);if(list.length>=2||list.some(item=>item.chatId===input.chatId))throw new ApiError(409,'Nơi nhận đã thay đổi. Vui lòng tải lại.');
     state.recipients=[...list,{chatId:input.chatId,phone,name}];state.connectionId=crypto.randomUUID();state.version++;
     if(state.enabled){state.testedConnectionId=state.connectionId;state.testedAt=Date.now();}
    });return reply(expose(next));
   }
   if(input.token){const bot=await call(input.token,'getMe',{});if(typeof bot?.account_name!=='string')throw new ApiError(502,'Chưa xác minh được bot.');secret=await seal(input.token,config);}
   if(input.enabled){const old=await legacy('/api/admin/zalo-notifications');if(!old.ok)throw new ApiError(503,'Chưa kiểm tra được đường gửi cũ.');if((await old.json()).enabled)throw new ApiError(409,'Đường gửi cũ vẫn đang bật. Cần tạm dừng đường gửi cũ trước để tránh thông báo trùng.');}
   const next=await mutate(state=>{
    if(state.version!==input.version)throw new ApiError(409,'Cài đặt đã thay đổi. Vui lòng cập nhật trạng thái rồi thử lại.');
    const changed=Boolean(secret)||state.chatId!==input.chatId;
    if(changed&&input.enabled)throw new ApiError(400,'Lưu kết nối và gửi tin thử trước khi bật.');
    if(input.enabled&&(!state.secret||state.testedConnectionId!==state.connectionId||Date.now()-(state.testedAt||0)>600000))throw new ApiError(400,'Gửi tin thử thành công trước khi bật nhận đơn.');
    if(changed){state.connectionId=crypto.randomUUID();state.testedConnectionId='';state.testedAt=0;}
    if(state.chatId!==input.chatId||!state.recipients?.length)state.recipients=[{chatId:input.chatId,phone,name}];
    else if(phone)state.recipients=state.recipients.map(item=>item.chatId===input.chatId?{...item,phone,name}:item);
    if(secret)state.secret=secret;state.chatId=input.chatId;if(input.enabled&&!state.enabled)state.enabledAt=Date.now();state.enabled=input.enabled;state.version++;
   });return reply(expose(next));
  }
  if(request.method==='POST'&&path.endsWith('/test')){
   const current=await mutate(state=>{if(!state.secret||!state.chatId)throw new ApiError(400,'Vui lòng nhập lại Bot Token để cập nhật đường gửi.');if(Date.now()-(state.lastTestAt||0)<10000)throw new ApiError(429,'Vui lòng chờ 10 giây trước khi gửi tin thử lại.');state.lastTestAt=Date.now();});
   const botToken=await open(current.secret!,config);
   for(const recipient of recipients(current))await call(botToken,'sendMessage',{chat_id:recipient.chatId,text:'HUEARTPHOTO: Kết nối thông báo thành công. Zalo này sẽ nhận đơn hàng mới sau khi bật thông báo trong admin.'});
   await mutate(state=>{if(state.connectionId!==current.connectionId)throw new ApiError(409,'Kết nối vừa thay đổi. Vui lòng thử lại.');state.testedConnectionId=current.connectionId;state.testedAt=Date.now();});return reply({ok:true});
  }
  const retry=/\/((?:DHT-)[0-9]{8}-[A-F0-9]{8})\/retry$/.exec(path);
  if(request.method==='POST'&&retry){await deliver(retry[1],true);return reply({ok:true});}
  throw new ApiError(405,'Phương thức không được hỗ trợ.');
 }catch(error){if(error instanceof ApiError)return reply({error:error.message},error.status);console.error('Zalo gateway request failed');return reply({error:'Chưa xử lý được thông báo Zalo. Vui lòng thử lại.'},503);}
}
