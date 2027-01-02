import test from 'node:test';
import assert from 'node:assert/strict';
import {adminArtworkDraft,addAdminUploadFiles,adminUploadAttempt,uploadAdminArtwork,runAdminUploadQueue,AdminUploadError,type AdminUploadDraft,type UploadAttempt} from '../src/shop/adminUploadBatch';
import {parseArtworkPriceDraft} from '../src/shop/artworkPriceDraft';

function ready(count=5){return Array.from({length:count},(_,i)=>{
 const item=adminArtworkDraft(new File([new Uint8Array([255,216,255,i])],`Ảnh ${i+1}.jpg`,{type:'image/jpeg'}));
 item.status='ready';item.prepared={display:'data:image/jpeg;base64,fixture',files:Object.fromEntries([160,480,960].map(size=>[size,new File([`preview-${i}-${size}`],`${size}.jpg`,{type:'image/jpeg'})]))};
 return item;
});}
test('selection caps the whole batch at five and keeps independent metadata and prices',()=>{
 const empty=adminArtworkDraft();empty.fields.authorName='Tác giả đã nhập';empty.fields.title='Tiêu đề đã nhập';empty.prices.copyright='99';
 const files=ready().map(item=>item.file!);const items=addAdminUploadFiles([empty],files.slice(0,3));
 assert.equal(items.length,3);assert.equal(items[0].fields.title,'Tiêu đề đã nhập');assert.equal(items[0].fields.authorName,'Tác giả đã nhập');assert.equal(items[0].prices.copyright,'99');
 assert.deepEqual(items[1].prices,{copyright:'40','high-resolution':'30','framed-print':'20'});
 items[1].prices.copyright='55';assert.equal(items[2].prices.copyright,'40');assert.equal(items[1].fields.title,'Ảnh 2');
 assert.equal(addAdminUploadFiles(items,files.slice(3)).length,5);
 assert.throws(()=>addAdminUploadFiles(items,files.slice(0,3)),/tối đa 5/);assert.equal(items.length,3);
 assert.throws(()=>addAdminUploadFiles([adminArtworkDraft()],[...files,files[0]]),/tối đa 5/);
});
test('five photos use sequential independent multipart requests with exact originals and per-photo prices',async()=>{
 const items=ready();items[2].prices.copyright='77';items[3].publish=false;
 let active=0,maximum=0;const seen:string[]=[];
 const send:typeof fetch=async(url,init)=>{
  assert.equal(url,'/api/admin/artworks');assert.equal(init!.credentials,'same-origin');assert.equal(init!.method,'POST');assert.ok(init!.signal);
  active++;maximum=Math.max(maximum,active);const data=init!.body as FormData,metadata=JSON.parse(data.get('metadata') as string),i=seen.length;
  seen.push(metadata.submissionKey);assert.deepEqual(new Uint8Array(await (data.get('image') as File).arrayBuffer()),new Uint8Array(await items[i].file!.arrayBuffer()));
  assert.equal(metadata.title,`Ảnh ${i+1}`);assert.equal(metadata.rightsConfirmed,true);assert.equal(metadata.publish,i!==3);assert.equal(metadata.pricesCents.copyright,i===2?7700:4000);
  for(const size of [160,480,960])assert.equal(await (data.get('preview'+size) as File).text(),`preview-${i}-${size}`);
  await Promise.resolve();active--;return Response.json({reference:`DHT-ART-${i}`,artworkId:`submission-${i}`},{status:201});
 };
 const result=await runAdminUploadQueue(items,item=>uploadAdminArtwork(item,parseArtworkPriceDraft(item.prices)!,crypto.randomUUID(),send),(id,status)=>{items.find(item=>item.id===id)!.status=status;});
 assert.deepEqual(result,{saved:5,failed:0,complete:true});assert.equal(maximum,1);assert.equal(new Set(seen).size,5);
});
test('lost acknowledgement keeps the same key on manual retry and skips all confirmed photos',async()=>{
 const items=ready(),attempts=new Map<string,UploadAttempt>(),stored=new Map<string,string>();let requests=0,lost=false;
 const send:typeof fetch=async(_url,init)=>{
  requests++;const metadata=JSON.parse((init!.body as FormData).get('metadata') as string),key=metadata.submissionKey;
  if(!stored.has(key))stored.set(key,'submission-'+stored.size);
  if(metadata.title==='Ảnh 2'&&!lost){lost=true;throw new TypeError('ACK lost after persistence');}
  return Response.json({reference:'DHT-ART-FIXTURE',artworkId:stored.get(key)});
 };
 const save=async(item:AdminUploadDraft)=>{const signature=JSON.stringify({...item.fields,prices:item.prices,publish:item.publish});const attempt=adminUploadAttempt(attempts.get(item.id),signature);attempts.set(item.id,attempt);return uploadAdminArtwork(item,parseArtworkPriceDraft(item.prices)!,attempt.key,send);};
 const update=(id:string,status:AdminUploadDraft['status'],_message?:string,uncertain=false)=>{const item=items.find(item=>item.id===id)!;item.status=status;item.uncertain=uncertain;};
 assert.deepEqual(await runAdminUploadQueue(items,save,update),{saved:4,failed:1,complete:false});
 assert.equal(items[1].uncertain,true);
 const retryKey=attempts.get(items[1].id)!.key;
 assert.deepEqual(await runAdminUploadQueue(items,save,update),{saved:5,failed:0,complete:true});
 assert.equal(attempts.get(items[1].id)!.key,retryKey);assert.equal(requests,6);assert.equal(stored.size,5);
});
test('authorization errors and throttling stop the queue without sending remaining photos',async()=>{
 for(const status of [401,403,429]){
  const items=ready();let requests=0;
  const result=await runAdminUploadQueue(items,async()=>{requests++;throw new AdminUploadError('stop',status);},(id,state)=>{items.find(item=>item.id===id)!.status=state;});
  assert.equal(requests,1);assert.equal(result.complete,false);assert.equal(items[0].status,'error');assert.equal(items[1].status,'ready');
 }
});
test('unconfirmed responses remain retryable and changed metadata gets a new key',async()=>{
 const item=ready(1)[0],prices=parseArtworkPriceDraft(item.prices)!;
 for(const response of [new Response('<html>error</html>'),Response.json({ok:true}),Response.json({reference:'ref'})]){
  await assert.rejects(()=>uploadAdminArtwork(item,prices,crypto.randomUUID(),async()=>response),/Chưa xác nhận/);
 }
 const first=adminUploadAttempt(undefined,'original');assert.equal(adminUploadAttempt(first,'original').key,first.key);assert.notEqual(adminUploadAttempt(first,'changed').key,first.key);
 await assert.rejects(()=>uploadAdminArtwork(adminArtworkDraft(),prices,crypto.randomUUID(),async()=>{throw new Error('must not send');}),/chờ tạo ảnh/);
});
