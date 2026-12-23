import { activeKit, appendDraft, jpeg, readKit, reviewDraft, syncKits, watchKits, saveQueue } from "./agromax-scout-store.js";

const by=id=>document.getElementById(id);
const form=by("capture");
const scope=activeKit();
const scopeKey=JSON.stringify(scope);
const allowed=()=>scope!==null&&scopeKey===JSON.stringify(activeKit());
const sensors={soilMoisture:["% hacim",0,100,true],soilTemperature:["°C",-80,90,true],
  airTemperature:["°C",-90,70,false],waterFlow:["m³/sa",0,100000,false]};
const kindText={observation:"Gözlem",measurement:"Ölçüm",task:"Görev"};
const status=message=>{by("feedback").textContent=message;};
let kit, picked, reviewId, urls=[], epoch=0, autoLock=false;
form.elements.date.value=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
function chooseType() {
  const kind=by("kind").value;
  const sensor=sensors[by("metric").value];
  by("task-block").hidden=kind!=="task";
  by("sensor-block").hidden=kind!=="measurement";
  by("photo-block").hidden=kind==="task";
  by("depth-block").hidden=!sensor[3];
  by("value-label").textContent="Değer ("+sensor[0]+")";
  for(const key of ["reading","device"])form.elements[key].required=kind==="measurement";
  form.elements.depth.required=kind==="measurement"&&sensor[3];
  form.elements.reading.min=sensor[1];form.elements.reading.max=sensor[2];
  form.elements.title.required=kind==="task";
  form.elements.note.required=kind!=="task";
}
by("kind").onchange=chooseType;by("metric").onchange=chooseType;chooseType();

const svg=by("map"), ns="http://www.w3.org/2000/svg";
function draw(geometry,markers) {
  svg.replaceChildren();
  if(!geometry?.coordinates)return;
  const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates;
  const points=polygons.flat(2);
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const centerX=(Math.min(...xs)+Math.max(...xs))/2,centerY=(Math.min(...ys)+Math.max(...ys))/2;
  const correction=Math.cos(centerY*Math.PI/180);
  const extent=Math.max((Math.max(...xs)-Math.min(...xs))*correction/530,(Math.max(...ys)-Math.min(...ys))/344);
  if(!(extent>0))return;
  const project=([x,y])=>[290+(x-centerX)*correction/extent,200-(y-centerY)/extent];
  for(const polygon of polygons) {
    const path=document.createElementNS(ns,"path");
    path.setAttribute("d",polygon.map(ring=>ring.map((p,i)=>(i?"L":"M")+project(p).join(" ")).join("")+" Z").join(" "));
    svg.append(path);
  }
  for(const p of [...markers,picked].filter(Boolean)) {
    const dot=document.createElementNS(ns,"circle"),[x,y]=project(p);
    dot.setAttribute("cx",x);dot.setAttribute("cy",y);dot.setAttribute("r",p===picked?7:4);svg.append(dot);
  }
  svg.onclick=event=>{
    const matrix=svg.getScreenCTM();
    if(!matrix)return;
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    select([centerX+(p.x-290)*extent/correction,centerY-(p.y-200)*extent]);
  };
}
function select(point) {
  picked=point.map(value=>Number(value.toFixed(7)));
  form.elements.longitude.value=picked[0];form.elements.latitude.value=picked[1];paintMap();
}
function paintMap() {
  if(!kit)return;
  const reviewed=kit.drafts.find(item=>item.mutation===reviewId);
  if(reviewed?.problem?.field) {
    draw(reviewed.problem.field.geometry,[reviewed.entry.point]);svg.onclick=null;
  } else draw(kit.pack.field.geometry,[...kit.pack.items.map(item=>item.entry.point),...kit.pack.observations.map(item=>item.data.coordinate)]);
}
for(const key of ["longitude","latitude"])form.elements[key].addEventListener("change",()=>{
  picked=form.elements.longitude.value&&form.elements.latitude.value?
    [+form.elements.longitude.value,+form.elements.latitude.value]:null;paintMap();
});
by("locate").onclick=()=>navigator.geolocation?.getCurrentPosition(
  ({coords})=>select([coords.longitude,coords.latitude]),()=>status("Cihaz konumu alınamadı."),{timeout:6000});

function item(parent,title,note) {
  const li=document.createElement("li"),head=document.createElement("strong");
  head.textContent=title;li.append(head);
  if(note) {const detail=document.createElement("p");detail.textContent=note;li.append(detail);}
  parent.append(li);return li;
}
function attach(li,value,id) {
  if(!value)return;
  const photo=document.createElement("img");photo.alt="Kaydedilmiş saha fotoğrafı";photo.loading="lazy";
  if(typeof value==="string")photo.src="data:image/jpeg;base64,"+value;
  else {photo.src=URL.createObjectURL(value);urls.push(photo.src);}
  photo.dataset.photo=id;li.append(photo);
}
async function render() {
  const call=++epoch;
  const data=allowed()?await readKit(scope):null;
  if(call!==epoch)return;
  kit=allowed()?data:null;
  by("layout").hidden=!kit;
  by("connection").textContent=kit?(navigator.onLine?"Bağlantı var · kayıtlar güvenli sırayla eşitlenir.":"Çevrimdışı · kayıtlar bu cihazda saklanıyor."):
    "Etkin saha paketi yok. AgroMax içinde bir parseli cihaza indir.";
  if(!kit)return;
  by("field").textContent=kit.pack.field.name;
  by("metadata").textContent="Parsel sürümü "+kit.pack.field.version+" · Paket "+kit.pack.fetchedAt.slice(0,10);
  by("counts").textContent=kit.drafts.length+" bekleyen kayıt";
  for(const old of urls)URL.revokeObjectURL(old);urls=[];
  for(const key of ["queue","notes","tasks"])by(key).replaceChildren();
  for(const draft of kit.drafts) {
    const row=item(by("queue"),kindText[draft.entry.kind]+" · "+draft.entry.date,draft.entry.title||draft.entry.note);
    if(draft.problem) {
      const detail=document.createElement("p");
      detail.textContent=draft.problem.message||"Kayıt inceleme bekliyor.";
      row.append(detail);
      const field=draft.problem.field;
      if(field&&draft.problem.code==="SCOUT_CONFLICT") {
        const review=document.createElement("button");
        review.type="button";review.className="secondary";
        if(reviewId===draft.mutation) {
          review.textContent="Yeni sınırı onayla ve eşitle";
          review.onclick=async()=>{
            try {reviewId=null;await reviewDraft(scope,draft.mutation,field);await sync();}
            catch(error){status(error.message);}
          };
        } else {
          review.textContent="Yeni sınırı haritada incele";
          review.onclick=async()=>{
            reviewId=draft.mutation;await render();svg.scrollIntoView({block:"center"});
            status("Taslak v"+draft.capture.version+" · Sunucu v"+field.version+". Konumu haritada kontrol et.");
          };
        }
        row.append(review);
      }
    }
  }
  const known=new Set(kit.pack.items.map(record=>record.id));
  for(const record of kit.pack.items.filter(item=>item.kind!=="task")) {
    const value=record.entry;
    const header=value.kind==="measurement"?value.value+" "+sensors[value.metric][0]+" · "+value.device:"Saha gözlemi";
    attach(item(by("notes"),value.date+" · "+header,value.note),kit.photos[record.id],record.id);
  }
  for(const row of kit.pack.observations.filter(item=>!known.has(item.id)))item(by("notes"),row.data.observedAt+" · "+row.name,row.data.notes);
  for(const row of kit.pack.operationPhotos??[])attach(item(by("notes"),row.day+" · "+row.name,row.note),kit.photos[row.id],row.id);
  for(const row of kit.pack.notes)item(by("notes"),row.day+" · Saha notu",row.note);
  for(const row of kit.pack.items.filter(item=>item.kind==="task"&&!kit.pack.tasks.some(task=>task.id===item.id)))
    item(by("tasks"),row.entry.date+" · "+row.entry.title,row.entry.note);
  for(const row of kit.pack.tasks)item(by("tasks"),row.data.date+" · "+row.data.name,row.data.done?"Tamamlandı":"Açık");
  paintMap();
}
async function sync() {
  if(autoLock||!allowed())return;
  autoLock=true;by("sync").disabled=true;
  try {
    const sent=await syncKits(scope.actor,scope.org,allowed);
    if(sent)status(sent+" kayıt eşitlendi.");
    await render();
  } catch(error) {status(error.message);}
  finally {autoLock=false;by("sync").disabled=false;}
}
form.onsubmit=async event=>{
  event.preventDefault();
  const button=form.querySelector('button[type="submit"]');
  button.disabled=true;
  try {
    const value=new FormData(form),kind=String(value.get("kind")),note=String(value.get("note")).trim();
    const a=value.get("longitude"),b=value.get("latitude");
    if(Boolean(a)!==Boolean(b)||kind==="measurement"&&(!a||!b))throw new Error("Boylam ve enlemi birlikte gir.");
    const entry={kind,date:String(value.get("date")),point:a&&b?[Number(a),Number(b)]:null};
    if(note)entry.note=note;
    if(kind==="task")entry.title=String(value.get("title")).trim();
    if(kind==="measurement")Object.assign(entry,{device:String(value.get("device")).trim(),metric:value.get("metric"),
      value:Number(value.get("reading")),depthCm:sensors[value.get("metric")][3]?Number(value.get("depth")):null});
    if(kind!=="task") {
      const photo=await jpeg(value.get("photo"));
      if(photo)entry.photo=photo;
    }
    await appendDraft(scope,entry);
    form.elements.note.value="";form.elements.photo.value="";form.elements.title.value="";
    status("Kayıt bu cihazda saklandı.");await sync();
  } catch(error) {status(error.message);}
  finally {button.disabled=false;}
};
by("sync").onclick=sync;
by("backup").onclick=async()=>{if(allowed())await saveQueue(scope);};
window.addEventListener("online",sync);
window.addEventListener("offline",()=>void render());
window.setInterval(()=>{if(!document.hidden)void sync();},10000);
watchKits(()=>void render().catch(error=>status(error.message)));
await render();
await sync();
