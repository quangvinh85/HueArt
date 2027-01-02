import {useEffect,useRef,useState} from 'react';
import {ImagePlus,Upload,X,CheckCircle} from 'lucide-react';
import {useShopLanguage} from './language';
import {MAX_UPLOAD_MB} from './platform';
import {ProtectedImage} from './ProtectedImage';
import {uploadImageFile} from './uploadImageFile';
import {prepareImage} from './prepareImage';
import Modal from './Modal';
import {SALE_OPTIONS} from './catalog';
import {parseArtworkPriceDraft} from './artworkPriceDraft';
import {MAX_ADMIN_UPLOAD_FILES,adminArtworkDraft,addAdminUploadFiles,adminUploadAttempt,uploadAdminArtwork,runAdminUploadQueue,type AdminUploadDraft,type UploadAttempt} from './adminUploadBatch';

export default function AdminUploadModal({onClose,onUploaded}:{onClose:()=>void;onUploaded:()=>void}){
 const {tr}=useShopLanguage();
 const [items,setItems]=useState<AdminUploadDraft[]>(()=>[adminArtworkDraft()]);
 const [rights,setRights]=useState(false),[busy,setBusy]=useState(false),[preparing,setPreparing]=useState(false),[error,setError]=useState(''),[dragging,setDragging]=useState(false);
 const formRef=useRef<HTMLFormElement>(null),inputRef=useRef<HTMLInputElement>(null);
 const mounted=useRef(true),locked=useRef(false),attempts=useRef(new Map<string,UploadAttempt>());
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const update=(id:string,change:Partial<AdminUploadDraft>)=>{if(mounted.current)setItems(previous=>previous.map(item=>item.id===id?{...item,...change}:item));};
 const close=()=>{if(locked.current)return;if(items.some(item=>item.status==='uploaded'))onUploaded();else onClose();};
 const choose=async(files:File[])=>{
  if(locked.current||!files.length)return;
  let next:AdminUploadDraft[];
  try{next=addAdminUploadFiles(items,files);}catch(error){setError(tr((error as Error).message));if(inputRef.current)inputRef.current.value='';return;}
  const added=next.filter(item=>!items.some(previous=>previous.id===item.id));
  locked.current=true;setPreparing(true);setRights(false);setError('');setItems(next);
  try{
   for(const item of added){
    if(!mounted.current)break;
    try{const file=await uploadImageFile(item.file!,MAX_UPLOAD_MB*1048576);if(!mounted.current)break;const prepared=await prepareImage(file);update(item.id,{file,prepared,status:'ready',error:''});}
    catch(error){update(item.id,{status:'error',error:error instanceof Error?error.message:'Không tạo được ảnh xem trước.'});}
   }
  }finally{locked.current=false;if(mounted.current){setPreparing(false);if(inputRef.current)inputRef.current.value='';}}
 };
 const save=async()=>{
  if(locked.current)return;
  const pending=items.filter(item=>item.status!=='uploaded');
  if(pending.some(item=>!item.file||!item.prepared)){setError(tr('Vui lòng chọn ảnh hợp lệ và chờ tạo ảnh xem trước cho tất cả ảnh.'));return;}
  if(!formRef.current?.reportValidity()||!rights)return;
  if(pending.some(item=>!parseArtworkPriceDraft(item.prices))){setError(tr('Giá USD phải từ 0,01 đến 10.000, tối đa 2 chữ số thập phân.'));return;}
  locked.current=true;setBusy(true);setError('');
  try{
   const result=await runAdminUploadQueue(items,async item=>{
    const pricesCents=parseArtworkPriceDraft(item.prices)!;
    const signature=JSON.stringify({...item.fields,publish:item.publish,rights,pricesCents});
    const attempt=adminUploadAttempt(attempts.current.get(item.id),signature);attempts.current.set(item.id,attempt);
    await uploadAdminArtwork(item,pricesCents,attempt.key);
   },(id,status,message,uncertain)=>update(id,{status,error:message||'',uncertain:status!=='uploaded'&&(Boolean(uncertain)||Boolean(items.find(item=>item.id===id)?.uncertain))}));
   if(mounted.current){if(result.complete)onUploaded();else setError(tr('Đã lưu {0}/{1} ảnh. Ảnh đã lưu sẽ không gửi lại; kiểm tra ảnh báo lỗi rồi bấm lưu lại.',result.saved,items.length));}
  }finally{locked.current=false;if(mounted.current)setBusy(false);}
 };
 const disabled=busy||preparing,count=items.filter(item=>item.file).length;
 return <Modal title={tr('Thêm ảnh vào thư viện')} wide onClose={close}><form className="shop-checkout submission-form admin-upload-batch" ref={formRef} aria-busy={disabled} onSubmit={event=>{event.preventDefault();void save();}}>
  <p>{tr('Ảnh do admin thêm được lưu trực tiếp vào thư viện. Chọn hiển thị để khách xem và mua ngay, hoặc lưu ẩn để chỉnh sửa sau.')}</p>
  <label className={`submission-upload ${dragging?'is-dragging':''}`} onDragOver={event=>{event.preventDefault();if(!disabled)setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={event=>{event.preventDefault();setDragging(false);void choose(Array.from(event.dataTransfer.files));}}>
   <Upload size={25}/><strong>{tr('Chọn tối đa 5 ảnh hoặc kéo thả vào đây')}</strong><span>{tr('JPG, PNG, WebP · Tối đa {0} MB mỗi ảnh',MAX_UPLOAD_MB)}</span>
   <input ref={inputRef} aria-label={tr('Chọn ảnh tác phẩm')} type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={disabled||count>=MAX_ADMIN_UPLOAD_FILES} onChange={event=>void choose(Array.from(event.target.files||[]))}/>
  </label>
  <small>{tr('Ảnh tối đa 40 megapixel và 20.000 pixel mỗi chiều.')}</small>
  <p className="admin-upload-count" role="status">{tr('Đã chọn {0}/5 ảnh. Mỗi ảnh có tên, thông tin và giá riêng.',count)}</p>
  {preparing&&<p role="status">{tr('Đang tạo ảnh xem trước…')}</p>}
  {items.map((item,index)=>{const saved=item.status==='uploaded',readOnly=disabled||saved||item.uncertain;return <section className="admin-upload-item" key={item.id} aria-label={tr('Ảnh {0}',index+1)}>
   <header><strong>{tr('Ảnh {0}',index+1)}{item.file&&<span> · {item.file.name}</span>}</strong>{saved?<span className="admin-upload-saved"><CheckCircle size={16}/>{tr('Đã lưu')}</span>:item.file&&<button type="button" className="shop-secondary" disabled={disabled||item.uncertain} aria-label={tr('Bỏ ảnh {0} khỏi danh sách',index+1)} onClick={()=>{attempts.current.delete(item.id);setItems(previous=>previous.length===1?[adminArtworkDraft()]:previous.filter(entry=>entry.id!==item.id));}}><X size={16}/>{tr('Bỏ ảnh')}</button>}</header>
   {item.prepared&&<div className="admin-upload-preview"><ProtectedImage src={item.prepared.display} alt={item.fields.title||tr('Ảnh tác phẩm')} view="detail" loading="eager"/></div>}
   <fieldset disabled={readOnly}>
    <div className="submission-fields"><label>{tr('Tên tác phẩm (Tiếng Việt) *')}<input required minLength={2} maxLength={160} value={item.fields.title} onChange={event=>update(item.id,{fields:{...item.fields,title:event.target.value}})}/></label><label>{tr('Tên tiếng Anh (không bắt buộc)')}<input maxLength={160} value={item.fields.titleEn} onChange={event=>update(item.id,{fields:{...item.fields,titleEn:event.target.value}})}/></label><label>{tr('Tên tiếng Pháp (không bắt buộc)')}<input maxLength={160} value={item.fields.titleFr} onChange={event=>update(item.id,{fields:{...item.fields,titleFr:event.target.value}})}/></label><label>{tr('Tác giả')}<input required minLength={2} maxLength={100} value={item.fields.authorName} onChange={event=>update(item.id,{fields:{...item.fields,authorName:event.target.value}})}/></label><label>{tr('Bộ sưu tập')}<select aria-label={tr('Bộ sưu tập')} value={item.fields.collection} onChange={event=>update(item.id,{fields:{...item.fields,collection:event.target.value}})}>{[['imperial-echoes','Di sản Huế'],['perfume-river','Sông nước'],['living-traditions','Đời sống'],['poetic-monochrome','Ảnh đen trắng']].map(([value,label])=><option value={value} key={value}>{tr(label)}</option>)}</select></label><label>{tr('Địa điểm chụp')}<input maxLength={200} value={item.fields.location} onChange={event=>update(item.id,{fields:{...item.fields,location:event.target.value}})}/></label></div>
    <label>{tr('Câu chuyện về tác phẩm')}<textarea rows={2} maxLength={2000} value={item.fields.story} onChange={event=>update(item.id,{fields:{...item.fields,story:event.target.value}})}/></label>
    <section className="submission-price"><h3>{tr('Giá bán tác phẩm')}</h3><div className="submission-price-grid">{SALE_OPTIONS.map(option=><div key={option.id}><label>{tr('Giá {0} (USD) *',tr(option.title))}<input type="number" inputMode="decimal" required min="0.01" max="10000" step="0.01" value={item.prices[option.id]} onChange={event=>update(item.id,{prices:{...item.prices,[option.id]:event.target.value}})}/></label></div>)}</div></section>
    <label className="shop-consent"><input type="checkbox" checked={item.publish} onChange={event=>update(item.id,{publish:event.target.checked})}/><span>{tr('Hiển thị trên cửa hàng sau khi lưu')}</span></label>
   </fieldset>
   {item.error&&<p className="shop-order-error" role="alert">{tr(item.error)}</p>}{item.status==='uploading'&&<p role="status">{tr('Đang tải ảnh lên…')}</p>}
  </section>;})}
  <label className="shop-consent"><input type="checkbox" required checked={rights} disabled={disabled} onChange={event=>setRights(event.target.checked)}/><span>{tr('Tôi là tác giả hoặc được phép đăng bán tất cả ảnh đã chọn.')}</span></label>
  {error&&<p className="shop-order-error" role="alert">{error}</p>}
  <button className="shop-primary" type="submit" disabled={disabled||!count}><ImagePlus size={18}/>{tr(busy?'Đang lưu…':'Lưu ảnh vào thư viện')}</button>
 </form></Modal>;
}
