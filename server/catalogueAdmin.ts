import { ApiError } from './orders';
import { getCatalogueEntries } from './catalogue';
import {validateArtworkPrices,storedArtworkPrices} from './artworkPricing';
import {SALE_OPTIONS,priceCents} from '../src/shop/catalog';

const collections = ['imperial-echoes','perfume-river','living-traditions','poetic-monochrome'];
const text = (value:unknown,max:number) => typeof value==='string'?value.trim().slice(0,max):'';
export async function catalogueAdmin(request:Request,env:any,data?:any):Promise<Response>{
  const url=new URL(request.url);
  const entries=await getCatalogueEntries(env);
  const json=(value:unknown)=>Response.json(value,{headers:{'Cache-Control':'private, no-store'}});
  if(url.pathname==='/api/admin/catalog'&&request.method==='GET'){
    const query=(url.searchParams.get('q')||'').trim().toLocaleLowerCase();
    const state=url.searchParams.get('state')||'all';
    if(!['all','visible','hidden','trash'].includes(state))throw new ApiError(400,'Bộ lọc không hợp lệ.');
    const filtered=entries.filter(item=>(state==='trash'?item.deleted:!item.deleted&&(state==='all'||(state==='hidden'?item.hidden:!item.hidden)))&&(`${Object.values(item.artwork.titles).join(' ')} ${item.artwork.photographer||''} ${item.artwork.id}`).toLocaleLowerCase().includes(query));
    const page=Math.max(1,Math.min(100000,Number.parseInt(url.searchParams.get('page')||'1')||1));
    const pageSize=12;
    return json({canEditAllPrices:true,items:filtered.slice((page-1)*pageSize,page*pageSize),total:filtered.length,page,pageSize,stats:{total:entries.filter(x=>!x.deleted).length,visible:entries.filter(x=>!x.deleted&&!x.hidden).length,hidden:entries.filter(x=>!x.deleted&&x.hidden).length,trash:entries.filter(x=>x.deleted).length}});
  }
  const match=/^\/api\/admin\/catalog\/([a-z0-9-]{1,100})$/.exec(url.pathname);
  if(!match||!['GET','PATCH'].includes(request.method))throw new ApiError(404,'Không tìm thấy chức năng này.');
  const item=entries.find(x=>x.artwork.id===match[1]);
  if(!item)throw new ApiError(404,'Không tìm thấy tác phẩm.');
  const pricing=()=>Object.fromEntries(SALE_OPTIONS.map(({id})=>[id,priceCents(item.artwork,id)]));
  if(request.method==='GET'||data?.action==='prices'){
    // Submission prices stay in the same authoritative row used by review and
    // checkout. Static originals use their existing catalogue override record.
    const submission=item.source==='original'?null:await env.DB.prepare('SELECT version, pricing_json, admin_pricing_json FROM artwork_submissions WHERE id = ? AND status = ?').bind(item.artwork.id.slice(11),'accepted').first();
    if(item.source!=='original'&&!submission)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
    const version=submission?.version??item.version;
    if(request.method==='GET')return json({id:item.artwork.id,version,pricesCents:submission?Object.fromEntries(SALE_OPTIONS.map(({id})=>[id,priceCents({...item.artwork,pricesCents:storedArtworkPrices(submission)},id)])):pricing()});
    if(item.deleted)throw new ApiError(409,'Ảnh đang ở trong thùng rác. Khôi phục để chỉnh sửa.');
    if(data.version!==version)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
    const pricesCents=validateArtworkPrices(data.pricesCents);
    if(item.source!=='original'){
      if(!submission)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
      const saved=await env.DB.prepare('UPDATE artwork_submissions SET admin_pricing_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND status = ?').bind(JSON.stringify(pricesCents),new Date().toISOString(),item.artwork.id.slice(11),version,'accepted').run();
      if(!saved.meta.changes)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
      return json({id:item.artwork.id,version:version+1,pricesCents});
    }
  }
  if(data?.version!==item.version)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
  let metadata=item.metadata,hidden=item.hidden,deletedAt=item.deletedAt;
  if(data.action==='prices'){
    const pricesCents=validateArtworkPrices(data.pricesCents);
    metadata={...metadata,pricesCents,basePriceUSD:pricesCents['high-resolution']/100};
  }
  else if(data.action==='trash')deletedAt=new Date().toISOString();
  else if(data.action==='restore')deletedAt=null;
  else if(data.action==='save'){
    if(typeof data.hidden!=='boolean'||!collections.includes(data.collection))throw new ApiError(400,'Thông tin tác phẩm không hợp lệ.');
    const titles={vi:text(data.titles?.vi,160),en:text(data.titles?.en,160),fr:text(data.titles?.fr,160)};
    if(titles.vi.length<2)throw new ApiError(400,'Vui lòng nhập tên tác phẩm.');
    titles.en||=titles.vi;titles.fr||=titles.vi;
    const locations={vi:text(data.locations?.vi,200),en:text(data.locations?.en,200),fr:text(data.locations?.fr,200)};
    const stories={vi:text(data.stories?.vi,2000),en:text(data.stories?.en,2000),fr:text(data.stories?.fr,2000)};
    metadata={...metadata,titles,locations,stories,photographer:text(data.photographer,100),collection:data.collection};
    hidden=data.hidden;
  }else throw new ApiError(400,'Thao tác không hợp lệ.');
  const now=new Date().toISOString();
  const saved=await env.DB.prepare('INSERT INTO catalogue_overrides (artwork_id, metadata_json, hidden, deleted_at, version, updated_at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(artwork_id) DO UPDATE SET metadata_json = excluded.metadata_json, hidden = excluded.hidden, deleted_at = excluded.deleted_at, version = catalogue_overrides.version + 1, updated_at = excluded.updated_at WHERE catalogue_overrides.version = ?').bind(item.artwork.id,JSON.stringify(metadata),Number(hidden),deletedAt,now,item.version).run();
  if(!saved.meta.changes)throw new ApiError(409,'Tác phẩm đã thay đổi. Vui lòng tải lại.');
  return json(data.action==='prices'?{id:item.artwork.id,version:item.version+1,pricesCents:metadata.pricesCents}:{ok:true});
}
