class SubmissionError extends Error {}
export async function sendArtwork(data:FormData,send:typeof fetch=fetch,timeoutMs=120000):Promise<{reference:string}>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await send('/api/submissions',{method:'POST',body:data,credentials:'same-origin',signal:controller.signal});
  if(response.status===413)throw new SubmissionError('Ảnh gửi lên quá lớn. Vui lòng giảm dung lượng ảnh theo giới hạn ở ô chọn ảnh rồi gửi lại.');
  if(!response.headers.get('Content-Type')?.includes('application/json'))throw new SubmissionError('Chưa nhận được xác nhận từ máy chủ. Giữ nguyên biểu mẫu và bấm Gửi tác phẩm để thử lại.');
  const result=await response.json();
  if(!result||typeof result!=='object')throw new SubmissionError('Chưa nhận được xác nhận từ máy chủ. Giữ nguyên biểu mẫu và bấm Gửi tác phẩm để thử lại.');
  if(!response.ok)throw new SubmissionError(typeof result.error==='string'?result.error:'Chưa gửi được tác phẩm. Vui lòng thử lại.');
  if(!/^DHT-ART-[A-F0-9]{8}$/.test(result.reference))throw new SubmissionError('Chưa nhận được xác nhận từ máy chủ. Giữ nguyên biểu mẫu và bấm Gửi tác phẩm để thử lại.');
  return {reference:result.reference};
 }catch(error){
  if(error instanceof SubmissionError)throw error;
  throw new Error(controller.signal.aborted?'Gửi ảnh mất quá lâu. Giữ nguyên biểu mẫu, kiểm tra kết nối mạng rồi bấm Gửi tác phẩm để thử lại.':'Kết nối bị gián đoạn. Giữ nguyên biểu mẫu, kiểm tra kết nối mạng rồi bấm Gửi tác phẩm để thử lại.');
 }finally{clearTimeout(timer);}
}
