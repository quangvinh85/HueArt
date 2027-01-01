import type {Artwork} from '../types';
import type {Language} from '../i18n/translations';
import {artworkCode} from './artworkCode.ts';
import {REVENUE_POLICY} from './revenueTerms.ts';

export type GuideAction='gallery'|'submit'|'cart'|'contact';
export type GuideTopic='welcome'|'buy'|'submit'|'pricing'|'payment'|'shipping'|'rights'|'revenue'|'search'|'contact'|'unknown';
export type GuideReply={text:string;topic:GuideTopic;artworkIds:string[];showPrices?:boolean;actions:GuideAction[]};
export type GuideContext={topic:GuideTopic;artworkIds:string[]};
const copy:Record<Language,Record<GuideTopic|'notFound'|'loading',string>>={
 vi:{
  welcome:'Chào bạn! Mình là Ống Kính, bạn đồng hành của Huế Art Photo. Mình có thể hướng dẫn bạn tìm ảnh, xem giá, đặt mua hoặc gửi tác phẩm. Bạn muốn bắt đầu từ đâu?',
  buy:'Đặt ảnh thật đơn giản:\n1. Chọn tác phẩm bạn thích.\n2. Chọn file dung lượng lớn, file kèm bản quyền hoặc bản in 40 × 60 cm.\n3. Thêm vào giỏ hàng và điền thông tin nhận hàng.\n4. Gửi đơn; người bán sẽ liên hệ xác nhận.\nBạn không cần tạo tài khoản để đặt ảnh.',
  submit:'Bấm “Gửi tác phẩm”, chọn ảnh JPG, PNG hoặc WebP và điền tên ảnh, tác giả, liên hệ, bộ sưu tập cùng giá mong muốn. Đọc và xác nhận điều kiện cộng tác trước khi gửi. Ảnh sẽ được admin xét duyệt trước khi xuất hiện trên cửa hàng.',
  pricing:'Giá bán được niêm yết riêng cho từng tác phẩm. Bạn gửi tên hoặc mã ảnh, mình sẽ mở đúng các lựa chọn giá hiện tại. Giá VND là số tham khảo; phí vận chuyển bản in được báo riêng.',
  payment:'Sau khi chọn ảnh, mở giỏ hàng và điền thông tin đặt hàng. Những cách thanh toán đang áp dụng sẽ hiện ở bước thanh toán. Gửi đơn không tự trừ tiền; người bán xác nhận việc thanh toán và giao ảnh.',
  shipping:'Bản in có kích thước 40 × 60 cm, đã gồm khung; phí vận chuyển được báo riêng theo địa chỉ. File ảnh được giao sau khi xác nhận thanh toán. Người bán sẽ liên hệ để thống nhất cách giao.',
  rights:'File dung lượng lớn dành cho nhu cầu xem hoặc in cá nhân, không bao gồm chuyển quyền tác giả hay sử dụng quảng cáo. Với lựa chọn “File + bản quyền”, hai bên xác nhận việc chuyển quyền bằng văn bản trước khi giao file.',
  revenue:`Tác giả nhận ${REVENUE_POLICY.photographerPercent}% doanh thu; phí quản lý là ${REVENUE_POLICY.administrationPercent}%. Bạn có thể tự đề xuất giá bán khi gửi tác phẩm. Vui lòng đọc đầy đủ điều kiện cộng tác trong biểu mẫu trước khi xác nhận.`,
  search:'Đây là những tác phẩm đang có trên cửa hàng phù hợp với yêu cầu của bạn. Bấm vào ảnh để xem các cách mua và giá hiện tại.',
  contact:'Bạn có thể liên hệ người bán qua Zalo hoặc email trong phần Liên hệ ở cuối trang. Các nút Zalo và Messenger trên website cũng mở cuộc trò chuyện với người bán.',
  unknown:'Hiện mình là trợ lý hướng dẫn tự động cho website, chưa phải AI trò chuyện tự do. Mình hỗ trợ tìm ảnh, xem giá, cách mua, thanh toán, bản quyền và gửi tác phẩm. Bạn chọn một gợi ý bên dưới hoặc liên hệ người bán nhé!',
  notFound:'Mình chưa tìm thấy ảnh phù hợp trong danh mục hiện tại. Bạn thử tên tác phẩm, mã ảnh, địa điểm hoặc tên tác giả khác nhé.',
  loading:'Danh mục ảnh chưa tải xong hoặc tạm thời chưa có ảnh. Bạn mở bộ sưu tập để tải lại rồi thử tìm nhé.',
 },
 en:{
  welcome:'Hello! I’m Lens, your Hue Art Photo guide. I can help you find photographs, check prices, place an order or submit artwork. Where would you like to start?',
  buy:'Buying a photograph is simple:\n1. Choose an artwork.\n2. Select a high-resolution file, a copyright-transfer file or a 40 × 60 cm framed print.\n3. Add it to your cart and enter your contact details.\n4. Submit the order; the seller will contact you to confirm.\nNo customer account is required.',
  submit:'Choose “Submit artwork”, upload a JPG, PNG or WebP image and add the title, author, contact details, collection and proposed prices. Read and accept the collaboration terms. An administrator reviews submissions before they appear in the shop.',
  pricing:'Each artwork has its own prices. Send me a title or photo code to see its current purchase options. VND amounts are estimates; shipping for framed prints is quoted separately.',
  payment:'Open your cart after choosing a photograph and enter your order details. Available payment methods appear at checkout. Submitting an order does not automatically charge you; the seller confirms payment and delivery.',
  shipping:'Prints measure 40 × 60 cm and include a frame. Shipping is quoted separately for your address. Digital files are delivered after payment is confirmed. The seller will contact you to arrange delivery.',
  rights:'High-resolution files are for personal viewing or printing; copyright transfer and advertising rights are not included. For “File + copyright”, both parties confirm the transfer in writing before file delivery.',
  revenue:`The photographer receives ${REVENUE_POLICY.photographerPercent}% of revenue; the management fee is ${REVENUE_POLICY.administrationPercent}%. You can propose your prices when submitting artwork. Please read the complete collaboration terms before accepting.`,
  search:'These currently listed artworks match your request. Choose a photograph to see its purchase options and current prices.',
  contact:'Contact the seller using Zalo or the email address in the Contact section at the bottom of the page. The website’s Zalo and Messenger buttons also open a conversation with the seller.',
  unknown:'I currently provide automated website guidance, rather than open-ended AI conversation. I can help with photographs, prices, ordering, payment, rights and artwork submissions. Choose a suggestion below or contact the seller.',
  notFound:'I could not find a matching photograph in the current catalogue. Try another title, photo code, location or photographer name.',
  loading:'The catalogue has not loaded yet or currently has no photographs. Open the gallery to reload it and try again.',
 },
 fr:{
  welcome:'Bonjour ! Je suis Objectif, votre guide Hué Art Photo. Je peux vous aider à trouver une photo, consulter les prix, commander ou proposer une œuvre. Par où souhaitez-vous commencer ?',
  buy:'Commander une photo est simple :\n1. Choisissez une œuvre.\n2. Sélectionnez un fichier haute résolution, un fichier avec cession des droits ou un tirage encadré de 40 × 60 cm.\n3. Ajoutez-le au panier et indiquez vos coordonnées.\n4. Envoyez la commande ; le vendeur vous contactera pour confirmer.\nAucun compte client n’est nécessaire.',
  submit:'Choisissez « Soumettre une œuvre », importez une image JPG, PNG ou WebP et renseignez le titre, l’auteur, les coordonnées, la collection et les prix proposés. Lisez et acceptez les conditions de collaboration. Un administrateur examine les œuvres avant leur publication.',
  pricing:'Chaque œuvre a ses propres prix. Indiquez un titre ou un code photo pour consulter ses options actuelles. Les montants en VND sont indicatifs ; la livraison des tirages est facturée séparément.',
  payment:'Ouvrez le panier après avoir choisi une photo et renseignez la commande. Les moyens de paiement disponibles apparaissent lors de la validation. L’envoi ne déclenche aucun prélèvement automatique ; le vendeur confirme le paiement et la livraison.',
  shipping:'Les tirages mesurent 40 × 60 cm et comprennent un cadre. Les frais de livraison sont indiqués séparément selon l’adresse. Les fichiers sont livrés après confirmation du paiement. Le vendeur vous contactera pour convenir de la livraison.',
  rights:'Les fichiers haute résolution sont destinés à un usage personnel de consultation ou d’impression, sans cession des droits ni usage publicitaire. Pour « Fichier + droits », les deux parties confirment la cession par écrit avant la livraison.',
  revenue:`Le photographe reçoit ${REVENUE_POLICY.photographerPercent}% des recettes ; les frais de gestion sont de ${REVENUE_POLICY.administrationPercent}%. Vous pouvez proposer vos prix lors de l’envoi. Veuillez lire toutes les conditions avant de les accepter.`,
  search:'Ces œuvres actuellement disponibles correspondent à votre demande. Choisissez une photo pour consulter les options d’achat et les prix actuels.',
  contact:'Contactez le vendeur sur Zalo ou par l’adresse e-mail de la rubrique Contact en bas de page. Les boutons Zalo et Messenger du site ouvrent également une conversation avec le vendeur.',
  unknown:'Je propose actuellement un guide automatique du site, sans conversation IA ouverte. Je peux vous aider pour les photos, les prix, les commandes, le paiement, les droits et les soumissions. Choisissez une suggestion ou contactez le vendeur.',
  notFound:'Aucune photo correspondante dans le catalogue actuel. Essayez un autre titre, code photo, lieu ou nom de photographe.',
  loading:'Le catalogue n’est pas encore chargé ou ne contient aucune photo. Ouvrez la galerie pour le recharger et réessayez.',
 },
};
export const normalizeGuideText=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const actions:Record<GuideTopic,GuideAction[]>={welcome:['gallery','submit','contact'],buy:['gallery','cart'],submit:['submit'],pricing:['gallery'],payment:['cart','contact'],shipping:['contact'],rights:['gallery','contact'],revenue:['submit'],search:['gallery'],contact:['contact'],unknown:['gallery','submit','contact']};
const stop=new Set('toi minh ban muon can tim anh tac pham xem cho mot nhung nao co gia gia la cua nay cac duoc theo gi va voi hay nhe bao nhieu mua toi ten i me my want find photo photos picture pictures artwork artworks show a an the please for of in to and how much is are do you can recommend suggest chercher cherche photo photos image images oeuvre oeuvres je moi mon ma mes un une le la les des du de pour et prix combien quel quelle'.split(' '));
function findArtworks(query:string,artworks:Artwork[]){
 const explicit=artworks.filter(art=>{
  const code=normalizeGuideText(artworkCode(art.id));
  return query.includes(code)||Object.values(art.titles).some(title=>{const text=normalizeGuideText(title);return text.length>=4&&(' '+query+' ').includes(' '+text+' ');});
 });
 if(explicit.length)return explicit.slice(0,3);
 const category:[RegExp,Artwork['collection']][]=[[/phong canh|landscape|paysage/,'landscapes'],[/den trang|trang den|monochrome|black and white|noir et blanc/,'poetic-monochrome'],[/di san|cung dinh|imperial|heritage|patrimoine/,'imperial-echoes'],[/song nuoc|river|fleuve/,'perfume-river'],[/doi song|living traditions|vie quotidienne/,'living-traditions']];
 const collection=category.find(([r])=>r.test(query))?.[1];
 if(collection)return artworks.filter(art=>art.collection===collection).slice(0,3);
 const words=query.split(' ').filter(word=>word.length>1&&!stop.has(word));
 return artworks.map(art=>{
  const haystack=normalizeGuideText([...Object.values(art.titles),...Object.values(art.locations),art.photographer||''].join(' '));
  return {art,score:words.filter(word=>(' '+haystack+' ').includes(' '+word+' ')).length};
 }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score).slice(0,3).map(item=>item.art);
}
export function guideReply(message:string,language:Language,artworks:Artwork[],previous?:GuideContext):GuideReply{
 const q=normalizeGuideText(message.slice(0,400)),c=copy[language];
 const priceQuery=/\b(bao nhieu|prices?|cost|how much|prix|combien)\b/.test(q)||/(^|\s)giá(?=$|[\s?!,.])/iu.test(message)||(/\bgia\b/.test(q)&&!/\b(tac gia|nhiep anh gia)\b/.test(q));
 const reply=(topic:GuideTopic,text=c[topic],artworkIds:string[]=[],showPrices=false):GuideReply=>({topic,text,artworkIds,showPrices,actions:actions[topic]});
 if(!q||/^(xin chao|chao|hello|hi|bonjour|salut|cam on|thanks|merci)$/.test(q))return reply('welcome');
 if(/gui tac pham|gui anh|dang anh|upload|submit|soumettre|proposer une oeuvre|envoyer.*photo/.test(q))return reply('submit');
 if(/doanh thu|phan chia|cong tac|phi quan ly|revenue|commission|management fee|recettes|frais de gestion/.test(q))return reply('revenue');
 if(/lien he|zalo|messenger|email|dien thoai|contact|seller|nguoi ban|vendeur/.test(q))return reply('contact');
 if(/ban quyen|quyen tac gia|quang cao|copyright|rights|droit|publicitaire/.test(q)&&!priceQuery)return reply('rights');
 if(/\b(thanh toan|chuyen khoan|vietqr|tra tien|payment|pay|paiement|payer)\b/.test(q))return reply('payment');
 if(/giao hang|van chuyen|kich thuoc|kho anh|khung|shipping|delivery|size|frame|livraison|taille|cadre/.test(q))return reply('shipping');
 const generic=/^(tim anh phu hop|tim anh|goi y anh|chon anh|find photos|recommend photos|chercher une photo)$/.test(q);
 if(generic)return reply('search',artworks.length?c.search:c.loading,artworks.slice(0,3).map(art=>art.id));
 const found=findArtworks(q,artworks);
 if(priceQuery){
  const ids=found.length?found.map(art=>art.id):previous?.artworkIds.filter(id=>artworks.some(art=>art.id===id))||[];
  return ids.length?reply('pricing',c.search,ids,true):reply('pricing');
 }
 const search=/\b(tim|goi y|chon anh|anh|treo|phong canh|find|photos?|pictures?|recommend|suggest|cherch[a-z]*|oeuvres?|paysage)\b/.test(q);
 if(found.length&&(search||previous?.topic==='search'||artworks.some(art=>q.includes(normalizeGuideText(artworkCode(art.id)))||Object.values(art.titles).some(t=>normalizeGuideText(t)===q))))return reply('search',c.search,found.map(art=>art.id));
 if(/mua|dat anh|dat hang|gio hang|buy|order|cart|acheter|commander|panier/.test(q))return reply('buy');
 if(search||previous?.topic==='search'){
  if(!artworks.length)return reply('search',c.loading);
  return reply('search',c.notFound);
 }
 return reply('unknown');
}
export function guideWelcome(language:Language):GuideReply{return {topic:'welcome',text:copy[language].welcome,actions:actions.welcome,artworkIds:[]};}
