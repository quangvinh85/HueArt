// Inspect the bytes: mobile file pickers can omit (or mislabel) the MIME type.
// Only the File metadata is corrected; the original image bytes are never resized.
export async function uploadImageFile(file:File,maxBytes:number):Promise<File>{
 if(!file.size)throw new Error('Ảnh không có dữ liệu. Vui lòng chọn lại ảnh.');
 if(file.size>maxBytes)throw new Error('Ảnh vượt giới hạn dung lượng. Vui lòng giảm dung lượng ảnh theo giới hạn ở ô chọn ảnh rồi chọn lại.');
 const bytes=new Uint8Array(await file.slice(0,16).arrayBuffer());
 let type='';
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)type='image/jpeg';
 else if([137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value))type='image/png';
 else if(String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')type='image/webp';
 if(!type)throw new Error(/\.(heic|heif)$/i.test(file.name)||/heic|heif/i.test(file.type)?'Ảnh HEIC/HEIF chưa được hỗ trợ. Vui lòng xuất ảnh sang JPG rồi chọn lại.':'Không đọc được ảnh. Vui lòng chọn lại ảnh JPG, PNG hoặc WebP.');
 return file.type===type?file:new File([file],file.name,{type,lastModified:file.lastModified});
}
