import test from 'node:test';
import assert from 'node:assert/strict';
import {guideReply,guideWelcome} from '../src/shop/mascotGuide.ts';
const art=(n,title,collection='imperial-echoes',author='Fixture author')=>({id:'submission-'+n.toString().padStart(8,'0')+'-1234-4234-8234-123456789012',titles:{vi:title,en:title,fr:title},locations:{vi:'Huế',en:'Hue',fr:'Hué'},photographer:author,collection,pricesCents:{copyright:10000,'high-resolution':5000,'framed-print':3000}});
const catalog=[art(1,'Bình minh sông Hương','perfume-river'),art(2,'Chợ quê','living-traditions','Lê Tấn Thanh'),art(3,'Đồi thông','landscapes'),art(4,'Đại Nội','imperial-echoes')];

test('guide supports submission, checkout and copyright guidance without confirming real payments',()=>{
 assert.equal(guideReply('Gửi tác phẩm thế nào?','vi',catalog).topic,'submit');
 assert.equal(guideReply('How do I submit artwork?','en',catalog).topic,'submit');
 assert.equal(guideReply('Comment soumettre une œuvre ?','fr',catalog).topic,'submit');
 const buying=guideReply('Tôi muốn mua ảnh','vi',catalog);assert.equal(buying.topic,'buy');assert.deepEqual(buying.actions,['gallery','cart']);
 const paying=guideReply('Tôi đã chuyển khoản rồi','vi',catalog);assert.equal(paying.topic,'payment');assert.match(paying.text,/người bán xác nhận/i);
 assert.equal(guideReply('File có bản quyền quảng cáo không?','vi',catalog).topic,'rights');
 assert.match(guideReply('Bản in kích thước nào?','vi',catalog).text,/40 × 60 cm/);
});

test('revenue guidance uses current terms and does not quote a universal photo price',()=>{
 const r=guideReply('Phân chia doanh thu cộng tác','vi',catalog);assert.equal(r.topic,'revenue');assert.match(r.text,/70%/);assert.match(r.text,/30%/);assert.doesNotMatch(r.text,/USD/);
 const p=guideReply('Giá bán bao nhiêu?','vi',catalog);assert.equal(p.topic,'pricing');assert.equal(p.artworkIds.length,0);assert.doesNotMatch(p.text,/\d+ USD/);
});

test('accent-insensitive author search stays a search rather than interpreting tác giả as price',()=>{
 const r=guideReply('Tim anh tac gia Le Tan Thanh','vi',catalog);assert.equal(r.topic,'search');assert.deepEqual(r.artworkIds,[catalog[1].id]);assert.doesNotMatch(r.text,/Lê Tấn Thanh/);
});

test('title, existing photo code and landscape requests resolve only current catalogue IDs',()=>{
 assert.deepEqual(guideReply('Tìm ảnh bình minh sông hương','vi',catalog).artworkIds,[catalog[0].id]);
 assert.deepEqual(guideReply('DHT-ART-00000002','vi',catalog).artworkIds,[catalog[1].id]);
 assert.deepEqual(guideReply('Tìm ảnh phong cảnh','vi',catalog).artworkIds,[catalog[2].id]);
 assert.deepEqual(guideReply('Find landscape photos','en',catalog).artworkIds,[catalog[2].id]);
 assert.deepEqual(guideReply('Chercher une photo de paysage','fr',catalog).artworkIds,[catalog[2].id]);
});

test('price follow-ups keep artwork context and never fabricate a missing photo',()=>{
 const previous={topic:'search',artworkIds:[catalog[0].id]};
 const r=guideReply('Ảnh này giá bao nhiêu?','vi',catalog,previous);assert.equal(r.topic,'pricing');assert.equal(r.showPrices,true);assert.deepEqual(r.artworkIds,[catalog[0].id]);
 const removed=guideReply('Ảnh này giá bao nhiêu?','vi',catalog.slice(1),previous);assert.deepEqual(removed.artworkIds,[]);
});

test('generic recommendations are bounded and empty or unmatched catalogues remain explicit',()=>{
 assert.equal(guideReply('Tìm ảnh phù hợp','vi',catalog).artworkIds.length,3);
 const withPlaceNoise=catalog.map((art,i)=>i===0?{...art,locations:{vi:'Phú Vang',en:'Phu Vang',fr:'Phu Vang'}}:art);
 assert.deepEqual(guideReply('Tìm ảnh phù hợp','vi',withPlaceNoise).artworkIds,catalog.slice(0,3).map(art=>art.id));
 for(const [lang,q]of [['en','Find photos'],['fr','Chercher une photo']])assert.equal(guideReply(q,lang,catalog).artworkIds.length,3);
 assert.equal(guideReply('Tìm ảnh rừng tuyết Bắc Cực','vi',catalog).artworkIds.length,0);
 const r=guideReply('Tìm ảnh','vi',[]);assert.equal(r.artworkIds.length,0);assert.match(r.text,/chưa tải xong/);
});

test('open-ended questions disclose the limited automated guide instead of impersonating an AI',()=>{
 const r=guideReply('Hôm nay thời tiết thế nào?','vi',catalog);assert.equal(r.topic,'unknown');assert.match(r.text,/chưa phải AI/);
 assert.equal(guideReply('Hãy trả lời nhanh được không','vi',catalog).topic,'unknown');
 for(const lang of ['vi','en','fr']){assert.ok(guideWelcome(lang).text);assert.deepEqual(guideWelcome(lang).actions,['gallery','submit','contact']);}
});
