import {useEffect,useState} from 'react';
import {requestApi} from './ordersApi';
import {useShopLanguage} from './language';
interface Delivery {order_id:string;order_number:string;status:string;last_error:string;sent_at:string|null;last_attempt_at:string|null;attempts:number}
interface Settings {enabled:boolean;chatId:string;tokenConfigured:boolean;version:number;deliveries?:Delivery[]}
interface Bot {name:string;canJoinGroups:boolean}
interface Recipient {chatId:string;kind:'GROUP'|'PRIVATE';name:string}
const statusLabels:Record<string,string>={pending:'Chờ gửi',sending:'Đang gửi',sent:'Đã gửi',failed:'Gửi lỗi',disabled:'Thông báo đang tắt'};
const newCode=()=>{const bytes=crypto.getRandomValues(new Uint8Array(6));return 'HUEART-'+Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('').toUpperCase();};
export default function ZaloNotificationsAdmin({zaloPhone=''}:{zaloPhone?:string}){
 const {tr}=useShopLanguage();
 const [settings,setSettings]=useState<Settings|null>(null),[token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [setupOpen,setSetupOpen]=useState(true),[bot,setBot]=useState<Bot|null>(null),[kind,setKind]=useState<'GROUP'|'PRIVATE'>('PRIVATE'),[code,setCode]=useState(newCode),[recipient,setRecipient]=useState<Recipient|null>(null),[tested,setTested]=useState(false);
 const load=async()=>setSettings(await requestApi<Settings>('/api/admin/zalo-notifications'));
 useEffect(()=>{let active=true;requestApi<Settings>('/api/admin/zalo-notifications').then(data=>{if(active){setSettings(data);setSetupOpen(!data.tokenConfigured||!data.chatId);}}).catch(()=>{if(active)setError('Không tải được cài đặt thông báo.');});return ()=>{active=false;};},[]);
 const action=async(task:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setNotice('');try{await task();}catch(e){setError(e instanceof Error?e.message:'Không xử lý được yêu cầu.');}finally{setBusy(false);}};
 async function sendTest(){await requestApi('/api/admin/zalo-notifications/test',{method:'POST'});setTested(true);setNotice('Đã gửi tin thử. Kiểm tra tin có tới đúng nơi nhận trên Zalo trước khi bật tự động.');}
 async function saveDestination(){
  if(!settings||!recipient||!bot||!token.trim())return;
  const saved=await requestApi<Settings>('/api/admin/zalo-notifications',{method:'PATCH',body:JSON.stringify({version:settings.version,enabled:false,chatId:recipient.chatId,token:token.trim()})});
  setSettings({...saved,deliveries:settings.deliveries});setToken('');setSetupOpen(false);setTested(false);
  await sendTest();
 }
 const configured=Boolean(settings?.tokenConfigured&&settings.chatId);
 return <section className="admin-editor admin-payment-settings admin-zalo-setup"><h2>{tr('Thông báo đơn hàng qua Zalo')}</h2>
  <p className="admin-note">{tr('Khi khách đặt hàng thành công, cửa hàng tự gửi thông tin đơn tới nơi bạn chọn trên Zalo.')}</p>
  {error&&<p className="shop-order-error" role="alert">{tr(error)}</p>}{notice&&<p className="admin-success" role="status">{tr(notice)}</p>}
  {!settings?<button className="shop-secondary" disabled={busy} onClick={()=>void action(load)}>{tr('Tải lại')}</button>:<>
   <div className={'admin-zalo-state'+(settings.enabled?' is-active':'')} role="status"><strong>{tr(settings.enabled?'Đang tự gửi đơn hàng mới':configured?'Đã lưu kết nối · Chưa bật tự gửi':'Chưa kết nối nơi nhận đơn')}</strong><p>{tr('Nút chat Zalo ở cửa hàng hoạt động riêng với thông báo đơn hàng.')}</p></div>
   {configured&&!setupOpen&&<div className="admin-toolbar"><button type="button" className="shop-secondary" disabled={busy} onClick={()=>{setSetupOpen(true);setBot(null);setRecipient(null);setTested(false);setCode(newCode());}}>{tr('Đổi nơi nhận thông báo')}</button><button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(sendTest)}>{tr('Gửi tin kiểm tra')}</button></div>}
   {setupOpen&&<div className="admin-zalo-steps">
    <section className="admin-zalo-step"><h3>{tr('1. Kết nối với Zalo')}</h3>
     <p>{tr('Trên điện thoại, mở Zalo → tìm Zalo Bot Manager → Tạo bot. Đặt tên “Bot HueArt”. Zalo sẽ gửi cho bạn một mã kết nối có tên Bot Token; sao chép mã đó vào ô bên dưới.')}</p>
     <label>{tr('Mã kết nối do Zalo cấp')}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={300} value={token} disabled={busy} placeholder={tr('Dán Bot Token tại đây')} onChange={e=>{setToken(e.target.value);setBot(null);setRecipient(null);setTested(false);}}/></label>
     {zaloPhone&&<p className="admin-note">{tr('Dùng tài khoản Zalo số {0} để nhận đơn và thực hiện các bước bên dưới.',zaloPhone)}</p>}
     <p className="admin-note">{tr('Chỉ nhập mã trên trang admin này. Mã được lưu bảo mật và không hiển thị cho khách.')}</p>
     <button type="button" className="shop-secondary" disabled={busy||!token.trim()} onClick={()=>void action(async()=>{const connected=await requestApi<Bot>('/api/admin/zalo-connect',{method:'POST',body:JSON.stringify({action:'verify',token:token.trim()})});setBot(connected);setRecipient(null);setCode(newCode());})}>{tr(busy?'Đang kiểm tra…':'Kiểm tra kết nối')}</button>
     {bot&&<p className="admin-success">{tr('Đã kết nối: {0}',bot.name)}</p>}
    </section>
    <section className="admin-zalo-step"><h3>{tr('2. Chọn nơi nhận đơn')}</h3>
     <label>{tr('Gửi đơn hàng tới')}<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as typeof kind);setRecipient(null);setCode(newCode());setTested(false);}}><option value="PRIVATE">{tr('Zalo cá nhân')}</option><option value="GROUP">{tr('Nhóm Zalo của cửa hàng')}</option></select></label>
     {!bot?<p className="admin-note">{tr('Hoàn thành bước 1 trước để tiếp tục.')}</p>:kind==='GROUP'&&!bot.canJoinGroups?<p className="shop-order-error" role="status">{tr('Bot này chưa được Zalo cấp quyền vào nhóm. Tính năng nhóm đang được Zalo triển khai thử nghiệm. Bạn có thể chọn Zalo cá nhân trong lúc chờ; cửa hàng không tự đăng ký dịch vụ trả phí.')}</p>:<>
      <p>{tr(kind==='GROUP'?'Trong Zalo Bot Creator, mở bot → Mời Bot vào nhóm. Chia sẻ lời mời vào nhóm nội bộ nhận đơn và nhờ trưởng nhóm xác nhận thêm bot. Sau đó, trong nhóm gõ @, chọn tên bot rồi gửi kèm mã dưới đây.':'Mở cuộc trò chuyện riêng với bot trên Zalo và gửi đúng mã dưới đây.')}</p>
      <label>{tr('Mã xác nhận nơi nhận')}<input className="admin-zalo-code" readOnly value={code} onFocus={e=>e.currentTarget.select()}/></label><p className="admin-note">{tr('Mã có hiệu lực 10 phút. Chỉ cần xác nhận một lần để chọn đúng nơi nhận đơn.')}</p>
      <div className="admin-toolbar"><button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(async()=>{setRecipient(await requestApi<Recipient>('/api/admin/zalo-connect',{method:'POST',body:JSON.stringify({action:'discover',token:token.trim(),kind,code})}));})}>{tr('Tôi đã gửi mã · Xác nhận nơi nhận')}</button><button type="button" className="shop-text-button" disabled={busy} onClick={()=>{setCode(newCode());setRecipient(null);}}>{tr('Tạo mã mới')}</button></div>
      {recipient&&<p className="admin-success">{tr('Đã xác nhận: {0}',recipient.name)}</p>}
     </>}
    </section>
    <section className="admin-zalo-step"><h3>{tr('3. Gửi thử và bật tự động')}</h3>
     <p>{tr('Nơi nhận này sẽ thấy tên, số điện thoại, địa chỉ giao hàng và nội dung đơn của khách. Chỉ chọn nhóm nội bộ hoặc tài khoản được phép xử lý đơn.')}</p>
     <button type="button" className="shop-primary" disabled={busy||!recipient||!bot} onClick={()=>void action(saveDestination)}>{tr('Lưu nơi nhận và gửi tin thử')}</button>
    </section>
   </div>}
   {configured&&!setupOpen&&<div className="admin-zalo-step"><h3>{tr('Tự động nhận đơn mới')}</h3>{settings.enabled?<><p>{tr('Đơn đặt thành công sẽ tự gửi tới nơi nhận đã lưu. Các đơn cũ chỉ gửi lại khi bạn chọn từng đơn bên dưới.')}</p><button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(async()=>{const saved=await requestApi<Settings>('/api/admin/zalo-notifications',{method:'PATCH',body:JSON.stringify({version:settings.version,chatId:settings.chatId,enabled:false})});setSettings({...saved,deliveries:settings.deliveries});setTested(false);setNotice('Đã tạm dừng thông báo. Đơn hàng vẫn được lưu bình thường.');})}>{tr('Tạm dừng tự gửi')}</button></>:<><p>{tr(tested?'Nếu đã nhận được tin thử đúng nơi, bấm nút dưới để tự nhận các đơn mới.':'Bấm “Gửi tin kiểm tra” ở trên, kiểm tra đúng nơi nhận rồi bật tự động.')}</p><button type="button" className="shop-primary" disabled={busy||!tested} onClick={()=>void action(async()=>{const saved=await requestApi<Settings>('/api/admin/zalo-notifications',{method:'PATCH',body:JSON.stringify({version:settings.version,chatId:settings.chatId,enabled:true})});setSettings({...saved,deliveries:settings.deliveries});setNotice('Đã bật tự gửi đơn hàng mới qua Zalo.');})}>{tr('Bật tự gửi đơn hàng mới')}</button></>}</div>}
   <details className="admin-zalo-support"><summary>{tr('Thông tin kết nối dành cho hỗ trợ')}</summary><p>{tr('Mã nơi nhận đã lưu: {0}',settings.chatId||'—')}</p><p>{tr('Không chia sẻ mã kết nối Bot Token cho người khác.')}</p></details>
   <h3>{tr('Thông báo gần đây')}</h3><p className="admin-note">{tr('Đơn vẫn được lưu nếu Zalo gửi lỗi. Kiểm tra Zalo trước khi gửi lại để tránh trùng thông báo.')}</p>
   <button type="button" className="shop-secondary" disabled={busy} onClick={()=>void action(load)}>{tr('Cập nhật trạng thái gửi')}</button>
   {!settings.deliveries?.length?<p className="admin-note">{tr('Chưa có thông báo đơn hàng.')}</p>:<ul className="admin-zalo-deliveries">{settings.deliveries.map(item=><li key={item.order_id}><div><strong>{item.order_number}</strong><p>{tr(statusLabels[item.status]||item.status)}</p>{item.last_error&&<p className="shop-order-error">{tr(item.last_error)}</p>}</div>{(['failed','disabled','pending'].includes(item.status)||(item.status==='sending'&&item.last_attempt_at&&Date.parse(item.last_attempt_at)<Date.now()-10*60000))&&<button type="button" className="shop-secondary" disabled={busy||!settings.enabled} onClick={()=>void action(async()=>{await requestApi(`/api/admin/zalo-notifications/${item.order_id}/retry`,{method:'POST'});await load();})}>{tr('Gửi lại đơn này')}</button>}</li>)}</ul>}
  </>}
 </section>;
}
