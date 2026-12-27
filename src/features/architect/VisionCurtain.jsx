import {useEffect,useRef,useState} from "react";

const coordinatePath=(ctx,coords,bounds,width,height)=>{
  coords.forEach((point,index)=>{
    const x=(point[0]-bounds[0])/(bounds[2]-bounds[0])*width;
    const y=(bounds[3]-point[1])/(bounds[3]-bounds[1])*height;
    if(index)ctx.lineTo(x,y);else ctx.moveTo(x,y);
  });
  ctx.closePath();
};
export default function VisionCurtain({image,features,position,onPosition}){
  const canvas=useRef(null);
  useEffect(()=>{
    if(!image?.bitmap||!canvas.current)return;
    const {bitmap,bounds}=image;
    const node=canvas.current,context=node.getContext("2d");
    const ratio=Math.min(1,920/Math.max(bitmap.width,bitmap.height));
    node.width=Math.max(1,Math.round(bitmap.width*ratio));
    node.height=Math.max(1,Math.round(bitmap.height*ratio));
    const {width,height}=node;
    context.drawImage(bitmap,0,0,width,height);
    context.save();context.beginPath();context.rect(0,0,width*position/100,height);context.clip();
    context.strokeStyle="#ffb15f";context.fillStyle="#e77f3670";context.lineWidth=2;
    for(const feature of features){
      const g=feature.geometry;
      if(!g)continue;
      const polygons=g.type==="Polygon"?[g.coordinates]:g.type==="MultiPolygon"?g.coordinates:[];
      for(const rings of polygons){
        context.beginPath();rings.forEach(ring=>coordinatePath(context,ring,bounds,width,height));context.fill("evenodd");context.stroke();
      }
    }
    context.restore();
    context.strokeStyle="#fff";context.lineWidth=2;context.beginPath();context.moveTo(width*position/100,0);context.lineTo(width*position/100,height);context.stroke();
  },[image,features,position]);
  return <figure className="la-vision-curtain"><figcaption>Orijinal görüntü / tespit konturu · {features.length} görünür bölge</figcaption><canvas ref={canvas} aria-label="Orijinal görüntü ile kaydedilmiş bulgu sınırları" onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);const r=event.currentTarget.getBoundingClientRect();onPosition(Math.max(0,Math.min(100,(event.clientX-r.left)/r.width*100)));}} onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId)){const r=event.currentTarget.getBoundingClientRect();onPosition(Math.max(0,Math.min(100,(event.clientX-r.left)/r.width*100)));}}}/><label>Karşılaştırma perdesi<input type="range" min="0" max="100" value={position} aria-label="Görüntü bulgu perdesi" onChange={event=>onPosition(+event.target.value)}/></label></figure>;
}
