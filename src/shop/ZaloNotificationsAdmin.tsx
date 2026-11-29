import {useEffect,useState} from 'react';
import {requestApi} from './ordersApi';
import {useShopLanguage} from './language';
interface Delivery {order_id:string;order_number:string;status:string;last_error:string;sent_at:string|null;last_attempt_at:string|null;attempts:number}
interface SavedRecipient {chatId:string;phone:string;name:string}
interface Settings {enabled:boolean;chatId:string;tokenConfigured:boolean;version:number;requiresToken?:boolean;recipients?:SavedRecipient[];suggestedPhones?:string[];deliveries?:Delivery[]}
interface Bot {name:string}
interface Recipient {chatId:string;name:string}
const statusLabels:Record<string,string>={pending:'Chờ gửi',sending:'Đang gửi',sent:'Đã gửi',failed:'Gửi lỗi',disabled:'Thông báo đang tắt'};
const newCode=()=>{const bytes=crypto.getRandomValues(new Uint8Array(6));return 'HUEART-'+Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('').toUpperCase();};
export default function ZaloNotificationsAdmin({zaloPhone=''}:{zaloPhone?:string}){
 const {tr}=useShopLanguage();
 const [settings,setSettings]=useState<Settings|null>(null),[token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [setupOpen,setSetupOpen]=useState(true),[bot,setBot]=useState<Bot|null>(null),[code,setCode]=useState(newCode);
 const [recipient,setRecipient]=useState<Recipient|null>(null),[waiting,setWaiting]=useState(false);
 const [adding,setAdding]=useState(false),[phone,setPhone]=useState('');
 const load=async()=>setSettings(await requestApi<Settings>('/api/admin/zalo-notifications'));
 useEffect(()=>{let active=true;requestApi<Settings>('/api/admin/zalo-notifications').then(data=>{if(active){setSettings(data);setPhone(data.suggestedPhones?.[0]||'');setSetupOpen(!data.chatId||!data.tokenConfigured&&!data.requiresToken);}}).catch(()=>{if(active)setError('Không tải được cài đặt thông báo.');});return ()=>{active=false;};},[]);
 useEffect(()=>{
  if(!bot||!setupOpen||recipient)return;
  let active=true,timer:ReturnType<typeof setTimeout>|undefined;
  const controller=new AbortController(),deadline=Date.now()+120000;
  async function listen(attempt=0){
   setWaiting(true);
   try{
    const result=await requestApi<Recipient|{pending:true}>(adding?'/api/admin/zalo-notifications/connect':'/api/admin/zalo-connect',{method:'POST',signal:controller.signal,body:JSON.stringify({action:'discover',...(!adding?{token:token.trim()}:{}),kind:'PRIVATE',code,listen:true})});
    if(!active)return;
    if('chatId' in result){setRecipient(result);setWaiting(false);return;}
    if(attempt<23&&Date.now()<deadline){timer=setTimeout(()=>void listen(attempt+1),1000);return;}
    setError('Chưa thấy mã trong thời gian chờ. Bấm “Nhận mã mới” rồi gửi mã mới cho bot.');
   }catch(e){if(!active)return;setError(e instanceof Error?e.message:'Không xử lý được yêu cầu.');}
   setWaiting(false);
  }
  void listen();
  return ()=>{active=false;controller.abort();clearTimeout(timer);};
 },[bot,setupOpen,recipient,token,code,adding]);
 const action=async(task:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setNotice('');try{await task();}catch(e){setError(e instanceof Error?e.message:'Không xử lý được yêu cầu.');}finally{setBusy(false);}};
 async function save(current:Settings,enabled:boolean,chatId=current.chatId,newToken?:string,details?:{phone:string;name?:string;recipientMode?:'add'}){
  const saved=await requestApi<Settings>('/api/admin/zalo-notifications',{method:'PATCH',body:JSON.stringify({version:current.version,enabled,chatId,...(newToken?{token:newToken}:{}),...details})});
  const next={...saved,deliveries:current.deliveries};setSettings(next);return next;
 }
 async function enable(current:Settings){
  // A failed test leaves the saved connection disabled and available for retry.
  await requestApi('/api/admin/zalo-notifications/test',{method:'POST'});
  await save(current,true);
  setNotice('Đã bật thông báo. Từ nay, mỗi đơn hàng mới sẽ tự gửi tới Zalo đã kết nối.');
 }
 async function connectAndEnable(){
  if(!settings||!bot||!recipient||!adding&&!token.trim())return;
  const saved=await save(settings,false,recipient.chatId,adding?undefined:token.trim(),{phone,name:recipient.name,...(adding?{recipientMode:'add' as const}:{})});
  setToken('');setBot(null);setSetupOpen(false);setAdding(false);
  if(saved.enabled)setNotice('Đã thêm tài khoản nhận đơn. Đơn mới sẽ gửi tới cả hai Zalo đã xác nhận.');else await enable(saved);
 }
 const configured=Boolean(settings?.tokenConfigured&&settings.chatId);
 return <section className="admin-editor admin-payment-settings admin-zalo-setup"><h2>{tr('Thông báo đơn hàng qua Zalo')}</h2>
  <p>{tr('Bot sẽ gửi đơn hàng mới vào cuộc trò chuyện với Zalo cá nhân của bạn.')}</p>
  <p className="admin-note">{tr('Tin nhắn gồm mã đơn, tên khách, số điện thoại, sản phẩm, số lượng, tổng tiền và thông tin giao hàng.')}</p>
  <p className="admin-note">{tr('Sau khi bật, website tự gửi đơn mà không cần giữ trang admin mở hoặc tài khoản Zalo đang online.')}</p>
  {error&&<p className="shop-order-error" role="alert">{tr(error)}</p>}{notice&&<p className="admin-success" role="status">{tr(notice)}</p>}
  {!settings?<button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(load)}>{tr('Tải lại')}</button>:<>
   <div className={'admin-zalo-state'+(settings.enabled?' is-active':'')} role="status"><strong>{tr(settings.enabled?'Đang tự gửi đơn hàng mới':settings.requiresToken?'Đã xác nhận nơi nhận · Cần cập nhật đường gửi':configured?'Đã lưu kết nối · Chưa bật tự gửi':'Chưa kết nối nơi nhận đơn')}</strong></div>
   {!!settings.recipients?.length&&<ul>{settings.recipients.map(item=><li key={item.chatId}>{item.phone||item.name||tr('Zalo đã xác nhận')} · {tr('Đã xác nhận')}</li>)}</ul>}
   {(setupOpen||settings.requiresToken)&&!!settings.suggestedPhones?.length&&<label>{tr('Tài khoản dùng để xác nhận')}<select disabled={busy||waiting||Boolean(bot)} value={phone} onChange={e=>setPhone(e.target.value)}>{settings.suggestedPhones.map(number=><option key={number} value={number}>{number}</option>)}</select></label>}
   {settings.requiresToken?<div className="admin-zalo-step">
    <p>{tr('Nơi nhận đã được giữ lại. Nhập lại Bot Token một lần để chuyển sang đường gửi mới; không cần gửi lại mã xác nhận.')}</p>
    <label>{tr('Mã kết nối do Zalo cấp')}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={300} value={token} disabled={busy} onChange={e=>setToken(e.target.value)}/></label>
    <button type="button" className="shop-primary" disabled={busy||!token.trim()} onClick={()=>void action(async()=>{const saved=await save(settings,false,settings.chatId,token.trim(),{phone});setToken('');setSetupOpen(false);await enable(saved);})}>{tr(busy?'Đang kết nối…':'Cập nhật kết nối và bật nhận đơn')}</button>
   </div>:setupOpen?<div className="admin-zalo-steps">
    {!bot?<section className="admin-zalo-step">
     <label>{tr('Mã kết nối do Zalo cấp')}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={300} value={token} disabled={busy} placeholder={tr('Dán Bot Token tại đây')} onChange={e=>setToken(e.target.value)}/></label>
     <button type="button" className="shop-primary" disabled={busy||!token.trim()} onClick={()=>void action(async()=>{setRecipient(null);setBot(await requestApi<Bot>('/api/admin/zalo-connect',{method:'POST',body:JSON.stringify({action:'verify',token:token.trim()})}));setCode(newCode());})}>{tr(busy?'Đang kiểm tra…':'Kết nối Zalo')}</button>
     <details><summary>{tr('Lấy Bot Token ở đâu?')}</summary><p>{tr('Trên điện thoại, mở Zalo → tìm Zalo Bot Manager → Tạo bot. Đặt tên “Bot HueArt”. Zalo sẽ gửi cho bạn một mã kết nối có tên Bot Token; sao chép mã đó vào ô bên dưới.')}</p><p className="admin-note">{tr('Chỉ nhập mã trên trang admin này. Mã được lưu bảo mật và không hiển thị cho khách.')}</p></details>
    </section>:<section className="admin-zalo-step">
     <p className="admin-success">{tr('Đã kết nối: {0}',bot.name)}</p>
     <p>{tr('Chỉ cần làm một lần: dùng Zalo nhận đơn, mở cuộc trò chuyện với bot và gửi mã dưới đây.')}</p>
     {(phone||zaloPhone)&&<p className="admin-note">{tr('Dùng Zalo số {0} nhắn mã riêng cho bot. Số điện thoại là nhãn bạn chọn; Zalo xác nhận bằng cuộc trò chuyện.',phone||zaloPhone)}</p>}
     <label>{tr('Mã xác nhận nơi nhận')}<input className="admin-zalo-code" readOnly value={code} onFocus={e=>e.currentTarget.select()}/></label>
     <p role="status" className={recipient?'admin-success':'admin-note'}>{tr(recipient?'Đã nhận mã từ {0}. Bấm bật để bắt đầu nhận đơn.':waiting?'Đang chờ tin nhắn của bạn. Giữ trang này mở và gửi mã mới hiển thị ở trên; không cần chờ bot trả lời.':'Đã dừng chờ tin nhắn.',recipient?.name||'')}</p>
     <p className="admin-note">{tr('Tài khoản gửi mã sẽ nhận thông tin khách hàng trong đơn mới. Sau khi bật, bạn không cần gửi mã lại cho mỗi đơn.')}</p>
     <button type="button" className="shop-primary" disabled={busy||!recipient} onClick={()=>void action(connectAndEnable)}>{tr(busy?'Đang kết nối…':adding?'Thêm Zalo này nhận đơn':'Bật nhận đơn qua Zalo')}</button>
     {!waiting&&!recipient&&<button type="button" className="shop-secondary" disabled={busy} onClick={()=>{setError('');setCode(newCode());}}>{tr('Nhận mã mới')}</button>}
     {!adding&&<button type="button" className="shop-text-button" disabled={busy} onClick={()=>{setBot(null);setToken('');setError('');}}>{tr('Đổi Bot Token')}</button>}
    </section>}
    {configured&&<button type="button" className="shop-text-button" disabled={busy} onClick={()=>{setSetupOpen(false);setToken('');setBot(null);setError('');}}>{tr('Giữ kết nối hiện tại')}</button>}
   </div>:<div className="admin-zalo-step">
    <p>{tr(settings.enabled?'Khách đặt hàng thành công → bot tự gửi chi tiết đơn tới nơi nhận đã lưu.':'Kết nối đã lưu. Bấm bật để tự nhận các đơn hàng mới.')}</p>
    <button type="button" className={settings.enabled?'shop-secondary':'shop-primary'} disabled={busy} onClick={()=>void action(async()=>{if(settings.enabled){await save(settings,false);setNotice('Đã tạm dừng thông báo. Đơn hàng vẫn được lưu bình thường.');}else await enable(settings);})}>{tr(busy?'Đang xử lý…':settings.enabled?'Tạm dừng tự gửi':'Bật nhận đơn qua Zalo')}</button>
    {(settings.recipients?.length||1)<2&&<button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(async()=>{setAdding(true);setPhone((settings.recipients?.some(item=>item.phone)?settings.suggestedPhones?.find(number=>!settings.recipients?.some(item=>item.phone===number)):settings.suggestedPhones?.[1])||'');setRecipient(null);setToken('');setCode(newCode());setBot(await requestApi<Bot>('/api/admin/zalo-notifications/connect',{method:'POST',body:JSON.stringify({action:'verify'})}));setSetupOpen(true);})}>{tr('Thêm Zalo nhận đơn')}</button>}
    <button type="button" className="shop-text-button" disabled={busy} onClick={()=>{setAdding(false);setRecipient(null);setSetupOpen(true);setBot(null);setCode(newCode());setError('');setNotice('');}}>{tr('Đổi kết nối Zalo')}</button>
   </div>}
   <details className="admin-zalo-support"><summary>{tr('Lịch sử gửi và kiểm tra kết nối')}</summary>
    <p className="admin-note">{tr('Đơn vẫn được lưu nếu Zalo gửi lỗi. Kiểm tra Zalo trước khi gửi lại để tránh trùng thông báo.')}</p>
    <div className="admin-toolbar"><button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(load)}>{tr('Cập nhật trạng thái gửi')}</button>{configured&&<button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(async()=>{await requestApi('/api/admin/zalo-notifications/test',{method:'POST'});setNotice('Đã gửi tin thử tới nơi nhận đã lưu.');})}>{tr('Gửi tin kiểm tra')}</button>}</div>
    {!settings.deliveries?.length?<p className="admin-note">{tr('Chưa có thông báo đơn hàng.')}</p>:<ul className="admin-zalo-deliveries">{settings.deliveries.map(item=><li key={item.order_id}><div><strong>{item.order_number}</strong><p>{tr(statusLabels[item.status]||item.status)}</p>{item.last_error&&<p className="shop-order-error">{tr(item.last_error)}</p>}</div>{(['failed','disabled','pending'].includes(item.status)||(item.status==='sending'&&item.last_attempt_at&&Date.parse(item.last_attempt_at)<Date.now()-10*60000))&&<button type="button" className="shop-secondary" disabled={busy||!settings.enabled} onClick={()=>void action(async()=>{await requestApi(`/api/admin/zalo-notifications/${item.order_id}/retry`,{method:'POST'});await load();})}>{tr('Gửi lại đơn này')}</button>}</li>)}</ul>}
    <details><summary>{tr('Thông tin kết nối dành cho hỗ trợ')}</summary><p>{tr('Mã nơi nhận đã lưu: {0}',settings.chatId||'—')}</p></details>
   </details>
  </>}
 </section>;
}
