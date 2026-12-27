// Fixed original codes must never be renumbered when the catalogue is sorted.
const originalCodes:Readonly<Record<string,string>>=Object.freeze({
 'meridian-gate-twilight':'DHT-0001',
 'thien-mu-celestial-tower':'DHT-0002',
 'khai-dinh-gothic-mausoleum':'DHT-0003',
 'tu-duc-tranquil-pavilion':'DHT-0004',
 'minh-mang-sacred-symmetry':'DHT-0005',
 'thuy-xuan-incense-symphony':'DHT-0006',
 'trang-tien-twilight-geometry':'DHT-0007',
 'perfume-river-dragon-boat':'DHT-0008',
 'tam-giang-lagoon-twilight':'DHT-0009',
 'dien-thai-hoa-glory':'DHT-0010',
 'khai-dinh-interior-mosaic':'DHT-0011',
 'tinh-tam-lotus-dew':'DHT-0012',
});
// Submitted/admin-uploaded images use their existing DHT-ART submission reference.
export function artworkCode(id:string):string{
 if(!id)return "";
 const match=/^submission-([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.exec(id);
 const fixed=originalCodes[id];
 return match?'DHT-ART-'+match[1].toUpperCase():typeof fixed==='string'?fixed:'DHT-ID-'+id;
}
// The legacy admin API searches internal IDs, so translate the displayed code.
export function catalogueCodeQuery(query:string):string{
 const value=query.trim(),match=/^DHT-ART-([0-9a-f]{8})$/i.exec(value);
 if(match)return match[1].toLowerCase();
 const original=Object.entries(originalCodes).find(([,code])=>code===value.toUpperCase());
 return original?.[0]||(/^DHT-ID-/i.test(value)?value.slice(7):value);
}
