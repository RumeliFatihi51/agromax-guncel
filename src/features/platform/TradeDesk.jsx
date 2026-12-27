import {useEffect,useState} from "react";
import {ArrowUpRight, BadgeCheck, Building2, FileClock, Landmark, LockKeyhole, ShieldCheck} from "lucide-react";
import {api,apiBinary} from "../../api";
import TradeMarket from "./TradeMarket";
import TradeSettlement from "./TradeSettlement";
import {PassportSummary,regionNames,t} from "./TradePassportView";
import "./trade-storefront.css";

const base="v1/trade";
const labels={suspend:["24 saat kısıtla","Restrict for 24 hours"],risk_review:["Risk incelemesi","Risk review"],price_spike:["Yüksek teklif sapması","Price anomaly"],
  producer:["Üretici","Producer"],cooperative:["Kooperatif / Birlik","Cooperative / Union"],buyer:["Kurumsal alıcı","Corporate buyer"],
  supplier:["Girdi tedarikçisi","Input supplier"],logistics:["Hizmet / Lojistik","Service / Logistics"],assessor:["Bağımsız eksper / Denetçi","Independent assessor / Auditor"],
  purchase:["Alım sorumlusu","Buyer agent"],sales:["Satış sorumlusu","Sales agent"],agronomist:["Ziraat mühendisi","Agronomist"],finance:["Finans onaylayıcısı","Finance approver"],
  email:["E-posta","Email"],phone:["Telefon / SMS","Phone / SMS"],tax:["Vergi No","Tax number"],mersis:["MERSİS","MERSİS"],cks:["ÇKS / Çiftçi belgesi","Farmer registration"],
  pending:["Bekliyor","Pending"],verified:["Doğrulandı","Verified"],rejected:["Reddedildi","Rejected"],expired:["Süresi doldu","Expired"],
  review:["İncelemede","In review"],ready:["İnceleme engeli yok","Passed screening"],approved:["Onaylandı","Approved"],
  open:["Açık","Open"],upheld:["Kabul edildi","Upheld"],dismissed:["Kapatıldı","Dismissed"],
  duplicate_exact:["Aynı görsel","Identical image"],duplicate_visual:["Benzer görsel","Similar image"],low_price:["Şüpheli Düşük Fiyat","Suspiciously Low Price"],
  iban:["IBAN paylaşımı","IBAN sharing"],external_link:["Harici bağlantı","External link"],
  wheat:["Buğday","Wheat"],barley:["Arpa","Barley"],corn:["Mısır","Corn"],sunflower:["Ayçiçeği","Sunflower"],rice:["Çeltik","Rice"],
  fruit:["Meyve","Fruit"],vegetable:["Sebze","Vegetable"],equipment:["Ekipman","Equipment"],other:["Diğer","Other"],
};
const lab=key=>labels[key]?t(...labels[key]):key;
const sectors=["producer","cooperative","buyer","supplier","logistics","assessor"];
const roles=["purchase","sales","agronomist","finance"];
const kinds=["email","phone","tax","mersis","cks"];
const commodities=["wheat","barley","corn","sunflower","rice","fruit","vegetable","equipment","other"];
const sections=[
  ["market",Building2,["Pazar ve sözleşmeler","Marketplace & contracts"]],
  ["settlement",FileClock,["Ticaret sonrası","Trade aftercare"]],
  ["profile",Building2,["Kurum ve KYB","Organization & KYB"]],
  ["passport",BadgeCheck,["Tarla Pasaportu","Field Passport"]],
  ["authority",Landmark,["Yetkiler ve çift onay","Roles & Dual Approval"]],
  ["security",ShieldCheck,["Güvenlik ve moderasyon","Safety & Moderation"]],
  ["audit",FileClock,["Denetim izi","Audit Trail"]],
];
const visibility=[
  ["Kapalı","Private"],["Herkese açık","Public"],["Onaylı alıcı","Approved buyer"],["Sözleşme / NDA","Contract / NDA"],
];
const showTime=x=>x?new Date(x).toLocaleString(t("tr-TR","en-US")):"—";
const minor=x=>Math.round(Number(x)*100);
const price=(x,unit="TRY")=>new Intl.NumberFormat(t("tr-TR","en-US"),{style:"currency",currency:unit}).format(Number(x)/100);
const codeField=()=> <Field label={t("Doğrulayıcı kodu","Authenticator code")} name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required/>;
const values=form=>new FormData(form);
const option=(value,label=lab(value))=><option key={value} value={value}>{label}</option>;
const status=key=><span className={"trade-status trade-tone-"+key}>{lab(key)}</span>;
const note=(tr,en)=><p className="trade-empty">{t(tr,en)}</p>;
const val=(f,n)=>String(f.get(n)??"").trim();
const opt=(f,n)=>val(f,n)||undefined;

function Field({label,children,...props}){
  return <label className="trade-field"><span>{label}</span>{children?<select {...props}>{children}</select>:<input {...props}/>}</label>;
}
function Submit({children,busy,...props}){return <button type="submit" disabled={busy} {...props}>{children}</button>;}
function Sheet({title,description,children}){
  return <section className="trade-sheet"><h2>{title}</h2>{description&&<p>{description}</p>}{children}</section>;
}
function CheckGroup({names,checked=[]}){
  return <fieldset className="trade-checks"><legend>{t("Roller","Roles")}</legend>{names.map(k=><label key={k}>
    <input type="checkbox" name="roles" value={k} defaultChecked={checked.includes(k)}/>{lab(k)}</label>)}</fieldset>;
}
function ActionForm({run,path,make,children,className=""}){
  return <form className={"trade-form "+className} onSubmit={event=>{
    event.preventDefault();
    const form=event.currentTarget, data=values(form);
    form.querySelectorAll("input[name=code],input[name=sms],input[name=value]").forEach(input=>{input.value="";});
    run(typeof path==="function"?path(data):path,()=>make(data)); 
  }}>{children}</form>;
}
function download(data){
  const object=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const a=document.createElement("a");
  a.href=object;a.download="agromax-trade-audit.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(object),2000);
}
function Profile({state,handle,busy}){
  const [kind,setKind]=useState("email");
  const [adjust,setAdjust]=useState(false);
  const current=state.checks.find(x=>x.kind===kind);
  const profile=state.profile;
  return <>
    <Sheet title={t("Kurum profili","Organization profile")}>
      <p>{t("İşletme kimliği","Workspace ID")} <code>{state.org}</code></p>
      {state.canManage?<ActionForm run={handle} path="profile" make={f=>({name:val(f,"name"),sectors:f.getAll("roles"),
        threshold:adjust?minor(f.get("threshold")):profile?.threshold??2500000,code:opt(f,"code")})}>
        <Field label={t("Kurum adı","Organization name")} name="name" required minLength="3" maxLength="120" defaultValue={profile?.name}/>
        <CheckGroup names={sectors} checked={profile?.sectors}/>
        {state.owner&&<details onToggle={e=>setAdjust(e.currentTarget.open)}>
          <summary>{t("Çift onay eşiğini değiştir","Change dual approval threshold")} · {price(profile?.threshold??2500000)}</summary>
          {adjust&&<div className="trade-grid"><Field label={t("Çift onay eşiği (₺)","Dual approval threshold (TRY)")} name="threshold" type="number"
            step=".01" min=".01" max="10000000000" defaultValue={(profile?.threshold??2500000)/100} required/>{codeField()}</div>}
        </details>}
        <Submit busy={busy}>{t("Profili kaydet","Save profile")}</Submit>
      </ActionForm>:<p>{profile?.name??t("Kurum profilini işletme yöneticisi oluşturabilir.","A workspace manager can create the organization profile.")}</p>}
    </Sheet>
    <Sheet title={t("Kimlik ve kurum doğrulaması","Identity and business verification")}>
      <p>{profile?.verified?t("Kurum doğrulandı.","Business verified."):t("Kurum doğrulaması için e-posta, telefon ve bir kurum belgesi gerekir.","Business verification requires email, phone, and one business document.")}</p>
      <ul className="trade-checklist">{kinds.map(name=>{
        const row=state.checks.find(c=>c.kind===name);
        return <li key={name}><span>{lab(name)}</span><small>{row?.hint}</small>{row?status(row.state):"—"}</li>;
      })}</ul>
      {!state.brokerAvailable&&note("SMS ve kurum belgesi sağlayıcısı henüz bağlanmadı.","The SMS and business document provider is awaiting configuration.")}
      {state.canManage&&profile&&<>
        <Field label={t("Doğrulama türü","Verification type")} value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(k=>option(k))}</Field>
        <ActionForm key={kind} run={handle} path="verification" make={f=>({kind,action:"start",value:opt(f,"value")})}>
          {kind!=="email"&&<Field label={kind==="phone"?t("Telefon (+90…)","Phone (+90…)"):lab(kind)} name="value" inputMode={kind==="cks"?"text":"tel"} maxLength="40" required/>}
          <Submit busy={busy}>{kind==="email"?t("E-posta durumunu kontrol et","Check email status"):t("Doğrulama isteği aç","Start verification")}</Submit>
        </ActionForm>
        {current?.awaiting&&<ActionForm run={handle} path="verification" make={f=>({kind,action:"confirm",code:opt(f,"sms")})}>
          {kind==="phone"&&<Field label={t("SMS kodu","SMS code")} name="sms" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required/>}
          <Submit busy={busy}>{t("Doğrulamayı kontrol et","Check verification")}</Submit>
        </ActionForm>}
      </>}
    </Sheet>
    <Sheet title={t("Ticari güven puanı","Trade trust score")}>
      {state.trust?.score!=null?<><div className="trade-metrics">
        <div><span>{t("Puan","Score")}</span><strong>{state.trust.score} / 100</strong></div>
        <div><span>{t("Tamamlanan","Completed")}</span><strong>{state.trust.completed}</strong></div>
        <div><span>{t("Zamanında teslim","On time")}</span><strong>{state.trust.onTime}%</strong></div>
        <div><span>{t("Kalite sapması","Quality deviation")}</span><strong>{state.trust.deviation}%</strong></div>
        <div><span>{t("İtiraz oranı","Disputes")}</span><strong>{state.trust.dispute}%</strong></div>
      </div><p>{t("Ağırlıklar","Weights")} · {t("İşlem 20 · teslim 35 · kalite 25 · itiraz 20","Volume 20 · on-time 35 · quality 25 · disputes 20")}</p></>:
        note(profile?.verified?"Henüz işlem yok.":"Puan kurum doğrulamasından sonra açılır.",profile?.verified?"No transactions yet.":"Score is available after business verification.")}
    </Sheet>
  </>;
}
function Passports({state,fields,handle,busy,view,setView,read,initial}){
  const choices=fields.filter(r=>r.geometry&&!r.demo&&!r.synthetic&&!r.deletedAt);
  const [selected,setSelected]=useState(initial??"");
  const [tier,setTier]=useState(null),[grantTier,setGrantTier]=useState(2);
  const field=choices.some(f=>f.id===selected)?selected:choices[0]?.id;
  const passport=state.passports.find(r=>r.field===field);
  const activeTier=tier??passport?.tier??0;
  const refreshView=(path)=>read(path,setView);
  return <>
    <Sheet title={t("Paylaşım ve pasaport önizlemesi","Sharing and passport preview")}
      description={t("Görünürlük, en güncel sınır sürümüne bağlıdır. Erişim düzeyini değiştirince mevcut alıcı izinlerini yeniden vermen gerekir.",
        "Visibility follows the current boundary revision. Changing visibility requires new buyer grants.")}>
      {choices.length?<Field label={t("Parsel","Parcel")} value={field} onChange={e=>{setSelected(e.target.value);setTier(null);setView(null);}}>
        {choices.map(r=>option(r.id,r.name))}
      </Field>:note("Sınırı kayıtlı bir işletme parseli gerekli.","A workspace parcel with a saved boundary is required.")}
      {state.canManage&&field&&<ActionForm key={field+":"+(passport?.version??0)} run={handle} path="passport"
        make={f=>({field,tier:activeTier,region:val(f,"region"),expected:passport?.version??0,code:opt(f,"code")})}>
        <div className="trade-grid">
          <Field label={t("Paylaşım seviyesi","Sharing level")} value={activeTier} onChange={e=>setTier(Number(e.target.value))}>
            {visibility.map((label,i)=>option(i,t(...label)))}
          </Field>
          <Field label={t("Bölge","Region")} name="region" defaultValue={passport?.region??"marmara"}>
            {Object.entries(regionNames).map(([key,n])=>option(key,t(...n)))}
          </Field>
        </div>
        {activeTier>0&&codeField()}
        <Submit disabled={busy||(activeTier>0&&!state.profile?.verified)}>{t("Görünürlüğü kaydet","Save visibility")}</Submit>
      </ActionForm>}
      {passport&&(state.canManage||state.assigned.includes("agronomist"))&&<div className="trade-actions">
        {visibility.slice(1).map((v,i)=><button key={i} type="button" onClick={()=>refreshView("passport/"+passport.id+"?tier="+(i+1))}>{t(...v)}</button>)}
        {!!passport.tier&&<a href={"/?passport="+passport.id} target="_blank" rel="noreferrer">{t("Açık paylaşımı gör","Open public view")} <ArrowUpRight size={15}/></a>}
      </div>}
    </Sheet>
    {view&&<PassportSummary data={view}/>}
    <div className="trade-grid">
      {passport&&passport.tier>=2&&state.canManage&&<Sheet title={t("Alıcıya erişim ver","Grant buyer access")}>
        <ActionForm run={handle} path={"grant/"+passport.id} make={f=>({buyer:val(f,"buyer"),tier:grantTier,expected:passport.version,
          days:Number(f.get("days")),nda:opt(f,"nda"),code:val(f,"code")})}>
          <Field label={t("Alıcının işletme kimliği","Buyer workspace ID")} name="buyer" required pattern="[a-f0-9]{32}"/>
          <Field label={t("Erişim seviyesi","Access level")} value={grantTier} onChange={e=>setGrantTier(Number(e.target.value))}>
            {option(2,t(...visibility[2]))}{passport.tier===3&&option(3,t(...visibility[3]))}
          </Field>
          <Field label={t("Geçerlilik, gün","Validity, days")} name="days" type="number" min="1" max="90" defaultValue="30" required/>
          {grantTier===3&&<Field label={t("Sözleşme SHA-256 özeti","Contract SHA-256 digest")} name="nda" pattern="[a-f0-9]{64}" required/>}
          {codeField()}<Submit busy={busy}>{t("İzin ver","Grant access")}</Submit>
        </ActionForm>
        <ul className="trade-list">{state.grants.filter(x=>x.passport===passport.id).map(g=><li key={g.buyer}>
          <code>{g.buyer}</code><span>{showTime(g.expires)} · {g.revoked?t("İptal edildi","Revoked"):t(...visibility[g.tier])}</span>
          {!g.revoked&&<button type="button" disabled={busy} onClick={()=>handle("revoke/"+g.passport,()=>({buyer:g.buyer}))}>{t("İzni kaldır","Revoke")}</button>}
        </li>)}</ul>
      </Sheet>}
      <Sheet title={t("Alıcı görünümü","Buyer access")}>
        <ActionForm run={(_,make)=>refreshView("passport/"+make())} path="" make={f=>val(f,"id")}>
          <Field label={t("Pasaport kimliği","Passport ID")} name="id" required pattern="[a-f0-9]{32}"/>
          <Submit busy={busy}>{t("Pasaportu aç","Open passport")}</Submit>
        </ActionForm>
        {state.invites.map(g=><div key={g.passport} className="trade-entry">
          <button type="button" onClick={()=>refreshView("passport/"+g.passport)}><code>{g.passport.slice(0,12)}</code> · {t("Paylaşılan pasaport","Shared passport")}</button>
          {g.tier===3&&!g.accepted&&<ActionForm run={handle} path={"nda/"+g.passport} make={f=>({digest:val(f,"nda"),code:val(f,"code")})}>
            <Field label={t("Onayladığın sözleşmenin SHA-256 özeti","Digest of the contract you accept")} name="nda" required pattern="[a-f0-9]{64}"/>
            {codeField()}<Submit busy={busy}>{t("Sözleşmeyi kabul et","Accept contract")}</Submit>
          </ActionForm>}
        </div>)}
      </Sheet>
    </div>
  </>;
}

function Authority({state,handle,busy,enrollment,setEnrollment}){
  const [member,setMember]=useState("");
  const person=state.members.find(m=>m.id===member)??state.members[0];
  return <>
    <div className="trade-grid">
      <Sheet title={t("İki adımlı doğrulama","Two-step verification")}>
        <p>{state.factorEnabled?t("Doğrulayıcı etkin.","Authenticator enabled."):t("Onay ve paylaşım işlemleri için doğrulayıcı kur.","Set up an authenticator for approvals and sharing.")}</p>
        {!state.factorEnabled&&!enrollment&&<button type="button" disabled={busy||!state.emailVerified}
          onClick={()=>handle("factor",()=>({action:"start"}),setEnrollment)}>{t("Doğrulayıcı kur","Set up authenticator")}</button>}
        {!state.emailVerified&&note("AgroMax hesap ayarlarından e-postanı doğrula.","Verify your email from AgroMax account settings.")}
        {enrollment&&!state.factorEnabled&&<div className="trade-entry">
          <p>{t("Anahtarı doğrulayıcı uygulamana ekle ve üretilen kodu gir.","Add the key to your authenticator and enter the generated code.")}</p>
          <code>{enrollment.key}</code>
          <ActionForm run={(...args)=>handle(...args,()=>setEnrollment(null))} path="factor" make={f=>({action:"enable",code:val(f,"code")})}>
            {codeField()}<Submit busy={busy}>{t("Etkinleştir","Enable")}</Submit>
          </ActionForm>
        </div>}
      </Sheet>
      <Sheet title={t("Kurum içi yetki","Internal roles")}>
        {state.owner&&person?<>
          <Field label={t("Ekip üyesi","Team member")} value={person.id} onChange={e=>setMember(e.target.value)}>
            {state.members.filter(m=>m.membership!=="viewer").map(m=>option(m.id,m.name))}
          </Field>
          <ActionForm key={person.id+person.roles.join(",")} run={handle} path="roles"
            make={f=>({actor:person.id,roles:f.getAll("roles"),code:val(f,"code")})}>
            <CheckGroup names={roles} checked={person.roles}/>{codeField()}
            <Submit busy={busy}>{t("Yetkiyi kaydet","Save role assignments")}</Submit>
          </ActionForm>
        </>:<p>{state.assigned.length?state.assigned.map(lab).join(", "):t("Atanmış ticari rol yok.","No assigned trade role.")}</p>}
      </Sheet>
    </div>
    <Sheet title={t("Ticari karar ve çift onay","Trade decisions and dual approval")}
      description={t("Eşik ve üzerindeki işlemi, öneriyi oluşturan kişiden farklı bir finans onaylayıcısı değerlendirir.",
        "A finance approver other than the maker reviews any decision at or above the threshold.")}>
      {state.profile?.verified&&state.assigned.some(r=>r==="purchase"||r==="sales")&&<ActionForm run={handle} path="decision"
        make={f=>({type:val(f,"type"),title:val(f,"title"),amount:minor(f.get("amount")),peer:opt(f,"peer"),code:val(f,"code")})}>
        <div className="trade-grid">
          <Field label={t("İşlem","Action")} name="type">{state.assigned.filter(r=>r==="purchase"||r==="sales").map(r=>option(r))}</Field>
          <Field label={t("İşlem açıklaması","Decision title")} name="title" required minLength="4" maxLength="100"/>
          <Field label={t("Tutar (₺)","Amount (TRY)")} name="amount" type="number" min=".01" max="10000000000" step=".01" required/>
          <Field label={t("Karşı işletme kimliği","Counterparty workspace ID")} name="peer" pattern="[a-f0-9]{32}"/>
        </div>
        {codeField()}<Submit busy={busy}>{t("Kararı kaydet","Save decision")}</Submit>
      </ActionForm>}
      {state.decisions.length?<ul className="trade-list">{state.decisions.map(d=><li key={d.id}>
        <div className="trade-heading"><div><strong>{d.data.title}</strong><p>{price(d.data.amount)} · <code>{d.id}</code></p></div>{status(d.state)}</div>
        {d.state==="pending"&&d.own&&!d.mine&&state.assigned.includes("finance")&&<ActionForm run={handle} path={"review/"+d.id}
          make={f=>({decision:val(f,"decision"),digest:d.digest,code:val(f,"code")})}>
          <Field label={t("İkinci onay","Second review")} name="decision">{["approved","rejected"].map(k=>option(k))}</Field>
          {codeField()}<Submit busy={busy}>{t("Kararı işle","Submit decision")}</Submit>
        </ActionForm>}
        {d.state==="approved"&&d.data.peer&&(state.canManage||state.assigned.includes("finance"))&&<details>
          <summary>{t("Teslim kanıtı ekle","Record delivery evidence")}</summary>
          <ActionForm run={handle} path={"delivery/"+d.id} make={f=>({receipt:val(f,"receipt"),onTime:f.has("onTime"),
            deviationPct:Number(f.get("deviation")),disputed:f.has("disputed"),code:val(f,"code")})}>
            <Field label={t("Ortak teslim belgesi özeti (SHA-256)","Shared delivery evidence digest (SHA-256)")} name="receipt" pattern="[a-f0-9]{64}" required/>
            <Field label={t("Kalite sapması (%)","Quality deviation (%)")} name="deviation" type="number" min="0" max="100" step=".01" required/>
            <label className="trade-inline"><input type="checkbox" name="onTime"/>{t("Zamanında teslim","Delivered on time")}</label>
            <label className="trade-inline"><input type="checkbox" name="disputed"/>{t("İtiraz kaydı var","Addressed by a dispute")}</label>
            {codeField()}<Submit busy={busy}>{t("Teslimi kaydet","Record delivery")}</Submit>
          </ActionForm>
        </details>}
      </li>)}</ul>:note("Kayıtlı ticari karar yok.","No trade decisions are recorded.")}
    </Sheet>
  </>;
}
function base64(file){
  return new Promise((resolve,reject)=>{
    if(file.size>210000||!["image/jpeg","image/png"].includes(file.type)){
      reject(new Error(t("Her görsel en fazla 210 KB ve PNG veya JPEG olmalı.","Each image must be a PNG or JPEG up to 210 KB.")));
      return;
    }
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(file);
  });
}
const commodityField=()=> <Field label={t("Ürün","Commodity")} name="commodity">{commodities.map(k=>option(k))}</Field>;
const currencyField=()=> <Field label={t("Para birimi","Currency")} name="currency">{["TRY","EUR","USD"].map(k=>option(k))}</Field>;
function Moderation({panel,handle,busy,read,setPanel}){
  const [mode,setMode]=useState("blacklist"),[fileError,setFileError]=useState("");
  async function downloadReview(row){
    setFileError("");
    try{const blob=await apiBinary("v1/trade/moderation?"+new URLSearchParams({ocr:row.id,org:row.org}));const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="agromax-review."+(row.media_kind==="application/pdf"?"pdf":row.media_kind==="image/png"?"png":"jpg");a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setFileError(e.message);}
  }
  const run=(p,make)=>handle(p,make,()=>read("moderation",setPanel));
  const make=f=>{
    const common={action:mode,code:val(f,"code")};
    if(mode==="blacklist")return {...common,org:val(f,"org"),blocked:val(f,"state")==="on",reason:val(f,"reason")};
    if(mode==="reference")return {...common,commodity:val(f,"commodity"),currency:val(f,"currency"),amount:minor(f.get("amount")),source:val(f,"source")};
    return {...common,id:val(f,"id")};
  };
  return <Sheet title={t("Moderasyon kuyruğu","Moderation queue")}>
    <button type="button" disabled={busy} onClick={()=>read("moderation",setPanel)}>{t("Kuyruğu yükle","Load queue")}</button>
    {panel&&<>
      {!panel.queue.length&&!panel.reports.length&&note("Bekleyen inceleme yok.","No pending reviews.")}
      {panel.learning&&<div className="trade-entry"><h3>Öğrenen denetleyici · {panel.learning.version}</h3>
        <p>{panel.learning.labels} etiket · 20 örnekten sonra her 5 kararda bağımsız işletme sınaması</p>
        {panel.learning.candidate&&<p>Aday {panel.learning.candidate.version} · Eğitim {panel.learning.candidate.train} · Test {panel.learning.candidate.test} · Hata {panel.learning.candidate.errors} / mevcut {panel.learning.candidate.baseline} · SHA-256 <code style={{overflowWrap:"anywhere"}}>{panel.learning.candidate.digest}</code></p>}
        {["publish","rollback"].map(action=>(action==="publish"?panel.learning.candidate:panel.learning.rollback)&&<ActionForm key={action} path="moderation" run={run} make={f=>({action,version:action==="publish"?panel.learning.candidate.version:panel.learning.version,code:val(f,"code")})}>{codeField()}<Submit busy={busy}>{action==="publish"?"Adayı yayınla":"Geri al"}</Submit></ActionForm>)}
      </div>}
      {panel.queue.map(row=><ActionForm key={row.id} run={run} path="moderation"
        make={f=>({action:"admission",id:row.id,state:val(f,"state"),code:val(f,"code")})}>
        {row.assessment&&<p style={{overflowWrap:"anywhere"}}>Risk {row.assessment.score}/100 · {row.assessment.score>=90?"Gizlendi":"İnceleme"} · {row.assessment.reasons.join(", ")} · {row.assessment.version} · {row.assessment.text}</p>}
        {row.assessment?.evidence?.map((item,i)=><p key={i}>{item.description} · {item.value}/{item.threshold}</p>)}
        
        <p><code>{row.id}</code> · {row.kind==="message"?"Mesaj":price(row.price,row.currency)} · {row.flags.map(lab).join(" · ")}</p>
        <Field label={t("İnceleme kararı","Review decision")} name="state">{[["ready","Yayınla"],["review","Beklet"],["rejected","Reddet"],["suspend","Geçici kısıtla"],["blacklist","Kara liste"]].map(([k,n])=>option(k,n))}</Field>
        {codeField()}<Submit busy={busy}>{t("İncelemeyi kaydet","Save review")}</Submit>
      </ActionForm>)}
      {(panel.appeals??[]).map(row=><ActionForm key={row.id} run={run} path="moderation" make={f=>({action:"appeal",id:row.id,org:row.org,state:val(f,"state"),reason:val(f,"reason"),code:val(f,"code")})}><strong>İtiraz · {row.admission_id}</strong><p>{row.reason}</p><Field label="Karar" name="state">{option("granted","İtirazı kabul et")}{option("denied","İtirazı reddet")}</Field><Field label="Gerekçe" name="reason" minLength="10" required/>{codeField()}<Submit busy={busy}>İtirazı çöz</Submit></ActionForm>)}
      {(panel.ocr??[]).map(row=><ActionForm key={row.id} run={run} path="moderation" make={f=>({action:"ocr",id:row.id,org:row.org,state:val(f,"state"),reason:val(f,"reason"),code:val(f,"code")})}><strong>OCR bekliyor · Manuel inceleme</strong><p>{row.media_kind} · {row.byte_count} bayt · {row.source_digest}</p><button type="button" onClick={()=>downloadReview(row)}>İncelenecek gerçek dosyayı indir</button>{fileError&&<p role="alert">{fileError}</p>}<Field label="İnceleme" name="state">{option("reviewed_clear","Temiz")}{option("reviewed_flagged","Şüpheli")}</Field><Field label="Manuel inceleme gerekçesi" name="reason" minLength="10" required/>{codeField()}<Submit busy={busy}>İncelemeyi kaydet</Submit></ActionForm>)}
      {panel.reports.map(row=><ActionForm key={row.id} run={run} path="moderation"
        make={f=>({action:"report",id:row.id,org:row.org,state:val(f,"state"),code:val(f,"code")})}>
        <p>{row.reason}</p>
        <Field label={t("Bildirim kararı","Report decision")} name="state">{["upheld","dismissed"].map(k=>option(k))}</Field>
        {codeField()}<Submit busy={busy}>{t("Bildirimi işle","Process report")}</Submit>
      </ActionForm>)}
    </>}
    <Field label={t("Yönetim işlemi","Management action")} value={mode} onChange={e=>setMode(e.target.value)}>
      {option("blacklist",t("Kara liste","Blacklist"))}{option("reference",t("Fiyat referansı","Price reference"))}{option("outcome",t("Teslimi doğrula","Verify delivery"))}
    </Field>
    <ActionForm key={mode} path="moderation" run={run} make={make}>
      {mode==="blacklist"&&<>
        <Field label={t("İşletme kimliği","Workspace ID")} name="org" pattern="[a-f0-9]{32}" required/>
        <Field label={t("Kara liste durumu","Blacklist status")} name="state">{option("on",t("Engelle","Blacklist"))}{option("off",t("Geri aç","Restore"))}</Field>
        <Field label={t("Gerekçe","Reason")} name="reason" minLength="6" maxLength="350" required/>
      </>}
      {mode==="reference"&&<>
        <div className="trade-grid">{commodityField()}{currencyField()}
          <Field label={t("Birim fiyat","Unit price")} name="amount" type="number" min=".01" step=".01" required/>
          <Field label={t("Referans kaynağı","Reference source")} name="source" minLength="6" maxLength="140" required/>
        </div>
      </>}
      {mode==="outcome"&&<Field label={t("Ticari karar kimliği","Trade decision ID")} name="id" pattern="[a-f0-9]{32}" required/>}
      {codeField()}<Submit busy={busy}>{t("İşlemi kaydet","Save action")}</Submit>
    </ActionForm>
  </Sheet>;
}
function Security({state,handle,busy,read,panel,setPanel}){
  return <>
    <Sheet title={t("İlan ve teklif güvenlik kontrolü","Listing and offer safety check")}
      description={t("Fiyat, görsel tekrarları ve erken iletişim uyarıları kontrol edilir. Kayıt ticari kabul incelemesine girer.",
        "Screen prices, duplicate images, and early contact disclosures. The result is stored for trade admission review.")}>
      {state.profile&&(state.canManage||state.assigned.some(r=>r==="sales"||r==="purchase"))&&<ActionForm run={handle} path="screen"
        make={async f=>({kind:val(f,"kind"),commodity:val(f,"commodity"),currency:val(f,"currency"),
          price:minor(f.get("price")),messages:opt(f,"message"),images:await Promise.all(f.getAll("photos").filter(file=>file.size).map(base64))})}>
        <div className="trade-grid">
          <Field label={t("Kayıt türü","Record type")} name="kind">{option("listing",t("İlan","Listing"))}{option("offer",t("Teklif","Offer"))}</Field>
          {commodityField()}{currencyField()}
          <Field label={t("Birim fiyat","Unit price")} name="price" type="number" min=".01" step=".01" required/>
          <Field label={t("En fazla iki PNG veya JPEG","Up to two PNG or JPEG files")} name="photos" type="file" multiple accept="image/png,image/jpeg"/>
          <Field label={t("Erken iletişim metni","Early contact message")} name="message" maxLength="1600"/>
        </div>
        <Submit busy={busy}>{t("Güvenlik kontrolü yap","Run safety checks")}</Submit>
      </ActionForm>}
      {state.flags.length?<ul className="trade-list">{state.flags.map(row=><li key={row.id}>
        <div className="trade-heading"><strong>{lab(row.commodity)} · {price(row.price,row.currency)}</strong>{status(row.state)}</div>
        <p><code>{row.id}</code></p>
        {state.appeals?.filter(a=>a.admission_id===row.id).map(a=><p key={a.id}>İtiraz: {a.state} {a.resolution?.reason}</p>)}{["review","rejected"].includes(row.state)&&<ActionForm path={"appeals/"+row.id} run={handle} make={f=>({reason:val(f,"reason")})}><Field label="İtiraz gerekçesi" name="reason" minLength="10" maxLength="1500" required/><Submit busy={busy}>İtiraz gönder</Submit></ActionForm>}
        {row.flags.length>0&&<p>{row.flags.map(k=>k==="phone"?t("Telefon paylaşımı","Phone sharing"):lab(k)).join(" · ")}</p>}
      </li>)}</ul>:note("Güvenlik inceleme kaydı yok.","No safety screening records.")}
    </Sheet>
    <div className="trade-grid">
      <Sheet title={t("İlan bildir","Report a listing")}>
        <ActionForm run={handle} path={f=>"report/"+val(f,"id")} make={f=>({reason:val(f,"reason")})}>
          <Field label={t("İlan kimliği","Listing ID")} name="id" required pattern="[a-f0-9]{32}"/>
          <Field label={t("Bildirim gerekçesi","Report reason")} name="reason" required minLength="6" maxLength="350"/>
          <Submit busy={busy}>{t("Bildir","Submit report")}</Submit>
        </ActionForm>
        <ul className="trade-list">{state.reports.map(r=><li key={r.id}>{r.reason} {status(r.state)}</li>)}</ul>
        <details>
          <summary>{t("İlan sahibini engelle","Block the listing author")}</summary>
          <ActionForm run={handle} path={f=>"user-block/"+val(f,"id")} make={()=>({blocked:true})}>
            <Field label={t("İlan sahibinin ilan kimliği","Listing author’s record ID")} name="id" required pattern="[a-f0-9]{32}"/>
            <Submit busy={busy}>{t("Kullanıcıyı engelle","Block user")}</Submit>
          </ActionForm>
          <ul className="trade-list">{state.userBlocks.map(row=><li key={row.admission}><code>{row.admission}</code>
            <button type="button" disabled={busy} onClick={()=>handle("user-block/"+row.admission,()=>({blocked:false}))}>{t("Kullanıcı engelini kaldır","Unblock user")}</button>
          </li>)}</ul>
        </details>
      </Sheet>
      {state.canManage&&<Sheet title={t("İşletmeyi engelle","Block a workspace")}>
        <ActionForm run={handle} path="block" make={f=>({peer:val(f,"peer"),blocked:true})}>
          <Field label={t("İşletme kimliği","Workspace ID")} name="peer" pattern="[a-f0-9]{32}" required/>
          <Submit busy={busy}>{t("Engelle","Block")}</Submit>
        </ActionForm>
        <ul className="trade-list">{state.blocks.map(r=><li key={r.peer}><code>{r.peer}</code>
          <button type="button" disabled={busy} onClick={()=>handle("block",()=>({peer:r.peer,blocked:false}))}>{t("Engeli kaldır","Unblock")}</button>
        </li>)}</ul>
      </Sheet>}
    </div>
    {state.reviewer&&<Moderation {...{panel,handle,busy,read,setPanel}}/>}
  </>;
}
export default function TradeDesk({fields,location}){
  const [tab,setTab]=useState(["room","settlement","arbitration","prices"].includes(location?.view)?"settlement":"market"),[state,setState]=useState(null),[error,setError]=useState(""),[message,setMessage]=useState("");
  const [busy,setBusy]=useState(false),[view,setView]=useState(null),[enrollment,setEnrollment]=useState(null),[panel,setPanel]=useState(null);
  const [audit,setAudit]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    api(base,undefined,undefined,{signal:controller.signal}).then(setState).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[]);
  const read=async(path,show,{clear=true}={})=>{
    if(clear){setError("");setMessage("");}
    setBusy(true);
    try{show(await api(base+"/"+path));}
    catch(e){show(null);setError(e.message);}
    finally{setBusy(false);}
  };
  const handle=async(path,make,after)=>{
    setError("");setMessage("");setBusy(true);
    try{
      const out=await api(base+"/"+path,await make());
      setState(await api(base));
      if(["passport","grant","revoke","nda","block"].includes(path.split("/")[0]))setView(null);
      setAudit(null);
      setMessage(t("İşlem kaydedildi.","Changes saved."));
      after?.(out);
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const [marketSection,setMarketSection]=useState(location?.view==="procurement"?"create":"catalog");
  const [dealSection,setDealSection]=useState(location?.view??"room");
  const centerTab=tab==="market"?marketSection:tab==="settlement"?dealSection:"profile";
  const changeTab=id=>{
    setTab(id);
    if(id==="audit"&&(state?.canManage||state?.assigned.includes("finance")))read("audit",setAudit);
  };
  return <main className="trade-desk trade-workspace">
    <header className="trade-market-header">
      <div><small>AgroMax</small><h1>{t("B2B Ticaret Merkezi","B2B Trade Center")}</h1></div>
      <div className="trade-header-actions">
        {state?.profile?.name&&<span><BadgeCheck size={15}/>{state.profile.name}</span>}
        <a href="?account=existing">{t("Giriş yap","Sign in")}</a>
        <a href="?account=register">{t("Kayıt ol","Register")}</a>
      </div>
    </header>
    <nav className="trade-main-tabs" aria-label={t("Ticaret merkezi bölümleri","Trade Center sections")}>
      {[
        ["catalog","Vitrin","Storefront"],["auction","Açık Artırmalar","Auctions"],["rfq","İhaleler","Tenders"],
        ["capacity","Makine & Depo","Machinery & storage"],["room","Mesajlarım","Messages"],
        ["settlement","Sipariş & Emanet","Orders & escrow"],["profile","Mağazam & Güven","Store & trust"],
      ].map(([id,tr,en])=><button key={id} type="button" aria-current={(centerTab===id||
        (id==="catalog"&&centerTab==="create")||(id==="settlement"&&["arbitration","prices"].includes(centerTab)))?"page":undefined}
        onClick={()=>{
          if(["room","settlement"].includes(id)){setDealSection(id);changeTab("settlement");}
          else if(id==="profile")changeTab("profile");
          else {setMarketSection(id);changeTab("market");}
        }}>{t(tr,en)}</button>)}
    </nav>
    {state&&!["market","settlement"].includes(tab)&&<nav className="trade-tabs" aria-label={t("Mağaza ayarları","Store settings")}>
      {sections.filter(([id])=>!["market","settlement"].includes(id)).map(([id,Icon,name])=><button key={id}
        aria-current={tab===id?"page":undefined} type="button" onClick={()=>changeTab(id)}><Icon size={17}/>{t(...name)}</button>)}
    </nav>}
    {error&&<p className="trade-alert" role="alert">{error}</p>}
    {message&&<p className="trade-success" role="status">{message}</p>}
    {!state&&!error&&<p role="status">{t("Kurum kayıtları yükleniyor…","Loading organization records…")}</p>}
    {state&&tab==="market"&&<TradeMarket fields={fields} section={marketSection} setSection={setMarketSection} initial={["procurement","lot"].includes(location?.view)?location:null}/>}
    {state&&tab==="settlement"&&<TradeSettlement key={dealSection} location={{...location,view:dealSection}} onSection={setDealSection} organization={state} onAuthority={()=>changeTab("authority")}/>}
    {state&&tab==="profile"&&<div className="trade-profile-layout"><Profile {...{state,handle,busy}}/></div>}
    {state&&tab==="passport"&&<Passports {...{state,fields,handle,busy,view,setView,read}} initial={location?.field}/>}
    {state&&tab==="authority"&&<Authority {...{state,handle,busy,enrollment,setEnrollment}}/>}
    {state&&tab==="security"&&<Security {...{state,handle,busy,read,panel,setPanel}}/>}
    {state&&tab==="audit"&&<Sheet title={t("Ticaret denetim izi","Trade audit trail")}>
      {audit?<><div className="trade-heading">
        <p><LockKeyhole size={16}/> {audit.valid?t("Görüntülenen zincir doğrulandı.","The displayed chain has been verified."):t("Zincir doğrulaması başarısız.","Chain verification failed.")}</p>
        <button type="button" onClick={()=>download(audit)}>{t("JSON indir","Download JSON")}</button>
      </div>
      {!audit.window.length&&note("Denetim kaydı yok.","No audit records.")}
      <ol className="trade-list">{audit.window.map(row=><li key={row.seq}>
        <strong>#{row.seq} · {row.payload.type}</strong><time dateTime={row.payload.at}>{showTime(row.payload.at)}</time>
        <code>{row.digest}</code>
      </li>)}</ol></>:note("Kayıtları işletme yöneticileri ve finans onaylayıcıları açabilir.","Workspace managers and finance approvers can open the trail.")}
    </Sheet>}
  </main>;
}
