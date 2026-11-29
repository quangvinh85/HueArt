import {proxyApi,type VercelBackendConfig} from './vercelProxy.ts';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
class SetupError extends Error {constructor(public status:number,message:string){super(message);}}

// Setup only: credentials are forwarded to Zalo, never logged, persisted or returned.
export async function zaloConnect(request:Request,config:VercelBackendConfig,send:typeof fetch=fetch){
 if(new URL(request.url).pathname!=='/api/admin/zalo-connect')return null;
 try{
  if(request.method!=='POST')throw new SetupError(405,'Vui lòng kết nối từ trang quản trị.');
  if(request.headers.get('Origin')!==new URL(request.url).origin)throw new SetupError(403,'Vui lòng dùng trang quản trị của cửa hàng.');
  const auth=await proxyApi(new Request(new URL('/api/session',request.url),{headers:{Cookie:request.headers.get('Cookie')||''}}),config,send);
  if(!auth.ok)throw new SetupError(503,'Chưa xác minh được đăng nhập. Vui lòng thử lại.');
  const session=await auth.json();
  if(!session.isAdmin||!['admin','sub-admin'].includes(session.role))throw new SetupError(401,'Vui lòng đăng nhập quản trị.');
  if(session.mustChangePassword)throw new SetupError(403,'Vui lòng đổi mật khẩu tạm trước khi kết nối.');
  const bytes=await request.arrayBuffer();if(bytes.byteLength>4096)throw new SetupError(413,'Thông tin kết nối quá dài.');
  let input:any;try{input=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new SetupError(400,'Thông tin kết nối không hợp lệ.');}
  if(!input||typeof input.token!=='string'||!/^[a-zA-Z0-9_:-]{10,300}$/.test(input.token)||!['verify','discover'].includes(input.action))throw new SetupError(400,'Hãy dán đúng mã kết nối do Zalo cấp.');
  const call=async(method:'getMe'|'getWebhookInfo'|'getUpdates',body={})=>{
   let response:Response;
   try{response=await send(`https://bot-api.zaloplatforms.com/bot${input.token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(7000)});}catch{throw new SetupError(502,'Chưa kết nối được với Zalo. Vui lòng thử lại sau.');}
   let data:any;try{data=await response.json();}catch{throw new SetupError(502,'Zalo chưa trả lời hợp lệ. Vui lòng thử lại.');}
   if(!response.ok||data?.ok!==true){
    const providerCode=Number(data?.error_code)||response.status;
    // Zalo documents 408 as an empty long-poll, not an invalid connection.
    if(method==='getUpdates'&&providerCode===408)return null;
    console.warn('Zalo setup provider failure',{method,status:response.status,providerCode});
    if(providerCode===401)throw new SetupError(502,'Zalo không chấp nhận Bot Token. Hãy dán lại token mới nhất.');
    if(providerCode===429)throw new SetupError(429,'Bot đã đạt hạn mức Zalo. Vui lòng kiểm tra hạn mức của bot rồi thử lại.');
    if(providerCode===409)throw new SetupError(409,'Bot đang có một kết nối nhận tin khác. Hãy đóng các trang thiết lập bot khác rồi thử lại.');
    throw new SetupError(502,`Zalo chưa xử lý được yêu cầu ${method} (mã ${providerCode}). Vui lòng thử lại sau.`);
   }
   return data.result;
  };
  const bot=await call('getMe');
  if(!bot||typeof bot.account_name!=='string'||!bot.account_name)throw new SetupError(502,'Zalo chưa trả lại thông tin bot. Vui lòng kiểm tra mã kết nối và thử lại.');
  if(input.action==='verify')return reply({name:String(bot?.account_name||'Bot Zalo').slice(0,100),canJoinGroups:bot?.can_join_groups===true});
  if(!['GROUP','PRIVATE'].includes(input.kind)||typeof input.code!=='string'||!/^HUEART-[A-F0-9]{12}$/.test(input.code))throw new SetupError(400,'Vui lòng tạo lại mã xác nhận trên trang quản trị.');
  if(input.kind==='GROUP'&&bot?.can_join_groups!==true)throw new SetupError(409,'Bot này chưa được Zalo cấp quyền tham gia nhóm. Chưa thể bật nhận đơn trong nhóm với bot này.');
  const webhook=await call('getWebhookInfo');
  if(webhook?.url)throw new SetupError(409,'Bot này đang kết nối với hệ thống khác. Hãy dùng một bot riêng cho HueArt; kết nối hiện có vẫn được giữ nguyên.');
  for(let attempt=0;attempt<(input.listen===true?1:4);attempt++){
   const event=await call('getUpdates',{timeout:input.listen===true?'5':'1'}),message=event?.message;
   if(!message)continue;
   const age=Date.now()-Number(message.date),id=message.chat?.id;
   if(event.event_name!=='message.text.received'||message.chat?.chat_type!==input.kind||message.from?.is_bot!==false||!Number.isFinite(age)||age< -60000||age>600000||typeof message.text!=='string'||!message.text.split(/\s+/).includes(input.code)||typeof id!=='string'||!id||id.length>150||!/^[a-zA-Z0-9_.:-]+$/.test(id))continue;
   return reply({chatId:id,kind:input.kind,name:input.kind==='GROUP'?'Nhóm Zalo đã xác nhận':String(message.from.display_name||'Tài khoản Zalo đã xác nhận').slice(0,100)});
  }
  if(input.listen===true)return reply({pending:true},202);
  throw new SetupError(404,input.kind==='GROUP'?'Chưa thấy mã xác nhận từ nhóm. Trong nhóm, gõ @, chọn bot rồi gửi kèm mã đang hiển thị và bấm lại nút xác nhận.':'Chưa thấy mã xác nhận. Hãy nhắn riêng cho bot đúng mã đang hiển thị rồi bấm lại nút xác nhận.');
 }catch(error){
  if(error instanceof SetupError)return reply({error:error.message},error.status);
  return reply({error:'Chưa hoàn tất kết nối Zalo. Vui lòng thử lại.'},503);
 }
}
