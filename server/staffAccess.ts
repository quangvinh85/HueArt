import {proxyApi,type VercelBackendConfig} from './vercelProxy.ts';
import {isRevokedStaff} from './revokedStaff.ts';
const expired='__Host-hueart_admin=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
const json=(body:unknown,status=200,clear=false)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(clear?{'Set-Cookie':expired}:{})}});
// Run before every Vercel gateway, including gateways backed by private Blob.
// The legacy backend owns session verification; caller identity headers are ignored.
export async function staffAccess(request:Request,config:VercelBackendConfig,send:typeof fetch=fetch):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname;
 if(request.method!=='GET'&&request.headers.get('Origin')!==url.origin)return null;
 if(path==='/api/admin-auth/logout')return null;
 if(path==='/api/admin-auth/login'&&request.method==='POST'){
  try{const body=await request.clone().json();if(isRevokedStaff(body?.username))return json({error:'Tên đăng nhập hoặc mật khẩu không đúng.'},401,true);}catch{}
 }
 const token=request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>/^__Host-hueart_admin=[0-9a-f]{64}$/.test(s));
 if(!token)return null;
 const headers={Cookie:token,Origin:url.origin};
 try{
  const session=await proxyApi(new Request(new URL('/api/session',url.origin),{headers}),config,send);
  if(!session.ok||!session.headers.get('Content-Type')?.includes('application/json'))throw new Error('Session unavailable');
  const identity=await session.json();
  if(!identity||typeof identity.isAdmin!=='boolean')throw new Error('Invalid session');
  if(!isRevokedStaff(identity.username))return null;
  // Revoke the presented legacy session as well as refusing it here. Other
  // sessions for this username are refused and revoked when next presented.
  await proxyApi(new Request(new URL('/api/admin-auth/logout',url.origin),{method:'POST',headers}),config,send);
  return path==='/api/session'?json({...identity,isAdmin:false,role:null,username:null,mustChangePassword:false},200,true):json({error:'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ chủ website.'},403,true);
 }catch{return json({error:'Chưa xác minh được phiên quản trị. Vui lòng thử lại.'},503);}
}
