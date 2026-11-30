import {useEffect,useRef,useState} from 'react';
import type {Artwork} from '../types';
import {SALE_OPTIONS} from './catalog';
import {parseArtworkPriceDraft,type ArtworkPriceDraft} from './artworkPriceDraft';
import {useShopLanguage} from './language';
import {requestApi} from './ordersApi';
import type {PaymentSettings} from './paymentTypes';
import Modal from './Modal';
import Price from './Price';

type PricingRecord={id:string;status?:string;adminNote?:string;version:number;pricesCents?:Artwork['pricesCents'];canSave?:boolean;error?:string;repairReceipt?:string;repairPending?:boolean};
type RepairCopy={receipt:string;key:string;version:number};

export default function CataloguePricesModal({artwork,source='submission',onClose,onSaved}:{artwork:Artwork;source?:string;onClose:()=>void;onSaved:()=>void}){
 const {language,tr}=useShopLanguage();
 const [record,setRecord]=useState<PricingRecord|null>(null);
 const [draft,setDraft]=useState<ArtworkPriceDraft>({'copyright':'','high-resolution':'','framed-print':''});
 const [rate,setRate]=useState<number|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const savingRef=useRef(false);
 const attemptRef=useRef<{signature:string;operationId:string}|null>(null);
 const unpersistedReceipt=useRef<RepairCopy|null>(null);
 const adminUpload=source==='admin';
 const endpoint='/api/admin/library-prices/'+artwork.id;
 const receiptKey='hueart_pricing_receipt:'+artwork.id;
 const receiptPrefix=receiptKey+':';
 function clearReceipt(copy:RepairCopy){
  if(unpersistedReceipt.current?.key===copy.key)unpersistedReceipt.current=null;
  try{
   const stored=localStorage.getItem(copy.key);
   const receipt=copy.key===receiptKey?stored:stored?JSON.parse(stored).receipt:null;
   if(receipt===copy.receipt)localStorage.removeItem(copy.key);
  }catch{}
 }
 function readReceipts(){
  const copies:RepairCopy[]=unpersistedReceipt.current?[unpersistedReceipt.current]:[];
  try{
   const keys=Array.from({length:localStorage.length},(_,index)=>localStorage.key(index)).filter((key):key is string=>typeof key==='string'&&(key===receiptKey||key.startsWith(receiptPrefix)));
   for(const key of keys){
    if(copies.some(copy=>copy.key===key))continue;
    const stored=localStorage.getItem(key);if(!stored)continue;
    if(key===receiptKey){copies.push({key,receipt:stored,version:0});continue;}
    try{
     const value=JSON.parse(stored);
     if(typeof value.receipt==='string'&&value.receipt.length<=8192&&Number.isSafeInteger(value.version)&&value.version>=2)copies.push({key,receipt:value.receipt,version:value.version});
    }catch{}
   }
  }catch{}
  return copies.sort((a,b)=>b.version-a.version);
 }
 async function repair(copy:RepairCopy){
  await requestApi(endpoint,{method:'POST',body:JSON.stringify({receipt:copy.receipt})});
  clearReceipt(copy);
 }
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');setRecord(null);
  const pricing=async()=>{
   if(adminUpload){
    for(const copy of readReceipts()){
     try{await repair(copy);}catch{
      // An expired local receipt is no longer needed once the server has a
      // durable confirmed revision. Pending/unknown writes still stay blocked.
      const current=await requestApi<PricingRecord>(endpoint);
      if(current.canSave!==false&&current.version>1&&current.version>=copy.version){
       clearReceipt(copy);
       continue;
      }
      throw new Error(tr('Giá đã được lưu, nhưng chưa đồng bộ xong. Bấm “Tải lại giá” để hoàn tất; không cần gửi giá lần nữa.'));
     }
    }
    return requestApi<PricingRecord>(endpoint);
   }
   const data=await requestApi<{submissions:PricingRecord[]}>('/api/admin/submissions');
   const latest=data.submissions.find(item=>'submission-'+item.id===artwork.id);
   if(!latest||latest.status!=='accepted')throw new Error(tr('Không tìm thấy tác phẩm đã duyệt trong hồ sơ gửi đến. Vui lòng làm mới thư viện.'));
   return latest;
  };
  void Promise.allSettled([
   pricing(),
   requestApi<PaymentSettings>('/api/payment-settings'),
  ]).then(([submissions,payment])=>{
   if(!active)return;
   if(submissions.status==='rejected'){setError(submissions.reason instanceof Error?submissions.reason.message:tr('Không tải được hồ sơ.'));return;}
   const latest=submissions.value;
   setRecord(latest);
   if(latest.canSave===false)setError(tr(latest.error||'Chưa xác nhận được lần lưu giá trước. Vui lòng tải lại giá trước khi chỉnh tiếp.'));
   setDraft(Object.fromEntries(SALE_OPTIONS.map(option=>[option.id,String((latest.pricesCents?.[option.id]??option.priceUSD*100)/100)])) as ArtworkPriceDraft);
   setRate(payment.status==='fulfilled'?payment.value.exchangeRate:null);
  }).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[artwork.id,adminUpload,reload]);
 async function save(){
  if(!record||record.canSave===false||loading||savingRef.current)return;
  const pricesCents=parseArtworkPriceDraft(draft);
  if(!pricesCents){setError(tr('Giá USD phải từ 0,01 đến 10.000, tối đa 2 chữ số thập phân.'));return;}
  savingRef.current=true;setSaving(true);setError('');
  try{
   const signature=JSON.stringify({version:record.version,pricesCents});
   if(attemptRef.current?.signature!==signature)attemptRef.current={signature,operationId:crypto.randomUUID()};
   const saved=await requestApi<PricingRecord>(adminUpload?endpoint:`/api/admin/submissions/${record.id}`,{method:'PATCH',body:JSON.stringify(adminUpload?{version:record.version,pricesCents,operationId:attemptRef.current.operationId}:{version:record.version,status:record.status,adminNote:record.adminNote,pricesCents})});
   if(SALE_OPTIONS.some(({id})=>saved.pricesCents?.[id]!==pricesCents[id]))throw new Error(tr('Không lưu được giá bán. Vui lòng tải lại giá rồi thử lại.'));
   if(adminUpload){
    if(!saved.repairReceipt)throw new Error(tr('Chưa nhận được xác nhận lưu giá. Vui lòng tải lại giá trước khi chỉnh tiếp.'));
    const copy={receipt:saved.repairReceipt,version:saved.version,key:receiptPrefix+saved.version+':'+attemptRef.current.operationId};
    try{localStorage.setItem(copy.key,JSON.stringify({version:copy.version,receipt:copy.receipt}));}catch{
     if(saved.repairPending){
      unpersistedReceipt.current=copy;
      setRecord({...saved,canSave:false});
      try{await repair(copy);}catch{throw new Error(tr('Giá đã được lưu, nhưng chưa đồng bộ xong. Giữ cửa sổ này mở và bấm “Tải lại giá” để hoàn tất.'));}
     }
    }
   }
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:tr('Không lưu được tác phẩm.'));}
  finally{savingRef.current=false;setSaving(false);}
 }
 return <Modal title={tr('Chỉnh giá bán')} onClose={()=>{if(savingRef.current)return;if(unpersistedReceipt.current){setError(tr('Giá đã được lưu, nhưng chưa đồng bộ xong. Giữ cửa sổ này mở và bấm “Tải lại giá” để hoàn tất.'));return;}onClose();}}>
  <form className="shop-checkout" onSubmit={event=>{event.preventDefault();void save();}} aria-busy={loading||saving}>
   <h3>{artwork.titles[language]}</h3>
   <p className="admin-note">{tr('Giá mới áp dụng trên cửa hàng và đơn đặt mới. Đơn đã đặt giữ nguyên giá cũ.')}</p>
   {loading?<p role="status">{tr('Đang tải…')}</p>:record&&<div className="submission-price-grid">{SALE_OPTIONS.map(option=><div key={option.id}>
    <label>{tr('Giá {0} (USD) *',tr(option.title))}<input type="number" inputMode="decimal" required min="0.01" max="10000" step="0.01" disabled={saving||record.canSave===false} value={draft[option.id]} onChange={event=>setDraft(previous=>({...previous,[option.id]:event.target.value}))}/></label>
    {rate!==null&&Number(draft[option.id])>0&&Number.isFinite(Number(draft[option.id]))&&<Price cents={Math.round(Number(draft[option.id])*100)} rate={rate}/>}
   </div>)}</div>}
   {error&&<p className="shop-order-error" role="alert">{tr(error)}</p>}
   <div className="admin-heading-actions"><button className="shop-primary" type="submit" disabled={!record||record.canSave===false||loading||saving}>{saving?tr('Đang lưu…'):tr('Lưu giá bán')}</button>{error&&<button className="shop-secondary" type="button" disabled={loading||saving} onClick={()=>setReload(value=>value+1)}>{tr('Tải lại giá')}</button>}</div>
  </form>
 </Modal>;
}
