import { useEffect, useState } from "react";
import { ArrowUpRight, ClipboardList, LocateFixed, RefreshCw } from "lucide-react";
import { api } from "../../../api";
import { format, localDate } from "../zone-twin/presentation";
import "./reason-board.css";

const states={
  conflict:{label:"Çelişkiyi çöz",tone:"urgent",phase:"reason",detail:"Saha bulguları farklı yönlerde."},
  check_open:{label:"Açık saha kontrolü",tone:"pending",phase:"reason",detail:"Kontrol sonucunu bölgeye bağla."},
  refresh:{label:"Güncelle",tone:"pending",phase:"reason",detail:"Kesim tarihi veya kaynak sürümü değişti."},
  inspect:{label:"Sahada incele",tone:"next",phase:"reason",detail:"Önerilen ölçüm ve gerekçeyi aç."},
  compare:{label:"Karşılaştırmaya aday",tone:"good",phase:"reason",detail:"Kanıt şartlarından geçen bölgeyi incele."},
  evaluate:{label:"Neden analizi gerekli",tone:"next",phase:"reason",detail:"İlk incelemeyi oluştur."},
  water:{label:"Su durumu gerekli",tone:"quiet",phase:"water",detail:"Bölgenin ilk su hesabını kaydet."},
  setup:{label:"Bölge sezonu gerekli",tone:"quiet",phase:"water",detail:"Sezonu bu sınırda aç."},
  outside_profile:{label:"Pilot ürün kapsamı dışında",tone:"quiet",phase:"reason",detail:"Kayıtlı bölge ve önceki incelemeler açılabilir."},
};
const filters=[
  ["all","Tümü"],
  ["open","Açık kontroller"],
  ["attention","Öncelikli"],
  ["refresh","Güncellenecek"],
  ["prepare","Kurulum"],
];

function matches(row,filter) {
  if(filter==="all")return true;
  if(filter==="open")return row.openChecks>0||row.overdueChecks>0;
  if(filter==="attention")return ["conflict","inspect","check_open"].includes(row.state);
  if(filter==="refresh")return row.state==="refresh";
  return ["setup","water","evaluate","outside_profile"].includes(row.state);
}

export default function ReasonBoard({ endpoint, revision, selected, geometryRevision, onSelect }) {
  const [open,setOpen]=useState(false);
  const [report,setReport]=useState(null);
  const [filter,setFilter]=useState("all");
  const [refresh,setRefresh]=useState(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setPending(true);setError("");
    api(endpoint+"/reasoning-board",undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted){setReport(value);setPending(false);}
    }).catch(error=>{
      if(!controller.signal.aborted){setError(error.message);setPending(false);}
    });
    return ()=>controller.abort();
  },[open,endpoint,geometryRevision,revision,refresh]);
  const board=report?.board?.fieldRevision===geometryRevision?report.board:null;
  const rows=board?.rows??[];
  const visible=rows.filter(row=>matches(row,filter));
  return <details className="reason-board" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><ClipboardList size={20}/><span><strong>Parselin saha kontrol sırası</strong><small>Bölgeler arasında sıradaki işi seç.</small></span></summary>
    {open&&<div className="reason-board-body">
      {pending&&<p role="status">Bölgelerin inceleme durumu alınıyor…</p>}
      {error&&<div className="reason-board-error" role="alert">{error}
        <button type="button" onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={15}/> Tekrar dene</button>
      </div>}
      {board&&<>
        <header>
          <div><strong>{board.rows.length} bölge</strong><span>{format(board.activeAreaM2/1000,2)} da kayıtlı alan</span></div>
          <div><strong>{board.openChecks} açık kontrol</strong><span>{board.overdueChecks} süresi dolan kayıt</span></div>
          <div><strong>{board.buckets.find(row=>row.state==="conflict")?.count??0} çelişkili bölge</strong><span>{localDate(board.today)}</span></div>
        </header>
        {rows.length>0&&<div className="reason-board-filters" role="group" aria-label="Bölge durumuna göre süz">
          {filters.map(([key,title])=><button key={key} type="button" aria-pressed={filter===key} onClick={()=>setFilter(key)}>
            {title} <span>{rows.filter(row=>matches(row,key)).length}</span>
          </button>)}
        </div>}
        {visible.length?<ul>{visible.map(row=>{
          const state=states[row.state];
          const next=row.protocol?report.protocols[row.protocol]?.title:null;
          return <li key={row.zone} data-selected={row.zone===selected}>
            <div><strong>{row.name}</strong><span>{format(row.areaM2/1000,2)} da · Sınır v{row.version}
              {row.sowing&&" · "+localDate(row.sowing)+" ekimi"}</span></div>
            <div><span className="reason-board-chip" data-tone={state.tone}>{state.label}</span>
              <span>{next??state.detail}{row.openChecks>1&&" · "+row.openChecks+" kontrol"}</span>
              {row.overdueChecks>0&&<small>{row.overdueChecks} süresi dolan saha kontrolü</small>}</div>
            <div className="reason-board-actions">
              {row.point&&<button type="button" title="Açık kontrolün noktasını göster"
                onClick={()=>onSelect(row,state.phase,row.point)}><LocateFixed size={16}/> Nokta</button>}
              <button type="button" onClick={()=>onSelect(row,state.phase)}>{row.name} kaydını aç <ArrowUpRight size={15}/></button>
            </div>
          </li>;
        })}</ul>:<p>{rows.length?"Bu filtreye uyan bölge yok.":"İlk çalışma bölgesini haritada kaydettiğinde burada görünecek."}</p>}
      </>}
    </div>}
  </details>;
}
