import ImageUploadField from './ImageUploadField';
import {useUploadImage} from './useUploadImage';
import {useRef,useState} from 'react';
import {ImagePlus,Upload} from 'lucide-react';
import {useShopLanguage} from './language';
import {MAX_UPLOAD_MB} from './platform';
import {ProtectedImage} from './ProtectedImage';
import Modal from './Modal';
import {SALE_OPTIONS} from './catalog';
import {newArtworkPriceDraft} from './newArtworkPrices';
import {parseArtworkPriceDraft} from './artworkPriceDraft';
export default function AdminUploadModal({onClose,onUploaded}:{onClose:()=>void;onUploaded:()=>void}){
 const {tr}=useShopLanguage();
 const image=useUploadImage(),{file}=image;
 const [publish,setPublish]=useState(true),[rights,setRights]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [fields,setFields]=useState({title:'',titleEn:'',titleFr:'',authorName:'NHIẾP ẢNH NGHỆ THUẬT HUẾ',location:'',story:'',collection:'imperial-echoes'});
 const [prices,setPrices]=useState(newArtworkPriceDraft);
 const formRef=useRef<HTMLFormElement>(null);
 const attempt=useRef<{file:File|null;signature:string;key:string}>({file:null,signature:'',key:''});
 const change=(name:keyof typeof fields,value:string)=>setFields(previous=>({...previous,[name]:value}));
 const save=async()=>{
  if(busy||image.preparing||!formRef.current?.reportValidity())return;
  if(!file){setError(tr('Vui lòng chọn ảnh tác phẩm.'));return;}
  if(!rights)return;
  const pricesCents=parseArtworkPriceDraft(prices);
  if(!pricesCents){setError(tr('Giá USD phải từ 0,01 đến 10.000, tối đa 2 chữ số thập phân.'));return;}
  const signature=JSON.stringify({...fields,publish,rights,pricesCents});
  if(attempt.current.file!==file||attempt.current.signature!==signature)attempt.current={file,signature,key:crypto.randomUUID()};
  setBusy(true);setError('');
  try{
   const data=new FormData();image.append(data);data.append('metadata',JSON.stringify({...fields,publish,pricesCents,rightsConfirmed:rights,submissionKey:attempt.current.key}));
   const response=await fetch('/api/admin/artworks',{method:'POST',credentials:'same-origin',body:data});
   if(!response.headers.get('Content-Type')?.includes('application/json'))throw new Error(tr('Không tải được ảnh lên. Vui lòng thử lại.'));
   const result=await response.json();if(!response.ok)throw new Error(tr(result.error||'Không tải được ảnh lên. Vui lòng thử lại.'));
   onUploaded();
  }catch(e){setError(e instanceof Error?e.message:tr('Không tải được ảnh lên. Vui lòng thử lại.'));}finally{setBusy(false);}
 };
 return <Modal title={tr('Thêm ảnh vào thư viện')} wide onClose={()=>{if(!busy)onClose();}}><form className="shop-checkout submission-form" {...image.dragProps} onDrop={event=>{event.preventDefault();if(!busy)image.dragProps.onDrop(event);}} ref={formRef} aria-busy={busy} onSubmit={e=>{e.preventDefault();void save();}}>
  <p>{tr('Ảnh do admin thêm được lưu trực tiếp vào thư viện. Chọn hiển thị để khách xem và mua ngay, hoặc lưu ẩn để chỉnh sửa sau.')}</p>
  <ImageUploadField image={image} busy={busy} title={fields.title}/>
  <section className="submission-price"><h3>{tr('Giá bán tác phẩm')}</h3><div className="submission-price-grid">{SALE_OPTIONS.map(option=><div key={option.id}><label>{tr('Giá {0} (USD) *',tr(option.title))}<input type="number" inputMode="decimal" required min="0.01" max="10000" step="0.01" disabled={busy} value={prices[option.id]} onChange={event=>setPrices(previous=>({...previous,[option.id]:event.target.value}))}/></label></div>)}</div></section>
  <div className="submission-fields"><label>{tr('Tên tác phẩm (Tiếng Việt) *')}<input required minLength={2} maxLength={160} value={fields.title} disabled={busy} onChange={e=>change('title',e.target.value)}/></label><label>{tr('Tên tiếng Anh (không bắt buộc)')}<input maxLength={160} value={fields.titleEn} disabled={busy} onChange={e=>change('titleEn',e.target.value)}/></label><label>{tr('Tên tiếng Pháp (không bắt buộc)')}<input maxLength={160} value={fields.titleFr} disabled={busy} onChange={e=>change('titleFr',e.target.value)}/></label><label>{tr('Tác giả')}<input required minLength={2} maxLength={100} value={fields.authorName} disabled={busy} onChange={e=>change('authorName',e.target.value)}/></label><label>{tr('Bộ sưu tập')}<select aria-label={tr('Bộ sưu tập')} value={fields.collection} disabled={busy} onChange={e=>change('collection',e.target.value)}>{[['imperial-echoes','Di sản Huế'],['perfume-river','Sông nước'],['living-traditions','Đời sống'],['poetic-monochrome','Ảnh đen trắng']].map(([value,label])=><option value={value} key={value}>{tr(label)}</option>)}</select></label><label>{tr('Địa điểm chụp')}<input maxLength={200} value={fields.location} disabled={busy} onChange={e=>change('location',e.target.value)}/></label></div>
  <label>{tr('Câu chuyện về tác phẩm')}<textarea rows={3} maxLength={2000} value={fields.story} disabled={busy} onChange={e=>change('story',e.target.value)}/></label>
  <label className="shop-consent"><input type="checkbox" checked={publish} disabled={busy} onChange={e=>setPublish(e.target.checked)}/><span>{tr('Hiển thị trên cửa hàng sau khi lưu')}</span></label>
  <label className="shop-consent"><input type="checkbox" required checked={rights} disabled={busy} onChange={e=>setRights(e.target.checked)}/><span>{tr('Tôi là tác giả hoặc được phép đăng bán ảnh này.')}</span></label>
  {error&&<p className="shop-order-error" role="alert">{tr(error)}</p>}{busy&&<p role="status">{tr('Đang tải ảnh lên…')}</p>}<button className="shop-primary" type="submit" disabled={busy||image.preparing}><ImagePlus size={18}/>{tr(busy?'Đang lưu…':'Lưu ảnh vào thư viện')}</button>
 </form></Modal>;
}
