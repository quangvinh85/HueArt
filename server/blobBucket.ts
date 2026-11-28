import {get,put,del} from '@vercel/blob';
import {Buffer} from 'node:buffer';

// Every object, including previews, lives in a PRIVATE store. Only the API
// decides which bytes are public; original images never get public Blob URLs.
export function privateBlobBucket(token:string,prefix:string,operations={get,put,del}){
 if(!token||!/^hueart\/[a-z0-9-]{1,64}\/$/.test(prefix))throw new Error('Invalid private storage configuration');
 const pathname=(key:string)=>{
  if(!/^[a-zA-Z0-9/_\-.]+$/.test(key)||key.startsWith('/')||key.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid object key');
  return prefix+key;
 };
 return {
  async put(key:string,bytes:Uint8Array,options?:{httpMetadata?:{contentType?:string}}){
   await operations.put(pathname(key),Buffer.from(bytes),{token,access:'private',addRandomSuffix:false,allowOverwrite:true,contentType:options?.httpMetadata?.contentType||'application/octet-stream',cacheControlMaxAge:60});
  },
  async get(key:string){
   const result=await operations.get(pathname(key),{token,access:'private',useCache:false});
   if(!result)return null;
   if(result.statusCode!==200||!result.stream)throw new Error('Private object read failed');
   return {body:result.stream};
  },
  async delete(key:string){await operations.del(pathname(key),{token});},
 };
}
