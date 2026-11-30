import {useEffect,useRef,useState} from 'react';
import {requestApi} from './ordersApi';
import type {HomepageBanner} from './homepageTypes';
import {bannerCrop} from './bannerCrop';
import './bannerLibrary.css';

export default function BannerLibrary({selected,onSelect,disabled,onBusyChange}:{selected:string;onSelect:(banner:HomepageBanner)=>void;disabled:boolean;onBusyChange:(busy:boolean)=>void}){
 const [banners,setBanners]=useState<HomepageBanner[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[decoding,setDecoding]=useState(false);
 const [bitmap,setBitmap]=useState<ImageBitmap|null>(null),[name,setName]=useState(''),[zoom,setZoom]=useState(1),[x,setX]=useState(.5),[y,setY]=useState(.5),[preview,setPreview]=useState(''),[mobile,setMobile]=useState(false);
 const canvas=useRef<HTMLCanvasElement>(null),sequence=useRef(0),bitmapRef=useRef<ImageBitmap|null>(null);
 const locked=disabled||busy||decoding;
 useEffect(()=>{onBusyChange(busy||decoding);},[busy,decoding,onBusyChange]);
 async function load(){setLoading(true);setError('');try{setBanners((await requestApi<{banners:HomepageBanner[]}>('/api/admin/homepage-banners')).banners);}catch(e){setError(e instanceof Error?e.message:'Không tải được thư viện ảnh nền.');}finally{setLoading(false);}}
 useEffect(()=>{void load();return()=>{sequence.current++;bitmapRef.current?.close();};},[]);
 useEffect(()=>{
  if(!bitmap||!canvas.current)return;
  const ctx=canvas.current.getContext('2d');if(!ctx)return;
  const crop=bannerCrop(bitmap.width,bitmap.height,zoom,x,y);
  ctx.drawImage(bitmap,crop.x,crop.y,crop.width,crop.height,0,0,1600,900);
  setPreview(canvas.current.toDataURL('image/jpeg',.8));
 },[bitmap,zoom,x,y]);
 async function choose(file?:File){
  if(!file)return;const current=++sequence.current;setError('');setDecoding(true);setPreview('');setBitmap(null);bitmapRef.current?.close();bitmapRef.current=null;
  try{
   if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1048576||!file.size)throw new Error('Chọn JPG, PNG hoặc WebP, tối đa 10 MB.');
   const image=await createImageBitmap(file);
   if(current!==sequence.current){image.close();return;}
   if(image.width<1600||image.height<900||image.width*image.height>40000000){image.close();throw new Error('Ảnh cần rộng ít nhất 1600 px, cao ít nhất 900 px và không quá 40 megapixel.');}
   bitmapRef.current=image;setBitmap(image);setZoom(1);setX(.5);setY(.5);setName(file.name.replace(/\.[^.]+$/,'').slice(0,100));
  }catch(e){if(current===sequence.current)setError(e instanceof Error?e.message:'Không đọc được ảnh.');}
  finally{if(current===sequence.current)setDecoding(false);}
 }
 async function upload(){
  if(!canvas.current||!bitmap||!name.trim())return;setBusy(true);setError('');
  try{
   const blob=await new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(value=>value?resolve(value):reject(new Error('Không xuất được ảnh.')),'image/jpeg',.86));
   if(blob.size>2*1048576)throw new Error('Ảnh sau khi cắt vượt quá 2 MB. Vui lòng chọn ảnh ít chi tiết hơn.');
   const form=new FormData();form.append('image',blob,'banner.jpg');form.append('name',name.trim());
   const response=await fetch('/api/admin/homepage-banners',{method:'POST',credentials:'same-origin',body:form});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Không tải được ảnh nền.');
   await load();setBitmap(null);bitmapRef.current?.close();bitmapRef.current=null;setPreview('');
  }catch(e){setError(e instanceof Error?e.message:'Không lưu được ảnh nền.');}finally{setBusy(false);}
 }
 return <div className="banner-library"><h2>Thư viện ảnh nền cửa hàng</h2>
  <p className="admin-note">Ảnh nền riêng, không đưa vào danh mục tác phẩm bán. Kích thước banner chuẩn: 1600 × 900 px (16:9). Chọn JPG / PNG / WebP tối đa 10 MB. Ảnh lớn hơn có thể căn chỉnh và cắt về đúng 1600 × 900 px; ảnh sau khi cắt tối đa 2 MB. Giữ tối đa 5 banner, ưu tiên ảnh mới nhất và giữ ảnh đang dùng. Ảnh cũ hơn tự xóa khi tải ảnh mới. Máy chủ nén ảnh còn tối đa 500 KB.</p>
  <p className="admin-note">Banner đã lưu là ảnh công khai, kể cả khi chưa chọn làm ảnh nền. Chỉ tải ảnh bạn muốn công bố.</p>
  {error&&<p role="alert" className="shop-order-error">{error}</p>}
  <label>Upload ảnh nền mới<input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked} onChange={e=>{void choose(e.target.files?.[0]);e.target.value='';}}/></label>
  {decoding&&<p role="status">Đang đọc ảnh…</p>}
  {bitmap&&<div className="banner-crop"><h3>Cắt và căn chỉnh ảnh</h3>
   <label>Tên banner<input maxLength={100} value={name} disabled={locked} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/></label>
   <canvas ref={canvas} width={1600} height={900} hidden/>
   <div className="banner-view-options"><button type="button" aria-pressed={!mobile} onClick={()=>setMobile(false)}>Máy tính · 1600 × 900 px</button><button type="button" aria-pressed={mobile} onClick={()=>setMobile(true)}>Điện thoại · vùng giữa ảnh</button></div>
   <div className={'banner-live-preview'+(mobile?' is-mobile':'')} style={{backgroundImage:preview?`url(${preview})`:undefined}}><div><small>Góc nhìn từ xứ Huế</small><strong>NHIẾP ẢNH NGHỆ THUẬT HUẾ</strong><span>Mang một tác phẩm nghệ thuật về với bạn</span></div></div>
   <p className="admin-note">Giữ chủ thể quan trọng ở giữa để hiển thị tốt trên điện thoại. Chữ trong khung chỉ dùng minh họa.</p>
   <label>Phóng to · {zoom.toFixed(2)}×<input type="range" min="1" max="3" step=".01" value={zoom} disabled={locked} onChange={e=>setZoom(Number(e.target.value))}/></label>
   <label>Căn ngang · trái / phải<input type="range" min="0" max="1" step=".01" value={x} disabled={locked} onChange={e=>setX(Number(e.target.value))}/></label>
   <label>Căn dọc · trên / dưới<input type="range" min="0" max="1" step=".01" value={y} disabled={locked} onChange={e=>setY(Number(e.target.value))}/></label>
   <div className="banner-view-options"><button type="button" className="shop-primary" disabled={locked||!name.trim()} onClick={()=>void upload()}>{busy?'Đang lưu ảnh…':'Thêm vào thư viện banner'}</button><button type="button" className="shop-secondary" disabled={locked} onClick={()=>{setBitmap(null);bitmapRef.current?.close();bitmapRef.current=null;setPreview('');}}>Hủy cắt ảnh</button></div>
  </div>}
  <h3>Banner đã lưu ({banners.length}/5)</h3>
  {loading?<p>Đang tải thư viện…</p>:<><div className="banner-grid">{banners.map(banner=><button type="button" key={banner.id} className={'banner-choice'+(selected===banner.id?' is-selected':'')} aria-pressed={selected===banner.id} disabled={locked} onClick={()=>onSelect(banner)}><img src={banner.thumbnailUrl} alt={banner.name} loading="lazy"/><span>{banner.name}</span>{selected===banner.id&&<strong>Đang chọn</strong>}</button>)}</div>{!banners.length&&<p>Chưa có banner. Upload ảnh đầu tiên ở trên.</p>}</>}
  <p className="admin-note">Ảnh upload sẽ tự xuất hiện trong danh sách. Chọn một banner, rồi bấm “Lưu giao diện cửa hàng” ở cuối trang để áp dụng. Lần sau chọn banner khác và lưu để đổi ảnh nền.</p>
 </div>;
}
