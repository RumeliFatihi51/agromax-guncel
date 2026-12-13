
import { z } from "zod";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { arms, rounds, studySample, type Recorded, type Sample, type StudyInput } from "./contracts";
import { activeVersions } from "./experiment";

export const sampleHeader = ["area","phase","date","longitude","latitude","depth_cm","technique","device","reading_pct"];
const sampleKey = (arm:string,round:string) => arm+"/"+round;

function numberCell(value:string|undefined) {
  return /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value??"") ? Number(value) : NaN;
}

type Draft = {
  rows:number[];
  input:Sample;
};

const formatError = (message:string) => new DomainError("FIELD_STUDY_CSV_FORMAT",message,422);

export function inspectSampleCsv(
  csv:string,
  protocol:StudyInput,
  snapshots:Recorded<Sample>[],
) {
  if(Buffer.byteLength(csv)>32_000)throw formatError("Ölçüm dosyası 32 KB sınırını aşıyor.");
  const [header,...body]=csv.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const delimiter=header?.includes(";")?";":",";
  if(header?.split(delimiter).map(cell=>cell.trim()).join(",")!==sampleHeader.join(","))
    throw formatError("Dosya sütunları saha ölçümü şablonuyla eşleşmiyor.");
  if(!body.length||body.length>32)throw formatError("Ölçüm dosyası 1–32 satır içermeli.");
  const problems:{rows:number[];code:string;cell?:string}[]=[];
  const draftGroups=new Map<string,{lines:number[];day:string;position:[number,number];depth:number;technique:string;device:string;values:number[]}>();
  for(const [index,line] of body.entries()){
    const lineNumber=index+2;
    const cells=line.split(delimiter).map(item=>item.trim());
    if(cells.length!==sampleHeader.length){
      problems.push({rows:[lineNumber],code:"column_count"});
      continue;
    }
    const [arm,round,day,lon,lat,depth,technique,device,value]=cells;
    const position:[number,number]=[numberCell(lon),numberCell(lat)];
    const layers=numberCell(depth);
    const reading=numberCell(value);
    const cell=sampleKey(arm!,round!);
    const row = z.object({
      arm:z.enum(arms),round:z.enum(rounds),day:z.iso.date(),
      position:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]),
      depth:z.number().int().min(5).max(200),
      technique:z.enum(["calibrated_probe","laboratory_gravimetric_converted"]),
      device:z.string().min(2).max(120),reading:z.number().min(0).max(100),
    }).safeParse({arm,round,day,position,depth:layers,technique,device,reading});
    if(!row.success){
      problems.push({rows:[lineNumber],code:"invalid_column",cell:String(row.error.issues[0]?.path[0]??"")});
      continue;
    }
    const prior=draftGroups.get(cell);
    if(prior && fingerprint([prior.day,prior.position,prior.depth,prior.technique,prior.device])!==
      fingerprint([day,position,layers,technique,device])) {
      problems.push({rows:[...prior.lines,lineNumber],code:"conflicting_group"});
      continue;
    }
    const group=prior??{lines:[],day:day!,position,depth:layers,technique:technique!,device:device!,values:[]};
    group.lines.push(lineNumber);
    group.values.push(reading);
    draftGroups.set(cell,group);
  }

  const active=activeVersions(snapshots);
  const groups:Draft[]=[];
  for(const [cell,group] of draftGroups){
    const [arm,round]=cell.split("/");
    if(group.values.length!==protocol.replicates){
      problems.push({rows:group.lines,code:"reading_count"});
      continue;
    }
    if(active.some(row=>row.input.arm===arm&&row.input.round===round)){
      problems.push({rows:group.lines,code:"existing_group"});
      continue;
    }
    const {data}=studySample.safeParse({
      mutation:"0".repeat(32),expected:"0".repeat(64),arm,round,
      day:group.day,position:group.position,depthCm:group.depth,technique:group.technique,readingsPct:group.values,
      device:group.device,note:"Dosyadan kaydedilen ve kullanıcı tarafından doğrulanan saha ölçümü.",replaces:null,
    });
    if(!data){
      problems.push({rows:group.lines,code:"invalid_group"});
      continue;
    }
    const {mutation:_mutation,expected:_expected,...input}=data;
    groups.push({rows:group.lines,input});
  }
  return {groups,problems};
}
