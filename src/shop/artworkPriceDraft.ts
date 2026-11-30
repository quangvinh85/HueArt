import {SALE_OPTIONS,type SaleOptionId} from './catalog.ts';

export type ArtworkPriceDraft=Record<SaleOptionId,string>;

export function parseArtworkPriceDraft(draft:ArtworkPriceDraft):Record<SaleOptionId,number>|null{
 const prices={} as Record<SaleOptionId,number>;
 for(const {id} of SALE_OPTIONS){
  const value=draft[id].trim();
  if(!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value))return null;
  const cents=Math.round(Number(value)*100);
  if(cents<1||cents>1000000)return null;
  prices[id]=cents;
 }
 return prices;
}
