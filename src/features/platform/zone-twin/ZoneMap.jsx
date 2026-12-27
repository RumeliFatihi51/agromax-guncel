import { useMemo, useRef, useState } from "react";
import { Crosshair, MapPin, Undo2 } from "lucide-react";
import { project, unproject } from "../../../../shared/spatial.js";
import PhotorealTerrainStage from "../../spatial/PhotorealTerrainStage";
import { format } from "./presentation";

const canvas = { width: 720, height: 435, margin: 34 };
const envelopes = shape => shape?.type === "Polygon" ? [shape.coordinates] : shape?.coordinates ?? [];
const colors = ["#71c6a3", "#efbe67", "#79c9e0", "#d7a5cf", "#bacc89", "#fa987f"];

function viewFor(geometry,archive) {
  const vertices = [...envelopes(geometry),...envelopes(archive)].flat(2).map(project);
  const xs = vertices.map(row => row[0]), ys = vertices.map(row => row[1]);
  const west = Math.min(...xs), east = Math.max(...xs), south = Math.min(...ys), north = Math.max(...ys);
  const scale = Math.min(
    (canvas.width - 2 * canvas.margin) / Math.max(east - west, 1),
    (canvas.height - 2 * canvas.margin) / Math.max(north - south, 1),
  );
  const x0 = (canvas.width - (east - west) * scale) / 2;
  const y0 = (canvas.height - (north - south) * scale) / 2;
  return {
    xy(position) {
      const [x,y] = project(position);
      return [x0 + (x - west) * scale, y0 + (north - y) * scale];
    },
    lngLat([x,y]) {
      return unproject([west + (x - x0) / scale, north - (y - y0) / scale]).map(value => Number(value.toFixed(8)));
    },
    scale,
  };
}

const vertexPath = points => points.map(([x,y], i) => (i === 0 ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2)).join(" ");
function shapePath(shape, projection) {
  return envelopes(shape).flatMap(part => part.map(ring => vertexPath(ring.map(projection.xy)) + "Z")).join(" ");
}

function coordinates(event, svg) {
  const transform = svg.getScreenCTM();
  if (!transform) return null;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
  return [point.x, point.y];
}

function CompassRose() {
  return <g className="zone-map-compass" transform="translate(678 52)" aria-hidden="true">
    <text y="-10">K</text><path d="M0 0 -7 22 0 18 7 22Z"/>
    <path className="zone-map-compass-axis" d="M0 18v15 M-11 27h22"/>
  </g>;
}

function ScaleBar({ scale, latitude }) {
  const groundScale = Math.cos(latitude * Math.PI / 180) / scale;
  const distance = [1,2,5,10,20,50,100,200,500,1000,2000,5000].findLast(value => value / groundScale < 115) ?? 1;
  const width = distance / groundScale;
  return <g className="zone-map-scale" transform="translate(35 400)" aria-hidden="true">
    <path d={`M0 0v5h${width}V0`}/>
    <text x={width / 2} y={-7}>{format(distance)} m</text>
  </g>;
}

export default function ZoneMap({
  field, zones, selected, selectedBoundary, fieldRevision, points, preview, onPoint, pin, onSelect, allowDrawing, onUndo, mode,
}) {
  const svg = useRef(null);
  const [keyboard, setKeyboard] = useState([canvas.width / 2, canvas.height / 2]);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [terrainVisible,setTerrainVisible]=useState(true);
  const archive=selectedBoundary?.fieldRevision!==fieldRevision?selectedBoundary?.shape:null;
  const view = useMemo(() => field ? viewFor(field,archive) : null, [field,archive]);
  if (!view) return null;
  const picking = mode === "pin";
  const adding = allowDrawing && mode === "draw";
  const active = adding || picking;
  function add(point) {
    if (active && point.every(Number.isFinite)) onPoint(view.lngLat(point));
  }
  function handleKey(event) {
    if (!active || event.target !== event.currentTarget) return;
    const directions = { ArrowUp: [0,-1],ArrowDown: [0,1],ArrowLeft: [-1,0],ArrowRight: [1,0] };
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      add(keyboard);
    } else if (directions[event.key]) {
      event.preventDefault();
      const move = event.shiftKey ? 32 : 8;
      setKeyboard(previous => previous.map((value, i) =>
        Math.max(5, Math.min(i ? canvas.height - 5 : canvas.width - 5, value + directions[event.key][i] * move))));
      setShowKeyboard(true);
    }
  }
  const fieldPath = shapePath(field,view);
  const draft = points.map(view.xy);
  const latitude = envelopes(field)[0]?.[0]?.[0]?.[1] ?? 0;
  const shapes=zones.flatMap((zone,index)=>{
    const isSelected=zone.zone===selected,shape=isSelected&&selectedBoundary?selectedBoundary.shape:zone.shape;
    return shape&&(zone.state==="active"&&zone.fieldRevision===fieldRevision||isSelected)?[{geometry:shape,color:colors[index%colors.length]}]:[];
  });
  return <div className="zone-map">
    <div className="zone-map-view-switch"><span>Parsel inceleme ve çizim</span><button type="button" className="secondary" aria-pressed={terrainVisible} onClick={()=>setTerrainVisible(value=>!value)}>{terrainVisible?"3D incelemeyi kapat":"3D incelemeyi aç"}</button></div>
    {terrainVisible&&!active&&<div className="zone-map-terrain"><PhotorealTerrainStage geometry={field} label="Bölge sınırlarının gerçek uydu arazisi" shapes={shapes} markers={pin?[{key:"measurement",point:pin,label:"Ölçüm noktası",kind:"sensor"}]:[]}/><small>Uydu ve arazi incelemesi · Sınır ve ölçüm düzenlemeleri aşağıdaki çizim haritasında yapılır.</small></div>}

    <svg ref={svg} viewBox={`0 0 ${canvas.width} ${canvas.height}`}
      className={active ? "is-picking" : ""}
      role="group"
      aria-label={adding ? "Bölge sınırı çizim haritası" : picking ? "Ölçüm noktası seçme haritası" : "Bölge sınırları haritası"}
      tabIndex={active ? 0 : undefined}
      onFocus={event => { if (event.target === event.currentTarget) setShowKeyboard(true); }}
      onBlur={() => setShowKeyboard(false)}
      onKeyDown={handleKey}
      onClick={event => { const point = coordinates(event,svg.current); if (point) add(point); }}>
      <path className="zone-map-field" d={fieldPath} fillRule="evenodd"/>
      {zones.map((zone,i) => {
        const isSelected = zone.zone === selected;
        const shape = isSelected && selectedBoundary ? selectedBoundary.shape : zone.shape;
        const visible = zone.state === "active" && zone.fieldRevision === fieldRevision || isSelected;
        if (!visible) return null;
        return <path key={zone.zone} d={shapePath(shape,view)} fillRule="evenodd"
          role={active ? undefined : "button"} tabIndex={active ? undefined : 0}
          aria-label={active ? undefined : zone.name + " bölgesini aç"} aria-pressed={active ? undefined : isSelected}
          className={"zone-map-region" + (isSelected ? " is-selected" : "")}
          style={{"--zone-color": colors[i % colors.length]}}
          onClick={event => { if (!active) { event.stopPropagation(); onSelect(zone.zone); } }}
          onKeyDown={event => { if (!active && ["Enter"," "].includes(event.key)) { event.preventDefault(); onSelect(zone.zone); } }}/>;
      })}
      {preview&&<path className="zone-map-preview" aria-hidden="true" fillRule="evenodd" d={shapePath(preview,view)}/>}
      {draft.length>0 && <g className="zone-map-draft" aria-hidden="true">
        {draft.length>1&&<path d={vertexPath(draft)+(draft.length>=3?"Z":"")}/>}
        {draft.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={4}/>)}
      </g>}
      {pin&&<g className="zone-map-pin" aria-hidden="true" transform={`translate(${view.xy(pin).join(" ")})`}>
        <circle r="8"/><circle r="3"/>
      </g>}
      {active&&showKeyboard&&<path className="zone-map-cursor" aria-hidden="true"
        d={`M${keyboard[0]-7},${keyboard[1]}h14M${keyboard[0]},${keyboard[1]-7}v14`}/>}
      <CompassRose/>
      <ScaleBar scale={view.scale} latitude={latitude}/>
    </svg>
    {active&&<div className="zone-map-instruction">
      {adding?<><Crosshair size={16}/><span>Sınır köşelerine sırayla tıkla. Klavyede ok tuşları ve Enter kullanılabilir.</span>
        <button className="text-button" type="button" disabled={!points.length} onClick={onUndo}><Undo2 size={14}/> Son köşeyi geri al</button></>
      :<><MapPin size={16}/><span>Ölçümün alındığı noktayı haritada seç.</span></>}
    </div>}
  </div>;
}
