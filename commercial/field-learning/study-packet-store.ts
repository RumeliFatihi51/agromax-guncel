import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { readPilotReport } from "./water-pilot-store";
import { listIrrigationSearches,readIrrigationSearch } from "./irrigation-search-store";
import { listForecastInvestigations,readForecastInvestigation } from "./forecast-investigation-store";
import { readIrrigationFollowUps } from "./irrigation-follow-up-store";
import { prepareLedgerWindow } from "./season-ledger";
import { readSeasonLedger } from "./season-ledger-store";
import { buildStudyPacket,nodeKey,normalizeStudySelection,studyPacketMethod,verifyStudyPacket } from "./study-packet";
import type { PacketEdge,PacketNode,PacketSelection } from "./study-packet";

type Scope={org:string;field:string;geometry:string};
type Reference={id:string;kind?:string;digest?:string;source?:string;availableAt?:string;origin?:string};
type Manifest={
  recipe?:{cutoff?:string};
  sources?:Reference[];
  balance?:{sources?:Reference[];methodVersion?:string};
  vegetationRunId?:string|null;
  region?:{job?:string;id?:string|number;historyJobIds?:string[]}|null;
};
type Result={
  sourceRunId?:string|null;synthetic?:boolean;method?:string;
  water?:{measurementId?:string|null;depletionMm?:number;thresholdMm?:number}|null;
  forecast?:{future?:Reference;issuedOn?:string}|null;
  recommendation?:{title?:string;code?:string;reason?:string};
};
const date=(value:unknown)=>typeof value==="string"||value instanceof Date ? new Date(value).toISOString():null;
const recordColumns=`id,title,method,geometry,report_id as "reportId",created_at as "createdAt"`;

export async function packetOptions(tx:SqlClient,scope:Scope,reportId:string) {
  const [parent]=(await tx.query(`select id,geometry,season,issued_at as "issuedAt" from field_learning.pilot_reports
    where org_id=$1 and field_id=$2 and id=$3`,[scope.org,scope.field,reportId])).rows;
  if(!parent)throw new DomainError("PACKET_REPORT_MISSING","Temel tarla raporu bulunamadı.",404);
  const records=(await tx.query(`select ${recordColumns} from field_learning.study_packets
    where org_id=$1 and field_id=$2 and report_id=$3 order by created_at desc,id desc limit 20`,
  [scope.org,scope.field,reportId])).rows;
  const searches=await listIrrigationSearches(tx,scope,reportId);
  const investigations=await listForecastInvestigations(tx,scope,reportId);
  return {parent,records,searches,investigations};
}

export async function draftStudyPacket(tx:SqlClient,scope:Scope,raw:PacketSelection,now:string) {
  const selection=normalizeStudySelection(raw);
  const parent=await readPilotReport(tx,scope,selection.reportId);
  if(!parent)throw new DomainError("PACKET_REPORT_MISSING","Temel tarla raporu bulunamadı.",404);
  // Source scope follows the report's recorded boundary even while reading an archive.
  const geometry=String(parent.geometry),season=Number(parent.season);
  const result=parent.result as Result;
  const manifest=parent.manifest as Manifest;
  const synthetic=result.synthetic===true;
  const issuedAt=date(parent.issuedAt)!;
  const cutoff=manifest.recipe?.cutoff??issuedAt;
  const nodes:PacketNode[]=[];
  const edges:PacketEdge[]=[];
  const root=nodeKey("decision",selection.reportId);
  const tree={org:scope.org,field:scope.field,geometry};
  const push=(row:PacketNode,relation:PacketEdge["relation"],from=root)=>{
    nodes.push(row);
    edges.push({from,to:nodeKey(row.kind,row.id),relation});
  };
  nodes.push({kind:"decision",id:selection.reportId,method:result.method??null,title:result.recommendation?.title??"Tarla değerlendirmesi",
    time:issuedAt,digest:String(parent.digest),state:parent.replayVerified?"verified":"recorded",sourceOrigin:"model",
    synthetic,facts:{status:result.recommendation?.code,reason:result.recommendation?.reason,
      waterMm:result.water?.depletionMm,thresholdMm:result.water?.thresholdMm,forecastIssuedOn:result.forecast?.issuedOn}});
  const selectedSources=new Map((manifest.balance?.sources??[]).map(item=>[item.id,item]));
  if(result.forecast?.future) selectedSources.set(result.forecast.future.id,result.forecast.future);
  const measured=result.water?.measurementId;
  if(measured) selectedSources.set(measured,manifest.sources?.find(row=>row.id===measured)??{id:measured});
  const ordered=[...selectedSources.values()].slice(0,24);
  const args=[scope.org,scope.field,geometry,season,ordered.map(row=>row.id)];
  const sources=(await tx.query(`select id,kind,digest,metadata,created_at as "availableAt"
    from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and id=any($5::text[])`,args)).rows;
  const known=new Map(sources.map(row=>[row.id,row]));
  for(const ref of ordered) {
    const row=known.get(ref.id);
    const metadata=row?.metadata as {source?:string;origin?:string;observedOn?:string;measurementMethod?:string;synthetic?:boolean}|undefined;
    const time=date(row?.availableAt);
    const state=!row?"missing":ref.digest && row.digest!==ref.digest?"mismatch":
      time && Date.parse(time)>Date.parse(cutoff)?"outside_cutoff":"verified";
    push({kind:"dataset",id:ref.id,method:metadata?.measurementMethod??null,title:metadata?.source??ref.source??"Kaynak kaydı",
      time,digest:row?.digest?String(row.digest):ref.digest??null,state,sourceOrigin:metadata?.origin??ref.origin??null,
      synthetic:metadata?.synthetic??synthetic,facts:{datasetKind:row?.kind??ref.kind,observedOn:metadata?.observedOn}}, "uses");
  }
  if(result.sourceRunId) {
    const [balance]=(await tx.query(`select id,request_digest as digest,ended_at as "availableAt",state,
      manifest->>'methodVersion' as method,output #>> '{verification,decision}' as verification
      from terra_brain.jobs where org_id=$1 and field_id=$2 and geometry_version=$3 and id=$4 and kind='water_balance'`,
    [scope.org,scope.field,geometry,result.sourceRunId])).rows;
    const time=date(balance?.availableAt);
    push({kind:"water_balance",id:result.sourceRunId,method:String(balance?.method??"fao56-daily-root-zone-v1"),title:"Kök bölgesi su dengesi",
      time,digest:balance?.digest?String(balance.digest):null,state:!balance?"missing":time&&time>cutoff?"outside_cutoff":
        balance.state==="succeeded"&&balance.verification==="accepted"?"verified":"recorded",
      sourceOrigin:"model",synthetic,facts:{verification:balance?.verification}},"uses");
  }
  if(manifest.vegetationRunId) {
    const [record]=(await tx.query(`select method,digest,created_at as "availableAt",result->>'rating' as rating
      from field_learning.runs where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`,
    [scope.org,scope.field,geometry,manifest.vegetationRunId])).rows;
    const time=date(record?.availableAt);
    push({kind:"vegetation",id:manifest.vegetationRunId,method:record?.method?String(record.method):null,title:"Uydu serisiyle örtü incelemesi",
      time,digest:record?.digest?String(record.digest):null,state:!record?"missing":time&&time>cutoff?"outside_cutoff":"recorded",
      sourceOrigin:"satellite",synthetic,facts:{rating:record?.rating}},"uses");
  }
  const ids=[manifest.region?.job,...manifest.region?.historyJobIds??[]].filter((item):item is string=>!!item).slice(0,24);
  const spatial=(await tx.query(`select id,available_at as "availableAt",state,fingerprint as digest,manifest #>> '{frames,2,day}' as day,
      result->>'method' as method from field_learning.spatial_jobs where org_id=$1 and field_id=$2 and geometry=$3 and id=any($4::text[])`,
  [scope.org,scope.field,geometry,ids])).rows;
  for(const id of ids) {
    const region=spatial.find(row=>row.id===id),time=date(region?.availableAt);
    push({kind:"region",id,method:region?.method?String(region.method):null,title:"Bölge sürekliliği için raster kaydı",time,
      digest:region?.digest?String(region.digest):null,state:!region?"missing":time&&time>cutoff?"outside_cutoff":"recorded",
      sourceOrigin:"satellite",synthetic,facts:{spatialState:region?.state,day:region?.day}},"uses");
  }
  for(const id of selection.searches) {
    const item=await readIrrigationSearch(tx,tree,id,false);
    const search=item.result as {reportId?:string;input?:{horizon?:number};scan?:{truncated?:boolean}};
    if(search.reportId!==selection.reportId||!item.currentGeometry)
      throw new DomainError("PACKET_LINK_SCOPE","Seçilen takvim başka bir tahmin veya parsel sınırına ait.",422);
    push({kind:"irrigation_search",id,title:String(item.name),method:String(item.method),time:date(item.createdAt),
      digest:item.input.fingerprint,state:"verified",sourceOrigin:"simulation",synthetic:item.input.synthetic,
      facts:{horizon:search.input?.horizon,partial:search.scan?.truncated}},"context_of");
    const later=(await readIrrigationFollowUps(tx,tree,id)).reports[0];
    if(later) push({kind:"followup",id:later.id,title:"Uygulama sonrası saha karşılaştırması",method:later.method,time:date(later.cutoff),
      digest:later.digest,state:"recorded",sourceOrigin:"comparison",synthetic:later.result.status==="fixture",
      facts:{day:later.result.targetDay,mode:later.result.mode,state:later.result.status,score:later.result.score}},
      "evaluates",nodeKey("irrigation_search",id));
  }
  for(const id of selection.investigations) {
    const item=await readForecastInvestigation(tx,tree,id,false);
    if(item.manifest.input.reportId!==selection.reportId||!item.currentGeometry)
      throw new DomainError("PACKET_LINK_SCOPE","Seçilen varsayım incelemesi başka bir tahmine ait.",422);
    const study=item.result as {summary?:unknown;recommendedEvidence?:string};
    push({kind:"investigation",id,title:String(item.title),method:String(item.method),time:date(item.createdAt),
      digest:item.manifest.previewDigest,state:"verified",sourceOrigin:"simulation",synthetic:item.manifest.synthetic,
      facts:{summary:study.summary,recommendedEvidence:study.recommendedEvidence}},"context_of");
  }
  if(selection.ledger && !synthetic) {
    const window=prepareLedgerWindow(scope.field,scope.geometry,{...selection.ledger,season,geometry},now);
    const evidence=await readSeasonLedger(tx,tree,window);
    push({kind:"ledger",id:evidence.fingerprint,title:"Sezon defterinin tarihli özeti",method:evidence.method,time:null,
      digest:evidence.fingerprint,state:"recorded",sourceOrigin:"observations",synthetic:false,
      facts:{from:window.from,through:window.through,asOf:window.asOf,coverage:evidence.coverage,quality:evidence.quality,
        irrigation:evidence.budget.appliedMm,complete:evidence.complete}},"context_of");
  }
  return buildStudyPacket({field:scope.field,geometry,currentGeometry:scope.geometry===geometry,season,selection,nodes,edges,decisionCutoff:cutoff});
}

export async function saveStudyPacket(tx:SqlClient,scope:Scope,actor:string,selection:PacketSelection,title:string,checked:string,now:string) {
  const draft=await draftStudyPacket(tx,scope,selection,now);
  if(draft.digest!==checked)throw new DomainError("PACKET_SOURCE_CHANGED","Kaynak görünümü değişti. Paketi yeniden önizle.",409);
  const digest=fingerprint([draft.digest,title]);
  const [row]=(await tx.query(`insert into field_learning.study_packets(id,org_id,field_id,report_id,geometry,title,method,digest,owner_id,payload)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) on conflict(org_id,field_id,digest) do nothing
    returning id,title,method,geometry,report_id as "reportId",created_at as "createdAt"`,
  [uid(),scope.org,scope.field,selection.reportId,draft.geometry,title,studyPacketMethod,digest,actor,JSON.stringify(draft)])).rows;
  return row??(await tx.query(`select ${recordColumns} from field_learning.study_packets where org_id=$1 and field_id=$2 and digest=$3`,
    [scope.org,scope.field,digest])).rows[0];
}

export async function readStudyPacket(tx:SqlClient,scope:Scope,id:string) {
  const [row]=(await tx.query(`select ${recordColumns},digest,payload from field_learning.study_packets where org_id=$1 and field_id=$2 and id=$3`,
    [scope.org,scope.field,id])).rows;
  if(!row)throw new DomainError("PACKET_NOT_FOUND","Araştırma paketi bulunamadı.",404);
  const payload=row.payload as ReturnType<typeof buildStudyPacket>;
  if(!verifyStudyPacket(payload)||fingerprint([payload.digest,row.title])!==row.digest)
    throw new DomainError("PACKET_INTEGRITY","Araştırma paketinin özeti doğrulanamadı.",409);
  return {...row,payload:{...payload,currentGeometry:scope.geometry===row.geometry}};
}
