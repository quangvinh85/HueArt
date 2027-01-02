export type ImageView = 'thumb'|'card'|'detail'|'hero'|'zoom';
function source(src:string){
 const image=/^\/images\/preview-(?:v2|v3)\/([a-z0-9-]+)-(?:160|480|960|1920)\.jpg$/.exec(src);
 const upload=/^(\/api\/catalog\/[0-9a-f-]{36}\/preview)(?:\?.*)?$/.exec(src);
 return {image,upload};
}
// Preview labels describe the LONG EDGE, not pixel width. In particular, a
// portrait's 960 variant is narrower than 960px: declaring it "960w" made the
// browser select an undersized source and stretch it on Retina displays.
export function imagePreview(src:string,view:ImageView='card',_vercel?:boolean){
 const {image,upload}=source(src);if(!image&&!upload)return {src};
 const size=view==='thumb'?480:view==='card'?960:1920;
 return {src:image?(view==='thumb'?`/images/preview-v2/${image[1]}-480.jpg`:`/images/preview-v3/${image[1]}-${size}.jpg`):`${upload![1]}?w=${size}${view==='thumb'?'':'&quality=high'}`};
}
export function imagePreviewFallback(src:string,view:ImageView='card'){
 const {image,upload}=source(src),size=view==='thumb'?480:960;
 return {src:image?`/images/preview-v2/${image[1]}-${size}.jpg`:upload?`${upload[1]}?w=${size}`:src};
}
