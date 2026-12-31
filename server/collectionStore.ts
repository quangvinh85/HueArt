import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {createHash} from 'node:crypto';
import {isArtworkCollection,type ArtworkCollection} from '../src/shop/collections';
import {readBoundedBytes} from './limits';
import {ApiError} from './orders';

type Entry={collection:ArtworkCollection;version:number;submissionHash?:string;initialCollection?:ArtworkCollection};
type State={schema:1;entries:Record<string,Entry>};
export type CollectionOperations=Pick<typeof import('@vercel/blob'),'get'|'put'>;
export const legacyCollection=(collection:ArtworkCollection)=>collection==='landscapes'?'perfume-river':collection;
export function collectionKey(id:string){
 const match=/^submission-([0-9a-f]{8})-[0-9a-f-]{27}$/i.exec(id);
 return match?'DHT-ART-'+match[1].toUpperCase():'id:'+id;
}
// One private manifest per legacy database. No image or author data is copied.
export function collectionStore(config:{backendUrl?:string;blobToken?:string},operations:CollectionOperations={get,put}){
 const token=config.blobToken,key='hueart-collections/'+createHash('sha256').update(config.backendUrl||'').digest('hex').slice(0,16)+'/manifest.json';
 const unavailable=()=>new ApiError(503,'Chưa lưu hoặc tải được bộ sưu tập. Giữ nguyên biểu mẫu và thử lại.');
 function validate(state:State){
  if(state?.schema!==1||!state.entries||Array.isArray(state.entries)||Object.keys(state.entries).length>5000)throw unavailable();
  for(const [id,e]of Object.entries(state.entries))if(!/^(DHT-ART-[A-F0-9]{8}|id:[a-z0-9-]{1,100})$/.test(id)||!isArtworkCollection(e?.collection)||!Number.isSafeInteger(e.version)||e.version<0||(e.submissionHash!==undefined&&(!/^[a-f0-9]{64}$/.test(e.submissionHash)||!isArtworkCollection(e.initialCollection))))throw unavailable();
  return state;
 }
 async function read(){
  if(!token)throw unavailable();
  const object=await operations.get(key,{token,access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}});
  if(!object)return {state:{schema:1,entries:{}} as State,etag:null as string|null};
  if(object.statusCode!==200||!object.stream||!object.blob.etag||object.blob.etag.startsWith('W/'))throw unavailable();
  const bytes=await readBoundedBytes(new Request('https://manifest.invalid',{method:'POST',body:object.stream,duplex:'half'} as RequestInit),1024*1024);
  return {state:validate(JSON.parse(new TextDecoder().decode(bytes))),etag:object.blob.etag};
 }
 async function mutate(change:(state:State)=>boolean){
  for(let attempt=0;attempt<4;attempt++){
   const {state,etag}=await read();if(!change(state))return;
   validate(state);const body=JSON.stringify(state);if(Buffer.byteLength(body)>1024*1024)throw unavailable();
   try{await operations.put(key,body,{token,access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:Boolean(etag),...(etag?{ifMatch:etag}:{}),cacheControlMaxAge:60});return;}
   catch(error){
    if(error instanceof BlobPreconditionFailedError)continue;
    // A dropped acknowledgement may follow a committed write. Re-read and let
    // the idempotent change decide whether it is already complete.
    const recovered=await read();if(!change(recovered.state))return;
    throw unavailable();
   }
  }
  throw new ApiError(409,'Bộ sưu tập đang được cập nhật. Vui lòng tải lại rồi thử lại.');
 }
 return {
  async entries(){return (await read()).state.entries;},
  async submitted(reference:string,submissionHash:string,collection:ArtworkCollection,hasConsent:boolean){
   await mutate(state=>{
    const previous=state.entries[reference];
    if(previous){if(previous.submissionHash!==submissionHash||previous.initialCollection!==collection)throw new ApiError(409,'Bộ sưu tập của lần gửi này đã thay đổi. Vui lòng giữ lựa chọn ban đầu khi gửi lại.');return false;}
    // Do not let replaying a pre-adapter upload change an already reviewed work.
    if(hasConsent){if(collection==='landscapes')throw new ApiError(409,'Tác phẩm này đã gửi trước đó. Nhờ admin đổi bộ sưu tập trong thư viện ảnh.');return false;}
    state.entries[reference]={collection,version:0,submissionHash,initialCollection:collection};return true;
   });
  },
  async saved(id:string,collection:ArtworkCollection,version:number){
   await mutate(state=>{
    const key=collectionKey(id),previous=state.entries[key];
    if(previous&&previous.version>=version){if(previous.version===version&&previous.collection!==collection)throw new ApiError(409,'Bộ sưu tập đã thay đổi. Vui lòng tải lại.');return false;}
    state.entries[key]={...previous,collection,version};return true;
   });
  },
 };
}
