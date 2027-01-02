import {useEffect,useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {requestApi} from './ordersApi';
import {useShopLanguage} from './language';
type Page={items:{artwork:{id:string};source:string;deleted:boolean}[];total:number;pageSize:number};
export default function PhotoPreviewTools({onDone}:{onDone:()=>void}){
 const {tr}=useShopLanguage(),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[progress,setProgress]=useState({done:0,total:0,failed:0});
 const cancel=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;cancel.current=true;};},[]);
 async function run(){
  if(busy)return;setBusy(true);setMessage('');setProgress({done:0,total:0,failed:0});cancel.current=false;
  try{
   const first=await requestApi<Page>('/api/admin/catalog?state=visible&page=1');
   if(!Number.isSafeInteger(first.total)||first.total>2400||first.pageSize!==12)throw new Error(tr('Thư viện quá lớn cho một lượt. Vui lòng liên hệ người quản lý.'));
   const rows=[...first.items];
   for(let page=2;page<=Math.ceil(first.total/first.pageSize)&&!cancel.current;page++)rows.push(...(await requestApi<Page>('/api/admin/catalog?state=visible&page='+page)).items);
   const ids=[...new Set(rows.filter(row=>!row.deleted&&['admin','submission'].includes(row.source)).map(row=>row.artwork.id))];
   let done=0,failed=0,consecutiveFailures=0;
   if(active.current)setProgress({done,total:ids.length,failed});
   for(const id of ids){
    if(cancel.current)break;
    try{await requestApi('/api/admin/photo-previews/'+id,{method:'POST',body:'{}'});consecutiveFailures=0;}catch{failed++;consecutiveFailures++;}
    done++;if(active.current)setProgress({done,total:ids.length,failed});
    if(consecutiveFailures>=3)break;
   }
   if(active.current){setMessage(cancel.current?tr('Đã dừng. Những ảnh đã xử lý được giữ lại.'):tr('Đã xử lý {0}/{1} ảnh · {2} ảnh cần thử lại.',done,ids.length,failed));onDone();}
  }catch(error){if(active.current)setMessage(error instanceof Error?error.message:tr('Chưa tạo lại được ảnh xem trước. Vui lòng thử lại.'));}
  finally{if(active.current)setBusy(false);}
 }
 return <section className="admin-preview-tools" aria-label={tr('Chất lượng ảnh xem trước')}><div><strong>{tr('Ảnh xem trước nét hơn')}</strong><p>{tr('Tạo lại từ ảnh gốc cho các tác phẩm đang bán. Ảnh gốc và giá bán được giữ nguyên. Giữ trang này mở trong khi xử lý.')}</p></div><div className="admin-preview-tool-actions"><button className="shop-secondary" type="button" disabled={busy} onClick={()=>void run()}><RefreshCw size={14}/>{tr('Tạo lại ảnh xem trước')}</button>{busy&&<button className="shop-secondary" type="button" onClick={()=>{cancel.current=true;}}>{tr('Dừng sau ảnh hiện tại')}</button>}</div>{busy&&<p role="status">{tr('Đang xử lý {0}/{1} ảnh…',progress.done,progress.total)}</p>}{message&&<p role="status">{message}</p>}</section>;
}
