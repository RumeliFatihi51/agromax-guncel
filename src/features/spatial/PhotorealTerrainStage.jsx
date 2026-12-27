import {useEffect,useId,useMemo,useRef,useState} from "react";
import {clippedTexture} from "./terrain-imagery";
import {terrainAttribution} from "./terrain";
import {loadStageBackdrop,terrainFrame} from "./terrain-stage-data";
import {createTerrainScene} from "./terrain-stage-renderer";
import "./photoreal-terrain.css";

const angles=[["Kuşbakışı",35,83],["İzometrik",36,46],["Alçak açı",38,27]];
const empty=[];
const measured=n=>Number(n).toLocaleString("tr-TR",{maximumFractionDigits:1});

export default function PhotorealTerrainStage({
  geometry,surface,label="Parselin üç boyutlu arazisi",skirt=false,
  layers=empty,markers=empty,connections=empty,shapes=empty,wind,drone,coldCells,atmosphere,
  azimuth,flat,cameraPose,onCamera,selected,onSelect,onInspect,describeCell,onDraw,
}){
  const id=useId(),host=useRef(null),view=useRef();
  const [status,setStatus]=useState({loading:true}),[hover,setHover]=useState(-1);
  const [unavailable,setUnavailable]=useState(false),[retry,setRetry]=useState(0),[offlinePhoto,setOfflinePhoto]=useState("");
  const boundaryKey=JSON.stringify(geometry??null);
  const model=useMemo(()=>JSON.parse(boundaryKey),[boundaryKey]);
  const frame=useMemo(()=>terrainFrame(model,surface),[model,surface]);
  const radius=Math.max(32,frame.span*.77);
  const props=useRef(null);
  props.current={layers,markers,connections,shapes,wind,drone,coldCells,atmosphere,selected,onSelect,onInspect,onDraw,onCamera};

  useEffect(()=>{
    setStatus({loading:true});setUnavailable(false);setOfflinePhoto("");setHover(-1);
    let open=true,stage;
    try{
      stage=createTerrainScene(host.current,{geometry:model,frame,radius,surface,skirt,
        onDraw:onDraw?point=>props.current.onDraw?.(point):undefined,
        onHover:value=>{setHover(value);props.current.onInspect?.(typeof value==="number"?value:null);},
        onSelect:value=>props.current.onSelect?.(value),
        onCamera:vector=>props.current.onCamera?.({id,vector}),
        onLoss:()=>setUnavailable(true),
      });
      view.current=stage;
      stage.update(props.current);
    }catch{
      setUnavailable(true);
    }
    const backdrop=loadStageBackdrop(frame,radius);
    backdrop.promise.then(assets=>{
      if(!open)return;
      if(stage)stage.backdrop(assets);
      else if(assets.aerial){
        const image=clippedTexture(assets.aerial,[-radius,-radius,radius,radius],1);
        setOfflinePhoto(image.image.toDataURL("image/jpeg",.9));image.dispose();
      }
      setStatus({...assets,loading:false});
    });
    return ()=>{
      open=false;backdrop.release();stage?.dispose();view.current=null;
    };
  },[frame,radius,model,surface,skirt,id,retry,Boolean(onDraw)]);

  useEffect(()=>{view.current?.update(props.current);},[layers,markers,connections,shapes,wind,drone,coldCells,atmosphere,selected]);
  useEffect(()=>{
    view.current?.look(azimuth??36,flat?83:46,2.35);
  },[azimuth,flat,frame,retry]);
  useEffect(()=>{
    if(cameraPose&&cameraPose.id!==id)view.current?.look(undefined,undefined,undefined,cameraPose.vector);
  },[cameraPose,id]);

  function preset(a,b) {
    view.current?.look(a,b,2.35);
    const az=a*Math.PI/180,el=b*Math.PI/180;
    onCamera?.({id,vector:[Math.sin(az)*Math.cos(el)*2.35,Math.sin(el)*2.35,-Math.cos(az)*Math.cos(el)*2.35]});
  }
  const described=typeof hover==="object"?hover.label:hover>=0?describeCell?.(hover)??"Hücre "+(hover+1):null;
  const terrain=Number.isFinite(status.terrain?.reference);
  const recorded=surface?.cells.some(cell=>cell&&Number.isFinite(cell.elevation));
  const credit=status.aerial?.preferred.options.attribution;
  const source=status.loading?"Uydu ve yükseklik kaynakları alınıyor…":
    unavailable?"WebGL kullanılamıyor":
    !status.aerial||!terrain?"Çevrimdışı kabartma":"Uydu ve arazi";
  const alt=terrain?"Mapzen DEM · "+measured(status.terrain.resolution)+" m örnekleme":
    recorded?"Kayıtlı çalışma yüzeyi":"Yükseklik verisi yok";
  return <div className="photoreal-terrain" data-scene-state={status.loading?"loading":unavailable?"unavailable":"ready"} data-cold-cells={coldCells?.length} data-scene-relief={terrain?"mapzen":recorded?"recorded":"none"} data-scene-imagery={status.aerial?.preferred.label??"none"}>
    {onSelect&&(surface||markers.length>0)&&<div className="photoreal-terrain-inspector" role="group" aria-label="Arazi inceleme kontrolleri">
      {onSelect&&surface&&<label><span>Hücreyi incele</span><select aria-label={label+" hücre seçimi"} value={selected??""} onChange={e=>onSelect(Number(e.target.value))}>
        {selected==null&&<option value="" disabled>Seç</option>}
        {surface.cells.map((cell,index)=>cell?<option key={index} value={index}>Hücre {index+1}</option>:null)}
      </select></label>}
      {onSelect&&!surface&&markers.length>0&&<label><span>İşareti incele</span><select aria-label={label+" işaret seçimi"} value={selected??""} onChange={e=>onSelect(e.target.value)}>
        <option value="" disabled>Seç</option>
        {markers.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
      </select></label>}
    </div>}
    <div className="photoreal-terrain-viewport">
      <div className="photoreal-terrain-canvas" ref={host} role="img" aria-label={label}/>
      {unavailable&&<div className="photoreal-terrain-error">
        {offlinePhoto&&<img alt="Kayıt alanının uydu görüntüsü" src={offlinePhoto}/>}
        <p>3D görünüm için WebGL gerekli.</p><button type="button" onClick={()=>setRetry(i=>i+1)}>Yeniden dene</button>
      </div>}
      <div className="photoreal-terrain-tools">
        {!unavailable&&angles.map(([title,a,b])=><button key={title} type="button" onClick={()=>preset(a,b)}>{title}</button>)}
      </div>
      <span className="photoreal-terrain-status">{source}</span>
      {described&&<output className="photoreal-terrain-point">{described}</output>}
    </div>
    <div className="photoreal-terrain-footer">
      <span>{status.aerial&&<>{status.aerial.preferred.label} · z{status.aerial.zoom} · </>}{alt}</span>
      {credit&&<small dangerouslySetInnerHTML={{__html:credit}}/>}
      {terrain&&<small dangerouslySetInnerHTML={{__html:terrainAttribution}}/>}
    </div>
  </div>;
}
