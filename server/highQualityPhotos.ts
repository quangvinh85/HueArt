import sharp from 'sharp';
import sprite from './watermark-sprite.json';

export const PHOTO_PREVIEW_SIZES=[960,1920] as const;
const pixels=new Uint8Array(sprite.width*sprite.height*4);let at=0;
for(const [length,value]of sprite.runs){for(let n=0;n<length;n++,at++){pixels[at*4]=pixels[at*4+1]=pixels[at*4+2]=255;pixels[at*4+3]=value;}}
// Decode the private source, resize with Lanczos, bake in the existing brand
// watermark and encode each public derivative once. No original metadata leaves.
export async function highQualityPhotos(source:Uint8Array){
 const image=sharp(source,{limitInputPixels:40000000,sequentialRead:true}).rotate().flatten({background:'#ffffff'}).toColourspace('srgb').timeout({seconds:8});
 const meta=await image.metadata();if(!meta.width||!meta.height||!['jpeg','png','webp'].includes(meta.format||''))throw new Error('Unsupported original image');
 const results=[];
 for(const size of PHOTO_PREVIEW_SIZES){
  const resized=await image.clone().resize(size,size,{fit:'inside',withoutEnlargement:true,kernel:'lanczos3'}).raw().toBuffer({resolveWithObject:true});
  const {width,height,channels}=resized.info;
  const markWidth=Math.max(1,Math.min(width,Math.round(Math.max(64,width*.25))));
  const mark=await sharp(pixels,{raw:{width:sprite.width,height:sprite.height,channels:4}}).resize({width:markWidth,height:Math.max(1,Math.min(height,Math.round(markWidth/2))),fit:'inside'}).png().toBuffer({resolveWithObject:true});
  const overlays=[.25,.75].flatMap(x=>[.25,.75].map(y=>({input:mark.data,left:Math.max(0,Math.min(width-mark.info.width,Math.round(width*x-mark.info.width/2))),top:Math.max(0,Math.min(height-mark.info.height,Math.round(height*y-mark.info.height/2)))})));
  const bytes=await sharp(resized.data,{raw:{width,height,channels:channels as 3|4}}).composite(overlays.filter(o=>mark.info.height<=height)).jpeg({quality:90,chromaSubsampling:'4:4:4',mozjpeg:true}).toBuffer();
  if(bytes.length>3*1024*1024)throw new Error('Preview exceeds bounded size');
  results.push({size,width,height,bytes:new Uint8Array(bytes)});
 }
 return results;
}
