import {securityHeaders} from '../server/securityHeaders.js';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import process from 'node:process';
import { proxyApi,MAX_VERCEL_BODY } from '../server/vercelProxy.ts';
import {zaloConnect} from '../server/zaloConnect.ts';
import {staffAccess} from '../server/staffAccess.ts';

export default async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse){
  for(const [key,value] of Object.entries(securityHeaders()))res.setHeader(key,value);
  try{
    const host=req.headers.host||'';
    const allowedHosts=(process.env.HUEART_PUBLIC_HOSTS||'').split(',').map(value=>value.trim()).filter(Boolean);
    // Vercel controls routing to assigned domains. An explicit allowlist is optional.
    if(!/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(host)||(allowedHosts.length>0&&!allowedHosts.includes(host))){res.statusCode=400;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:'Tên miền chưa được cấu hình cho API.'}));return;}
    const headers=new Headers();
    for(const [key,value] of Object.entries(req.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(', '):value);
    let body:Buffer|undefined;
    if(req.method!=='GET'&&req.method!=='HEAD'){
      if(Number(req.headers['content-length'])>MAX_VERCEL_BODY)throw new Error('BODY_TOO_LARGE');
      if(req.body!==undefined)body=Buffer.isBuffer(req.body)?req.body:Buffer.from(typeof req.body==='string'?req.body:JSON.stringify(req.body));
      else{const chunks:Buffer[]=[];let length=0;for await(const value of req){const chunk=Buffer.isBuffer(value)?value:Buffer.from(value);length+=chunk.length;if(length>MAX_VERCEL_BODY)throw new Error('BODY_TOO_LARGE');chunks.push(chunk);}body=Buffer.concat(chunks);}
      if(body.length>MAX_VERCEL_BODY)throw new Error('BODY_TOO_LARGE');
    }
    const publicUrl=new URL('https://'+host+req.url);
    if(publicUrl.pathname==='/api/backend' && publicUrl.searchParams.has('__hueart_route')){
      publicUrl.pathname='/api/'+publicUrl.searchParams.get('__hueart_route');
      publicUrl.searchParams.delete('__hueart_route');
    }
    const incoming=new Request(publicUrl,{method:req.method,headers,body:body?new Uint8Array(body).buffer:undefined});
    const backendConfig={
      backendUrl:process.env.HUEART_BACKEND_URL,
      serviceToken:process.env.HUEART_BACKEND_SERVICE_TOKEN,
      bridgeToken:process.env.HUEART_BACKEND_BRIDGE_TOKEN,
    };
    const denied=await staffAccess(incoming,backendConfig);
    if(denied){
      res.statusCode=denied.status;denied.headers.forEach((value,key)=>{if(key.toLowerCase()!=='set-cookie')res.setHeader(key,value);});
      const cookies=denied.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies);
      res.end(await denied.text());return;
    }
    const dispatch=async(incoming:Request)=>{
    const publicUrl=new URL(incoming.url);
    const bannerRoute=/^\/api\/(?:homepage-settings|admin\/(?:homepage-settings|homepage-banners)|homepage-banners\/[0-9a-f-]{36})$/.test(publicUrl.pathname);
    const bannerResponse=process.env.HUEART_BANNERS_ENABLED==='true'&&bannerRoute
      ?await (await import('../server/banner-gateway.generated.mjs')).bannerGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN,prefix:process.env.VERCEL_ENV==='production'?'hueart-banners/production/':'hueart-banners/preview/'})
      :null;
    const zaloRoute=publicUrl.pathname==='/api/orders'&&incoming.method==='POST'||publicUrl.pathname.startsWith('/api/admin/zalo-notifications');
    const notificationResponse=zaloRoute?await (await import('../server/zalo-gateway.generated.mjs')).zaloGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN,environment:process.env.VERCEL_ENV==='production'?'production':'preview',suggestedPhones:(process.env.HUEART_ZALO_RECIPIENT_PHONES||'').split(',').map(phone=>phone.trim())}):null;
    const revenueRoute=publicUrl.pathname==='/api/submissions'&&incoming.method==='POST'||/^\/api\/admin\/submissions(?:\/[0-9a-f-]{36})?$/.test(publicUrl.pathname);
    const revenueResponse=revenueRoute?await (await import('../server/revenue-gateway.generated.mjs')).revenueGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN,environment:process.env.VERCEL_ENV==='production'?'production':'preview',backendRevenueVersion:process.env.HUEART_BACKEND_REVENUE_VERSION}):null;
    const pricingRoute=/^\/api\/admin\/library-prices\/submission-[0-9a-f-]{36}$/.test(publicUrl.pathname);
    const pricingResponse=pricingRoute?await (await import('../server/library-pricing-gateway.generated.mjs')).libraryPricingGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN}):null;
    const collectionRoute=incoming.method==='GET'&&(publicUrl.pathname==='/api/catalog'||publicUrl.pathname==='/api/admin/catalog')||incoming.method==='PATCH'&&/^\/api\/admin\/catalog\/[a-z0-9-]{1,100}$/.test(publicUrl.pathname);
    const collectionResponse=collectionRoute?await (await import('../server/collection-gateway.generated.mjs')).collectionGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN}):null;
    return bannerResponse||notificationResponse||revenueResponse||pricingResponse||collectionResponse||await zaloConnect(incoming,backendConfig)||await proxyApi(incoming,backendConfig);
    };
    const qualityRoute=publicUrl.pathname==='/api/submissions'&&incoming.method==='POST'||publicUrl.pathname==='/api/admin/artworks'&&incoming.method==='POST'||/^\/api\/catalog\/[0-9a-f-]{36}\/preview$/.test(publicUrl.pathname)&&publicUrl.searchParams.get('quality')==='high'||publicUrl.pathname.startsWith('/api/admin/photo-previews/');
    const result=qualityRoute?await (await import('../server/photo-quality-gateway.generated.mjs')).photoQualityGateway(incoming,{...backendConfig,blobToken:process.env.BLOB_READ_WRITE_TOKEN},dispatch)||await dispatch(incoming):await dispatch(incoming);
    res.statusCode=result.status;
    result.headers.forEach((value,key)=>{if(key.toLowerCase()!=='set-cookie')res.setHeader(key,value);});
    const cookies=result.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies);
    if(result.body)Readable.fromWeb(result.body as any).on('error',()=>res.destroy()).pipe(res);else res.end();
  }catch(error){
    if(res.headersSent){res.end();return;}
    res.statusCode=error instanceof Error&&error.message==='BODY_TOO_LARGE'?413:500;
    res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
    res.end(JSON.stringify({error:res.statusCode===413?'Ảnh gửi từ Vercel tối đa 3 MB.':'Chưa xử lý được yêu cầu. Vui lòng thử lại.'}));
  }
}
