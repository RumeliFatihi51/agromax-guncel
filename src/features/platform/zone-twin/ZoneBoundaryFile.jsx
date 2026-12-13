import { useState } from "react";
import { Download, FileUp, ShieldCheck } from "lucide-react";
import { downloadFile,format } from "./presentation";

export function BoundaryDownload({boundary}) {
  function exportBoundary() {
    const feature={type:"Feature",geometry:boundary.shape,properties:{
      id:boundary.zone,boundary:boundary.id,version:boundary.version,name:boundary.name,
      area_m2:boundary.areaM2,field_revision:boundary.fieldRevision,origin:boundary.origin.type,
    }};
    downloadFile("agromax-bolge-"+boundary.zone.slice(0,7)+"-v"+boundary.version+".geojson",feature,"application/geo+json");
  }
  return <button type="button" className="text-button" onClick={exportBoundary}><Download size={16}/> Sınırı GeoJSON olarak indir</button>;
}

export default function ZoneBoundaryFile({ onRead,busy }) {
  const [error,setError]=useState("");
  const [filename,setFilename]=useState("");
  async function open(event) {
    setError("");setFilename("");
    const file=event.target.files?.[0];
    if(!file)return;
    try {
      if(file.size>96000)throw new Error("96 KB veya daha küçük bir GeoJSON dosyası seç.");
      const text=await file.text();
      const response=await onRead({type:"geojson",filename:file.name,text});
      if(response)setFilename(file.name);
    } catch(error) {setError(error.message);}
  }
  return <div className="zone-boundary-file">
    <label><FileUp size={16}/> GeoJSON sınır dosyası<input type="file" accept=".geojson,.json,application/geo+json,application/json"
      onChange={open} disabled={busy}/></label>
    <small>WGS84 boylam ve enlem. Tek veya çok parçalı alan sınırı yüklenebilir.</small>
    {filename&&<p role="status">{filename} haritada önizlendi.</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

export function BoundaryPreflight({preview}) {
  if(!preview)return null;
  return <div className="zone-preflight">
    <ShieldCheck size={17}/>
    <div>
      <strong>Sınır güncel parsel içinde</strong>
      <p>{format(preview.areaM2/1000,2)} da · Parselin %{format(preview.parcelShare*100,2)}’si</p>
      <p>Kaydedilirse etkin bölgeler parselin %{format(preview.coverageAfter*100,2)}’sini kapsar.</p>
    </div>
  </div>;
}
