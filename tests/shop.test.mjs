import {artworkCode,catalogueCodeQuery} from '../src/shop/artworkCode.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {bannerCrop} from '../src/shop/bannerCrop.ts';
import {parseArtworkPriceDraft} from '../src/shop/artworkPriceDraft.ts';
import {newArtworkPriceDraft} from '../src/shop/newArtworkPrices.ts';
import {matchesArtworkSearch} from '../src/shop/artworkSearch.ts';
import {uploadImageFile} from '../src/shop/uploadImageFile.ts';
import {sendArtwork} from '../src/shop/submissionApi.ts';
import {readFileSync} from 'node:fs';

test('file pickers with missing or incorrect MIME types keep the original JPEG bytes',async()=>{
 const bytes=readFileSync(new URL('./fixtures/preview.jpg',import.meta.url));
 for(const type of ['', 'application/octet-stream', 'image/png', 'image/jpeg']){
  const original=new File([bytes],'camera-photo.JPG',{type,lastModified:12345});
  const checked=await uploadImageFile(original,3*1048576);
  assert.equal(checked.type,'image/jpeg');assert.equal(checked.name,original.name);assert.equal(checked.lastModified,12345);
  assert.deepEqual(new Uint8Array(await checked.arrayBuffer()),new Uint8Array(bytes));
 }
});

test('empty, oversized and unsupported images show actionable errors before uploading',async()=>{
 await assert.rejects(uploadImageFile(new File([],'empty.jpg'),100),/không có dữ liệu/);
 await assert.rejects(uploadImageFile(new File([new Uint8Array(101)],'large.jpg'),100),/vượt giới hạn dung lượng/);
 await assert.rejects(uploadImageFile(new File(['not an image'],'fake.jpg',{type:'image/jpeg'}),100),/JPG, PNG hoặc WebP/);
 await assert.rejects(uploadImageFile(new File(['unsupported'],'camera.HEIC',{type:'image/heic'}),100),/xuất ảnh sang JPG/);
});

test('submission retry reuses the exact original multipart and key after a lost response',async()=>{
 const data=new FormData(),key=crypto.randomUUID();data.append('metadata',JSON.stringify({submissionKey:key}));
 let calls=0;
 const send=async(path,options)=>{assert.equal(path,'/api/submissions');assert.equal(options.method,'POST');assert.equal(options.body,data);assert.equal(options.credentials,'same-origin');calls++;if(calls===1)throw new TypeError('Failed to fetch');return Response.json({reference:'DHT-ART-1234ABCD'});};
 await assert.rejects(sendArtwork(data,send),/Kết nối bị gián đoạn/);
 assert.deepEqual(await sendArtwork(data,send),{reference:'DHT-ART-1234ABCD'});assert.equal(calls,2);
 assert.equal(JSON.parse(data.get('metadata')).submissionKey,key);
});

test('submission handles platform payload limits, server validation and missing confirmations',async()=>{
 const data=new FormData();
 await assert.rejects(sendArtwork(data,async()=>new Response('FUNCTION_PAYLOAD_TOO_LARGE',{status:413})),/giảm dung lượng ảnh/);
 await assert.rejects(sendArtwork(data,async()=>Response.json({error:'Ảnh tối đa 40 megapixel.'},{status:400})),/40 megapixel/);
 for(const response of [new Response('upstream unavailable',{status:502}),Response.json({ok:true}),Response.json(null)])await assert.rejects(sendArtwork(data,async()=>response),/Giữ nguyên biểu mẫu/);
});

test('a stalled submission is aborted and can be retried without clearing the form',async()=>{
 const data=new FormData();data.append('metadata','keep this');
 const send=async(_path,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
 await assert.rejects(sendArtwork(data,send,5),/Gửi ảnh mất quá lâu/);
 assert.equal(data.get('metadata'),'keep this');
});

test('storefront search finds photographers with accents, casing and extra spaces, while keeping title/location search',()=>{
 const art={titles:{vi:'Xuân bên nhà',en:'Spring at home',fr:'Printemps'},locations:{vi:'A Lưới',en:'A Luoi',fr:'A Luoi'},photographer:'LÊ TẤN THANH'};
 for(const query of ['Lê Tấn Thanh','le tan thanh','  LE   TAN   THANH  ','tấn thanh'])assert.equal(matchesArtworkSearch(art,query,'vi'),true,query);
 assert.equal(matchesArtworkSearch({...art,photographer:'Đặng Huy Trứ'},'dang huy tru','en'),true);
 assert.equal(matchesArtworkSearch(art,'Xuân','vi'),true);assert.equal(matchesArtworkSearch(art,'a luoi','en'),true);
 assert.equal(matchesArtworkSearch({...art,photographer:undefined},'unknown','vi'),false);assert.equal(matchesArtworkSearch(art,'','fr'),true);
});

test('new artwork uploads default to 100, 50 and 30 USD without changing historical fallback prices',()=>{
 assert.deepEqual(parseArtworkPriceDraft(newArtworkPriceDraft()),{copyright:10000,'high-resolution':5000,'framed-print':3000});
});

test('library price edits convert decimal USD to exact cents and reject invalid money',()=>{
 const draft={copyright:'29.99','high-resolution':'12.34','framed-print':'10000'};
 assert.deepEqual(parseArtworkPriceDraft(draft),{copyright:2999,'high-resolution':1234,'framed-print':1000000});
 assert.equal(parseArtworkPriceDraft({...draft,'high-resolution':'.01'})['high-resolution'],1);
 for(const value of ['', '0','-1','0.001','1.999','10000.01','NaN','Infinity','1e2','abc']){
  assert.equal(parseArtworkPriceDraft({...draft,copyright:value}),null,value);
 }
});
test('banner cropping fills 16:5 without stretching and clamps zoom and focal points',()=>{
 for(const [width,height] of [[1920,1080],[1600,2400],[4000,900]])for(const zoom of [1,2,3])for(const x of [0,.5,1])for(const y of [0,.5,1]){
  const crop=bannerCrop(width,height,zoom,x,y);
  assert.ok(Math.abs(crop.width/crop.height-16/5)<.0001);
  assert.ok(crop.x>=0&&crop.y>=0&&crop.x+crop.width<=width+.001&&crop.y+crop.height<=height+.001);
 }
 assert.deepEqual(bannerCrop(1600,500,1,.5,.5),{x:0,y:0,width:1600,height:500});
 assert.deepEqual(bannerCrop(1920,1080,10,-1,2),bannerCrop(1920,1080,3,0,1));
});
import { SALE_OPTIONS, addItem, cartTotal, itemTotal, orderText, restoreCart } from '../src/shop/catalog.ts';

const artworks = [{ id: 'hue', titles: { vi: 'Ảnh Huế' } }, { id: 'river', titles: { vi: 'Sông Hương' } }];
const customer = { name: 'Nguyễn An', email: 'an@example.com', phone: '0901234567', address: 'Huế', note: 'Giao buổi sáng' };

test('the three options have the requested fixed USD prices', () => {
  assert.deepEqual(SALE_OPTIONS.map(option => [option.id, option.priceUSD]), [['copyright', 10], ['high-resolution', 5], ['framed-print', 7]]);
});

test('cart totals distinguish each purchase type and multiply only print quantities', () => {
  let cart = addItem([], { artworkId: 'hue', optionId: 'copyright', quantity: 1 });
  cart = addItem(cart, { artworkId: 'hue', optionId: 'high-resolution', quantity: 1 });
  cart = addItem(cart, { artworkId: 'river', optionId: 'framed-print', quantity: 2 });
  assert.equal(cart.length, 3);
  assert.equal(cartTotal(cart), 29);
  assert.equal(itemTotal(cart[2]), 14);
});

test('repeat digital additions stay at one, print additions merge and are bounded', () => {
  const digital = { artworkId: 'hue', optionId: 'copyright', quantity: 1 };
  assert.equal(addItem([digital], digital)[0].quantity, 1);
  const print = { artworkId: 'hue', optionId: 'framed-print', quantity: 2 };
  assert.equal(addItem([print], print)[0].quantity, 4);
  assert.equal(addItem([print], { ...print, quantity: 150 })[0].quantity, 99);
});

test('restoring a cart rejects corrupt or stale entries and ignores stored prices', () => {
  const saved = JSON.stringify([
    { artworkId: 'hue', optionId: 'copyright', quantity: 9, unitPriceUSD: 0 },
    { artworkId: 'hue', optionId: 'copyright', quantity: 1 },
    { artworkId: 'river', optionId: 'framed-print', quantity: 2 },
    { artworkId: 'unknown', optionId: 'copyright', quantity: 1 },
    { artworkId: 'hue', optionId: 'old-frame', quantity: 1 },
    { artworkId: 'hue', optionId: 'high-resolution', quantity: -1 },
    { artworkId: 'hue', optionId: 'high-resolution', quantity: 1.5 }, null,
  ]);
  const restored = restoreCart(saved, artworks);
  assert.equal(restored.length, 2);
  assert.equal(restored[0].quantity, 1);
  assert.equal(cartTotal(restored), 24);
  for (const invalid of ['{', '{}', 'null', null]) assert.deepEqual(restoreCart(invalid, artworks), []);
});

test('digital order has no shipping address and does not claim payment or rights transfer', () => {
  const text = orderText([{ artworkId: 'hue', optionId: 'high-resolution', quantity: 1 }], customer, artworks);
  assert.match(text, /Tiền ảnh: 5 USD/);
  assert.match(text, /Nhận file qua email, không có phí vận chuyển/);
  assert.doesNotMatch(text, /Địa chỉ nhận bản in:/);
  assert.doesNotMatch(text, /Tôi yêu cầu chuyển toàn bộ quyền tác giả/);
  assert.match(text, /chưa xác nhận thanh toán/);
});

test('mixed order includes framed print shipping terms and written copyright agreement', () => {
  const text = orderText([
    { artworkId: 'hue', optionId: 'copyright', quantity: 1 },
    { artworkId: 'river', optionId: 'framed-print', quantity: 3 },
  ], customer, artworks);
  assert.match(text, /Tiền ảnh: 31 USD/);
  assert.match(text, /Địa chỉ nhận bản in: Huế/);
  assert.match(text, /40 × 60 cm đã gồm khung/);
  assert.match(text, /Phí vận chuyển chưa bao gồm/);
  assert.match(text, /thỏa thuận bằng văn bản trước khi giao file/);
});

test('published-artwork carts survive reload while the live catalogue loads',()=>{
  const item={artworkId:'submission-11111111-2222-4333-8444-555555555555',optionId:'high-resolution',quantity:1};
  assert.deepEqual(restoreCart(JSON.stringify([item]),artworks,true),[item]);
  assert.deepEqual(restoreCart(JSON.stringify([item]),artworks),[]);
  assert.deepEqual(restoreCart(JSON.stringify([{...item,artworkId:'submission-malformed'}]),artworks,true),[]);
});

test('cart totals and order text use approved per-artwork prices and keep default prices for legacy photos',()=>{
 const priced=[...artworks,{id:'custom',titles:{vi:'Ảnh giá riêng'},pricesCents:{copyright:2234,'high-resolution':1234,'framed-print':899}}];
 const items=[{artworkId:'custom',optionId:'copyright',quantity:1},{artworkId:'custom',optionId:'high-resolution',quantity:1},{artworkId:'custom',optionId:'framed-print',quantity:3}];
 assert.equal(itemTotal(items[2],priced),26.97);assert.equal(cartTotal(items,priced),61.65);
 assert.match(orderText(items,customer,priced),/61\.65 USD/);
 assert.equal(cartTotal([...items,{artworkId:'hue',optionId:'high-resolution',quantity:1}],priced),66.65);
});


test('photo codes match existing submission references and map back to searchable IDs',()=>{
 const id='submission-8213bf33-b798-4f9f-aa3b-3a9f8efc2a3f';
 assert.equal(artworkCode(id),'DHT-ART-8213BF33');assert.equal(catalogueCodeQuery(' dht-art-8213bf33 '),'8213bf33');
 const originalIds=[...readFileSync(new URL('../src/data/artworks.ts',import.meta.url),'utf8').matchAll(/    id: '([^']+)'/g)].map(match=>match[1]);
 const codes=originalIds.map(artworkCode);assert.equal(new Set(codes).size,originalIds.length);
 assert.equal(artworkCode('meridian-gate-twilight'),'DHT-0001');assert.equal(artworkCode('tinh-tam-lotus-dew'),'DHT-0012');
 for(const id of [...originalIds].reverse())assert.equal(catalogueCodeQuery(artworkCode(id)),id);
 assert.equal(catalogueCodeQuery('Tên tác phẩm'),'Tên tác phẩm');
 assert.equal(catalogueCodeQuery(artworkCode('future-original-photo')),'future-original-photo');
 const art={id,titles:{vi:'Đôi mắt',en:'Eyes',fr:'Les yeux'},locations:{vi:'Huế',en:'Hue',fr:'Hue'},photographer:'Tý Phạm Văn'};
 for(const language of ['vi','en','fr'])assert.equal(matchesArtworkSearch(art,'dht-art-8213bf33',language),true);
 assert.equal(matchesArtworkSearch(art,'ty pham van','vi'),true);
});
