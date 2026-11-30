import type {Artwork} from '../types';
import type {Language} from '../i18n/translations';
export function matchesArtworkSearch(art:Artwork,query:string,language:Language){
 const normalize=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().replace(/\s+/g,' ').trim();
 return normalize(`${art.titles[language]} ${art.locations[language]} ${art.photographer||''}`).includes(normalize(query));
}
