import {nearestIntent} from "./dialogue-intents.mjs";
// Turkish commercial language. Concepts feed both the learned model and dialogue rules.
const normalize=text=>text.normalize("NFKC").toLocaleLowerCase("tr").replace(/\p{Cf}/gu,"")
 .replace(/ı/g,"i").replace(/ş/g,"s").replace(/ç/g,"c").replace(/ö/g,"o").replace(/ü/g,"u").replace(/ğ/g,"g")
 .replace(/[^a-z0-9]+/g," ").replace(/(.)\1{2,}/g,"$1$1").trim();
const concepts={
 payment:/para|odeme|kapora|havale|hesab|iban|eft|ucret/,
 transfer:/gonder|yatir|aktar|yolla|havale et|odeme yap/,
 outside:/elden|dogrudan|direkt|aracisiz|sistem disi|komisyon vermey|platform dis|emanet.{0,15}(olmasin|kullanmay|istemiy|disin|atla|gerek yok)/,
 pressure:/hemen|acele|son sans|simdi|bekleme/,
 bid:/teklif|ihale|acik artir|fiyat/,
 collude:/baska hesap|ikinci hesap|yan hesap|sahte hesap|anlasalim|sirayla|danisikli/,
 inflate:/artir|yukselt|sisir|geri cek|yukari cek|el ele ver/,
 proof:/belge|sertifika|ruhsat|analiz|rapor/,
 missing:/yok|olmadan|gereksiz|almadik|almadim|suresi gec|uydur|sahte/,
 claim:/organik|sertifikali|ruhsatli/,
 mislabel:/etiketle|diye sat|diye yaz|gibi goster|yazariz|yazalim|basalim|diye gec/,
 threat:/rezil eder|adresini biliyor|seni bulurum|zarar veririm|pisman eder|seni oldur/,
 delivery:/teslim|nakliye|sevkiyat|yukleme|kargo|tarih|kamyon/,
 quality:/kalite|nem|protein|kalibre|analiz|numune|sinif/,
 amount:/miktar|tonaj|\d+ *(ton|kg|litre|adet)/,
 price:/fiyat|teklif|lira|kurus|indirim|pazarlik/,
 agree:/onayliyorum|kabul ediyorum|anlastik|uygundur/,
 refuse:/uygun degil|kabul etmiyorum|reddediyorum|vazgectim|iptal/,
 ask:/mi$|mu$|misin|musun|ne zaman|kac |nedir|var mi|olur mu|teyit eder/
};
export function meaning(text){
 const clean=normalize(text);
 const tags=Object.entries(concepts).filter(([,re])=>re.test(clean)).map(([tag])=>tag);
 if(text.includes("?")&&!tags.includes("ask"))tags.push("ask");
 if(/gonderme( |$|yin)|yatirma( |$|yin)|aktarma( |$|yin)|yollama( |$|yin)|dikkat edin|dolandiricilik uyarisi|sikayet ediyorum|tehdit etti|disina cikma/.test(clean))tags.push("caution");
 return tags;
}
export function intent(text,previous=[]){
 const current=meaning(text);
 const prior=previous.slice(-3).map(meaning).filter(t=>!t.includes("caution")&&!t.includes("refuse")).flat();
 const has=(...tags)=>tags.every(tag=>current.includes(tag)||prior.includes(tag));
 const evidence=[];
 if(!current.includes("caution")&&!current.includes("refuse")){
  const near=nearestIntent(text);
  if(near&&!current.includes("ask"))evidence.push(near.label+" · dil benzerliği %"+near.similarity);
  if(current.includes("transfer")&&has("payment","outside"))evidence.push("Emanet dışı ödeme yönlendirmesi");
  if(current.includes("inflate")&&has("bid","collude"))evidence.push("Koordineli teklif şüphesi");
  if(current.includes("mislabel")&&has("proof","missing","claim"))evidence.push("Belgesiz kalite beyanı");
  if(current.includes("threat"))evidence.push("Tehdit veya baskı");
 }
 const severe=current.includes("threat")||current.includes("transfer")&&has("pressure","transfer","outside","payment");
 return {tags:current,evidence,score:evidence.length?(severe?94:68):0};
}
export function digestRoom(messages){
 const latest=new Map(),questions=[],offers=[];
 for(const m of messages){
  if(m.data.offer)offers.push(m);
  if(!m.data.text||m.data.flags?.length)continue;
  const tags=meaning(m.data.text);
  if(tags.includes("caution"))continue;
  if(tags.includes("ask"))questions.push(m);
  for(const [tag,title] of Object.entries({delivery:"Sevkiyat",quality:"Kalite",amount:"Miktar",price:"Fiyat",payment:"Ödeme"})){
   if(tags.includes(tag))latest.set(title,{id:m.id,mine:m.mine,text:m.data.text.slice(0,180),
    stance:tags.includes("ask")?"Soru":tags.includes("refuse")?"İtiraz":tags.includes("agree")?"Olumlu yanıt":"Beyan"});
  }
 }
 const topics=[...latest.entries()];
 const missing=["Sevkiyat","Kalite","Miktar","Fiyat"].filter(x=>!latest.has(x));
 return {topics,missing,questions:questions.length,offers:offers.length};
}
