export function bannerCrop(width:number,height:number,zoom:number,x:number,y:number){
 const scale=Math.max(1600/width,900/height)*Math.max(1,Math.min(3,zoom));
 const cropWidth=1600/scale,cropHeight=900/scale;
 return {x:(width-cropWidth)*Math.max(0,Math.min(1,x)),y:(height-cropHeight)*Math.max(0,Math.min(1,y)),width:cropWidth,height:cropHeight};
}
