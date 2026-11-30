import jpeg from 'jpeg-js';
import {ApiError} from './orders';
import {readMultipart,jpegSize} from './media';
// Older saved 16:9 banners keep their original bytes in storage. Public reads
// crop the same vertical focal point as the storefront to the current standard.
export function normalizeSavedBanner(bytes:Uint8Array,thumb=false):Uint8Array{
 const width=thumb?320:1600,height=thumb?100:500,size=jpegSize(bytes);
 if(size?.width===width&&size.height===height)return bytes;
 if(size?.width!==width||size.height!==(thumb?180:900))throw new Error('Unsupported saved banner size');
 const decoded=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:1.5,maxMemoryUsageInMB:48});
 const y=Math.round((decoded.height-height)*.48),data=decoded.data.slice(y*width*4,(y+height)*width*4);
 let result=new Uint8Array(jpeg.encode({width,height,data},82).data);
 for(const quality of [74,66,58,50,42,34]){if(result.length<=500*1024)break;result=new Uint8Array(jpeg.encode({width,height,data},quality).data);}
 if(result.length>500*1024)throw new Error('Normalized banner too large');
 return result;
}
export async function prepareBanner(request:Request){
  const form=await readMultipart(request,2*1048576+16384),image=form.get('image'),name=form.get('name');
  if(!(image instanceof File)||image.type!=='image/jpeg'||!image.size||image.size>2*1048576)throw new ApiError(400,'Ảnh nền sau khi cắt phải là JPG, tối đa 2 MB.');
  if(typeof name!=='string'||!name.trim()||name.length>100)throw new ApiError(400,'Tên ảnh nền tối đa 100 ký tự.');
  const bytes=new Uint8Array(await image.arrayBuffer()),size=jpegSize(bytes);
  if(size?.width!==1600||size.height!==500)throw new ApiError(400,'Ảnh nền phải có kích thước 1600 × 500 px (16:5).');
  let decoded;
  try{decoded=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:1.5,maxMemoryUsageInMB:48});}catch{throw new ApiError(400,'Không giải mã được ảnh nền.');}
  if(decoded.width!==1600||decoded.height!==500)throw new ApiError(400,'Kích thước ảnh nền không hợp lệ.');
  // Re-encode to remove metadata and reject malformed image payloads.
  let full=new Uint8Array(jpeg.encode(decoded,82).data);
  for(const quality of [74,66,58,50,42,34]){if(full.length<=500*1024)break;full=new Uint8Array(jpeg.encode(decoded,quality).data);}
  if(full.length>500*1024)throw new ApiError(400,'Ảnh quá nhiều chi tiết để nén dưới 500 KB. Vui lòng chọn ảnh khác.');
  const small=new Uint8Array(320*100*4);
  for(let y=0;y<100;y++)for(let x=0;x<320;x++){const p=((y*5)*1600+x*5)*4;small.set(decoded.data.subarray(p,p+4),(y*320+x)*4);}
  const thumb=new Uint8Array(jpeg.encode({width:320,height:100,data:small},70).data);
  return {name:name.trim(),full,thumb};
}
