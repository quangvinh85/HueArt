import worker from './worker';
import {connectTurso} from './tursoAdapter';
import {privateBlobBucket} from './blobBucket';

type Config=Record<string,string|undefined>;
const fail=(message:string)=>Response.json({error:message},{status:503,headers:{'Cache-Control':'no-store'}});
export function nativeConfiguration(config:Config){
 const required=['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','BLOB_READ_WRITE_TOKEN','HUEART_NATIVE_SECRET','HUEART_BLOB_PREFIX','ADMIN_USERNAME','ADMIN_PASSWORD_HASH'];
 if(required.some(key=>!config[key]))throw new Error('Missing standalone backend configuration');
 if(!/^[a-f0-9]{64}$/.test(config.HUEART_NATIVE_SECRET!))throw new Error('Invalid native signing key');
 if(!/^pbkdf2-sha256\$100000\$[a-f0-9]{48}\$[a-f0-9]{64}$/.test(config.ADMIN_PASSWORD_HASH!))throw new Error('Invalid admin hash');
 // Preview deployments must have an isolated dataset; production is selected explicitly.
 if(config.VERCEL_ENV==='preview'&&(!config.HUEART_BLOB_PREFIX!.startsWith('hueart/preview-')||config.HUEART_DATASET!=='preview'))throw new Error('Preview dataset is not isolated');
 if(config.VERCEL_ENV==='preview'&&(!config.HUEART_PRODUCTION_DATABASE_URL||new URL(config.TURSO_DATABASE_URL!).host===new URL(config.HUEART_PRODUCTION_DATABASE_URL).host))throw new Error('Preview must use a separate database');
 if(config.VERCEL_ENV==='production'&&config.HUEART_DATASET!=='production')throw new Error('Production dataset not confirmed');
 return config;
}
export async function nativeApi(request:Request,config:Config,providedEnv?:any){
 let env:any;
 try{
  nativeConfiguration(config);
  env=providedEnv||{
   DB:connectTurso(config.TURSO_DATABASE_URL!,config.TURSO_AUTH_TOKEN!),
   BUCKET:privateBlobBucket(config.BLOB_READ_WRITE_TOKEN!,config.HUEART_BLOB_PREFIX!),
   ADMIN_EMAIL:'',ADMIN_USERNAME:config.ADMIN_USERNAME,ADMIN_PASSWORD_HASH:config.ADMIN_PASSWORD_HASH,
   ADDITIONAL_ADMIN_USERNAME:config.ADDITIONAL_ADMIN_USERNAME,ADDITIONAL_ADMIN_PASSWORD_HASH:config.ADDITIONAL_ADMIN_PASSWORD_HASH,
   SUB_ADMIN_USERNAME:config.SUB_ADMIN_USERNAME,SUB_ADMIN_PASSWORD_HASH:config.SUB_ADMIN_PASSWORD_HASH,
   VERCEL_BRIDGE_TOKEN:config.HUEART_NATIVE_SECRET,GEMINI_API_KEY:config.GEMINI_API_KEY,
   MAX_MEDIA_STORAGE_MB:config.MAX_MEDIA_STORAGE_MB||'512',
   ASSETS:{fetch:async()=>new Response('Not found',{status:404})},
  };
 }catch{return fail('Backend riêng chưa được cấu hình đầy đủ. Vui lòng liên hệ quản trị viên.');}
 const url=new URL(request.url);
 if(!url.pathname.startsWith('/api/'))return new Response('Not found',{status:404});
 if(!['GET','HEAD','POST','PATCH'].includes(request.method))return new Response('Method not allowed',{status:405});
 if(['POST','PATCH'].includes(request.method)&&request.headers.get('Origin')!==url.origin)return Response.json({error:'Nguồn gửi yêu cầu không hợp lệ.'},{status:403});
 const headers=new Headers();
 for(const name of ['Accept','Content-Type','Origin','Cookie','X-HueArt-Checkout-Key']){const value=request.headers.get(name);if(value)headers.set(name,value);}
 // Never trust caller-supplied ChatGPT identities or Authorization. This
 // credential supplies only the platform gate, never the logged-in admin role.
 headers.set('Authorization','Bearer '+config.HUEART_NATIVE_SECRET);
 const ip=(request.headers.get('x-vercel-forwarded-for')||'').split(',')[0].trim();
 if(/^[a-f0-9:.]{1,64}$/i.test(ip))headers.set('X-HueArt-Client-IP',ip);
 const internal=new Request(url,{method:request.method,headers,...(request.body?{body:request.body,duplex:'half'}:{})} as RequestInit);
 return worker.fetch(internal,env);
}
