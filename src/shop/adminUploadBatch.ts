import {newArtworkPriceDraft} from './newArtworkPrices';
import type {PreparedImage} from './prepareImage';
import type {SaleOptionId} from './catalog';

export const MAX_ADMIN_UPLOAD_FILES=5;
export type AdminArtworkFields={title:string;titleEn:string;titleFr:string;authorName:string;location:string;story:string;collection:string};
export type UploadStatus='empty'|'preparing'|'ready'|'uploading'|'uploaded'|'error';
export function adminArtworkDraft(file:File|null=null){
 return {id:crypto.randomUUID(),file,prepared:null as PreparedImage|null,status:(file?'preparing':'empty') as UploadStatus,error:'',uncertain:false,publish:true,
  fields:{title:file?file.name.replace(/\.[^.]+$/,'').slice(0,160):'',titleEn:'',titleFr:'',authorName:'NHIẾP ẢNH NGHỆ THUẬT HUẾ',location:'',story:'',collection:'imperial-echoes'} as AdminArtworkFields,
  prices:newArtworkPriceDraft()};
}
export type AdminUploadDraft=ReturnType<typeof adminArtworkDraft>;
export function addAdminUploadFiles(items:AdminUploadDraft[],files:File[]):AdminUploadDraft[]{
 if(!files.length)return items;
 const existing=items.filter(item=>item.file),empty=items.find(item=>!item.file);
 if(existing.length+files.length>MAX_ADMIN_UPLOAD_FILES)throw new Error('Mỗi lần chọn tối đa 5 ảnh. Vui lòng chọn lại.');
 const added=files.map((file,index)=>{const draft=adminArtworkDraft(file);return index===0&&empty?{...draft,fields:{...empty.fields,title:empty.fields.title||draft.fields.title},prices:{...empty.prices},publish:empty.publish}:draft;});
 return [...existing,...added];
}
export type UploadAttempt={signature:string;key:string};
export function adminUploadAttempt(previous:UploadAttempt|undefined,signature:string):UploadAttempt{
 return previous?.signature===signature?previous:{signature,key:crypto.randomUUID()};
}
export class AdminUploadError extends Error {status:number;constructor(message:string,status=0){super(message);this.status=status;}}
export async function uploadAdminArtwork(item:AdminUploadDraft,pricesCents:Record<SaleOptionId,number>,submissionKey:string,send:typeof fetch=fetch){
 if(!item.file||!item.prepared)throw new AdminUploadError('Vui lòng chọn ảnh và chờ tạo ảnh xem trước.');
 const data=new FormData();data.append('image',item.file);
 for(const [size,value] of Object.entries(item.prepared.files))data.append('preview'+size,value);
 data.append('metadata',JSON.stringify({...item.fields,publish:item.publish,pricesCents,rightsConfirmed:true,submissionKey}));
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
 try{
  const response=await send('/api/admin/artworks',{method:'POST',credentials:'same-origin',body:data,signal:controller.signal});
  const result=response.headers.get('Content-Type')?.includes('application/json')?await response.json().catch(()=>null):null;
  if(!response.ok)throw new AdminUploadError(typeof result?.error==='string'?result.error:'Không tải được ảnh lên. Vui lòng thử lại.',response.status);
  if(typeof result?.reference!=='string'||!result.reference||typeof result?.artworkId!=='string'||!result.artworkId.startsWith('submission-'))throw new AdminUploadError('Chưa xác nhận được ảnh đã lưu. Bấm lưu lại để kiểm tra, không chọn lại ảnh.');
  return result as {reference:string;artworkId:string};
 }catch(error){
  if(error instanceof AdminUploadError)throw error;
  throw new AdminUploadError('Chưa xác nhận được ảnh đã lưu. Bấm lưu lại để kiểm tra, không chọn lại ảnh.');
 }finally{clearTimeout(timer);}
}

// Keep one request per image within existing upload limits. Retry is manual.
export async function runAdminUploadQueue<T extends {id:string;status:UploadStatus}>(items:T[],save:(item:T)=>Promise<unknown>,update:(id:string,status:UploadStatus,error?:string,uncertain?:boolean)=>void){
 let saved=items.filter(item=>item.status==='uploaded').length,failed=0;
 for(const item of items){
  if(item.status==='uploaded')continue;
  update(item.id,'uploading','');
  try{await save(item);saved++;update(item.id,'uploaded','');}
  catch(error){failed++;const uncertain=!(error instanceof AdminUploadError)||error.status===0||error.status===409||error.status>=500;update(item.id,'error',error instanceof Error?error.message:'Không tải được ảnh lên. Vui lòng thử lại.',uncertain);
   if(error instanceof AdminUploadError&&[401,403,429].includes(error.status))break;
  }
 }
 return {saved,failed,complete:saved===items.length};
}
