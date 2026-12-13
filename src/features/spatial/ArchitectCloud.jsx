import { useEffect,useRef,useState } from "react";
import { X } from "lucide-react";
import { Viewer,Color,Cartesian3,HeadingPitchRange,Math as CMath,buildModuleUrl,
  PointPrimitiveCollection,ScreenSpaceEventHandler,ScreenSpaceEventType } from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { lasMaxBytes,readParcelLas } from "../../../shared/architect-las";

export default function ArchitectCloud({field,frame,onClose}) {
  const target=useRef(null),dialog=useRef(null), alive=useRef(false),workerRef=useRef(null);
  const [data,setData]=useState(null),[reading,setReading]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{
    alive.current=true;
    const focus=document.activeElement;
    dialog.current.showModal();
    return ()=>{alive.current=false;workerRef.current?.terminate();focus?.focus?.();};
  },[]);
  useEffect(()=>{
    if(!data) return;
    let viewer, pointer;
    try {
      buildModuleUrl.setBaseUrl("/cesium/");
      viewer=new Viewer(target.current,{globe:false,baseLayer:false,geocoder:false,animation:false,timeline:false,
        baseLayerPicker:false,homeButton:false,sceneModePicker:false,navigationHelpButton:false,fullscreenButton:false,
        infoBox:false,selectionIndicator:false,requestRenderMode:true});
      viewer.scene.backgroundColor=Color.fromCssColorString("#142e29");
      if(viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show=false;
      if(viewer.scene.skyBox) viewer.scene.skyBox.show=false;
      viewer.resolutionScale=Math.min(1,1.6/window.devicePixelRatio);
      const collection=viewer.scene.primitives.add(new PointPrimitiveCollection());
      for(const point of data.points) {
        const factor=(point.height-data.min)/Math.max(1,data.max-data.min);
        collection.add({id:point,position:Cartesian3.fromDegrees(...point.coordinate,point.height),pixelSize:2.8,
          color:point.color?Color.fromBytes(...point.color):Color.lerp(Color.fromCssColorString("#59a7a0"),Color.fromCssColorString("#edcc84"),factor,new Color())});
      }
      viewer.camera.lookAt(Cartesian3.fromDegrees(data.points[0].coordinate[0],data.points[0].coordinate[1],(data.min+data.max)/2),
        new HeadingPitchRange(0,CMath.toRadians(-47),Math.max(50,frame.span*1.5)));
      pointer=new ScreenSpaceEventHandler(viewer.scene.canvas);
      pointer.setInputAction(({position})=>setReading(viewer.scene.pick(position)?.id??null),ScreenSpaceEventType.LEFT_CLICK);
      viewer.scene.requestRender();
    } catch {setError("Nokta bulutu için gerekli 3D görünüm açılamadı.");}
    return ()=>{if(pointer&&!pointer.isDestroyed())pointer.destroy();if(viewer&&!viewer.isDestroyed())viewer.destroy();};
  },[data,frame.span]);
  async function load(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const file=form.get("cloud");
    setError("");
    const compressed=file?.name.toLowerCase().endsWith(".laz");
    const limit=compressed?220*1024*1024:lasMaxBytes;
    if(!file?.size||file.size>limit) {setError("En fazla 72 MiB LAS veya 220 MiB LAZ dosyası seç.");return;}
    setBusy(true);
    try {
      const buffer=await file.arrayBuffer();
      if(!alive.current)return;
      const epsg=Number(form.get("epsg"));
      const parsed=compressed?await new Promise((resolve,reject)=>{
        const worker=new Worker(new URL("./laz.worker.js",import.meta.url),{type:"module"});
        workerRef.current=worker;
        const close=()=>{worker.terminate();workerRef.current=null;};
        worker.onmessage=({data:reply})=>{close();if(reply.error)reject(new Error(reply.error));else resolve(reply.data);};
        worker.onerror=()=>{close();reject(new Error("Yerel LAZ çözücü yüklenemedi."));};
        worker.postMessage({buffer,epsg,geometry:field.geometry},[buffer]);
      }):readParcelLas(buffer,epsg,field.geometry);
      if(alive.current){setData({...parsed,name:file.name});setReading(null);}
    } catch(reason) {if(alive.current)setError(reason.message);}
    finally{if(alive.current)setBusy(false);}
  }
  return <dialog ref={dialog} className="architect-cloud" onCancel={event=>{event.preventDefault();onClose();}}>
    <header><div><small>{field.name}</small><h2>Drone nokta bulutu</h2></div><button type="button" aria-label="Nokta bulutunu kapat" onClick={onClose}><X size={21}/></button></header>
    <form onSubmit={load}>
      <label>Yerel LAS dosyası veya LAZ<input name="cloud" type="file" accept=".las,.laz" required/></label>
      <label>Yatay EPSG<input name="epsg" type="number" min="1" max="99999" placeholder="Örn. 32635" required/></label>
      <label className="cloud-check"><input type="checkbox" required/> Dosyada Z biriminin metre ve yüksekliğin WGS84 elipsoidine göre olduğunu doğruladım.</label>
      <button disabled={busy}>{busy?"Okunuyor…":"Parsele kırp ve aç"}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {data&&<p>{data.name} · EPSG:{data.epsg} · {data.points.length.toLocaleString("tr-TR")} gösterilen nokta · {data.count.toLocaleString("tr-TR")} kaynak nokta
      {data.step>1?" · Sistematik örnekleme":""}</p>}
    {reading&&<p>{reading.coordinate.map(n=>n.toFixed(6)).join(" / ")} · {reading.height.toFixed(2)} m · Elipsoit yüksekliği</p>}
    <div className="architect-cloud-canvas" ref={target} hidden={!data}/>
  </dialog>;
}
