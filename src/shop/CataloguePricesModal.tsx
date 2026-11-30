import {useEffect,useRef,useState} from 'react';
import type {Artwork} from '../types';
import {SALE_OPTIONS} from './catalog';
import {parseArtworkPriceDraft,type ArtworkPriceDraft} from './artworkPriceDraft';
import {useShopLanguage} from './language';
import {requestApi} from './ordersApi';
import type {PaymentSettings} from './paymentTypes';
import Modal from './Modal';
import Price from './Price';

type PricingRecord={id:string;status?:string;adminNote?:string;version:number;pricesCents?:Artwork['pricesCents']};

export default function CataloguePricesModal({artwork,onClose,onSaved,cataloguePricing=false}:{artwork:Artwork;onClose:()=>void;onSaved:()=>void;cataloguePricing?:boolean}){
 const {language,tr}=useShopLanguage();
 const [record,setRecord]=useState<PricingRecord|null>(null);
 const [draft,setDraft]=useState<ArtworkPriceDraft>({'copyright':'','high-resolution':'','framed-print':''});
 const [rate,setRate]=useState<number|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const savingRef=useRef(false);
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');setRecord(null);
  void Promise.allSettled([
   cataloguePricing?requestApi<PricingRecord>('/api/admin/catalog/'+artwork.id).then(record=>({submissions:[record]})):requestApi<{submissions:PricingRecord[]}>('/api/admin/submissions'),
   requestApi<PaymentSettings>('/api/payment-settings'),
  ]).then(([submissions,payment])=>{
   if(!active)return;
   if(submissions.status==='rejected'){setError(submissions.reason instanceof Error?submissions.reason.message:tr('Không tải được hồ sơ.'));return;}
   const latest=submissions.value.submissions.find(item=>(cataloguePricing?item.id:'submission-'+item.id)===artwork.id);
   if(!latest||!cataloguePricing&&latest.status!=='accepted'){setError(tr('Không tìm thấy tác phẩm đã duyệt trong hồ sơ gửi đến. Vui lòng làm mới thư viện.'));return;}
   setRecord(latest);
   setDraft(Object.fromEntries(SALE_OPTIONS.map(option=>[option.id,String((latest.pricesCents?.[option.id]??option.priceUSD*100)/100)])) as ArtworkPriceDraft);
   setRate(payment.status==='fulfilled'?payment.value.exchangeRate:null);
  }).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[artwork.id,cataloguePricing,reload]);
 async function save(){
  if(!record||loading||savingRef.current)return;
  const pricesCents=parseArtworkPriceDraft(draft);
  if(!pricesCents){setError(tr('Giá USD phải từ 0,01 đến 10.000, tối đa 2 chữ số thập phân.'));return;}
  savingRef.current=true;setSaving(true);setError('');
  try{
   const saved=await requestApi<PricingRecord>(`/api/admin/${cataloguePricing?'catalog':'submissions'}/${record.id}`,{method:'PATCH',body:JSON.stringify(cataloguePricing?{version:record.version,action:'prices',pricesCents}:{version:record.version,status:record.status,adminNote:record.adminNote,pricesCents})});
   if(SALE_OPTIONS.some(({id})=>saved.pricesCents?.[id]!==pricesCents[id]))throw new Error(tr('Không lưu được giá bán. Vui lòng tải lại giá rồi thử lại.'));
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:tr('Không lưu được tác phẩm.'));}
  finally{savingRef.current=false;setSaving(false);}
 }
 return <Modal title={tr('Chỉnh giá bán')} onClose={()=>{if(!savingRef.current)onClose();}}>
  <form className="shop-checkout" onSubmit={event=>{event.preventDefault();void save();}} aria-busy={loading||saving}>
   <h3>{artwork.titles[language]}</h3>
   <p className="admin-note">{tr('Giá mới áp dụng trên cửa hàng và đơn đặt mới. Đơn đã đặt giữ nguyên giá cũ.')}</p>
   {loading?<p role="status">{tr('Đang tải…')}</p>:record&&<div className="submission-price-grid">{SALE_OPTIONS.map(option=><div key={option.id}>
    <label>{tr('Giá {0} (USD) *',tr(option.title))}<input type="number" inputMode="decimal" required min="0.01" max="10000" step="0.01" disabled={saving} value={draft[option.id]} onChange={event=>setDraft(previous=>({...previous,[option.id]:event.target.value}))}/></label>
    {rate!==null&&Number(draft[option.id])>0&&Number.isFinite(Number(draft[option.id]))&&<Price cents={Math.round(Number(draft[option.id])*100)} rate={rate}/>}
   </div>)}</div>}
   {error&&<p className="shop-order-error" role="alert">{tr(error)}</p>}
   <div className="admin-heading-actions"><button className="shop-primary" type="submit" disabled={!record||loading||saving}>{saving?tr('Đang lưu…'):tr('Lưu giá bán')}</button>{error&&<button className="shop-secondary" type="button" disabled={loading||saving} onClick={()=>setReload(value=>value+1)}>{tr('Tải lại giá')}</button>}</div>
  </form>
 </Modal>;
}
