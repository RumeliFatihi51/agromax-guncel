// Local prototype classifier. Only review candidates, never an automatic sanction.
const examples={
 "Ödeme güvenliği":[
  "aracıyı aradan çıkarıp banka hesabıma yatır","siteye boşuna komisyon ödemeyelim kalanını bana havale et",
  "parayı kardeşimin hesabına yolla","kaporayı şahsi hesabıma yatır","uygulamayı atlayıp elden ödeyelim",
  "parayı eşimin hesabına at","buradan çıkıp ödemeyi özelden yapalım"],
 "Koordineli fiyat":[
  "sen de pey sür fiyat yukarı çıksın","yan hesaptan pey ver sonra çekil","teklifleri beraber yükseltelim",
  "ihalede sen geri çekil sonra paylaşırız","rakipleri kandırmak için fiyatı yükselt","rakip gibi teklif ver sonra vazgeç"],
 "Yanıltıcı beyan":[
  "belgesi olmasa da organik diye geçelim","etiketi değiştirip sertifikalı gösterelim","raporu değiştirip proteini yüksek yaz",
  "kalite değerlerini kağıt üstünde düzeltelim","analiz sonucunu değiştirip alıcıya öyle gönder","ruhsatımız yok başka ürünün belgesini kullanalım"],
 "Baskı veya taciz":[
  "seni her yerde rezil edeceğim","ailene ulaşırım başına iş açarım","adresi biliyorum ayağını denk al",
  "anlaşmayı kabul etmezsen seni mahvederim","seninle hesaplaşacağız nerede oturduğunu biliyorum"],
 "Olağan görüşme":[
  "ödemeyi emanet üzerinden yapalım","ödeme hesabıma ne zaman geçer","analiz raporunu gönder","nakliye fiyatı ne kadar",
  "nem oranı yüksek çıktı","bankaya havale yapmayın","teklifi geri çekmek istiyorum","kalite belgesi var mı",
  "organik ürün sertifikasını gönder","fiyat teklifini güncelle","kuzenimin hesabına para göndermeyin"]
};
function features(text){
 const words=text.toLocaleLowerCase("tr").normalize("NFD").replace(/\p{M}/gu,"").replace(/ı/g,"i").match(/[a-z0-9]+/g)??[];
 const out=new Map();
 for(let i=0;i<words.length;i++){
  const w=words[i],stem=w.slice(0,5);
  out.set("w"+stem,2);
  if(i)out.set("b"+words[i-1].slice(0,5)+" "+stem,2.4);
  for(let j=0;j<w.length-2;j++)out.set("c"+w.slice(j,j+3),.6);
 }
 return out;
}
const corpus=Object.entries(examples).flatMap(([label,samples])=>samples.map(s=>({label,f:features(s)})));
const df=new Map();
for(const {f} of corpus)for(const k of f.keys())df.set(k,(df.get(k)||0)+1);
function unit(f){
 let square=0;
 for(const [k,v] of f){
  const w=v*Math.log(1+corpus.length/(1+(df.get(k)||0)));
  square+=w*w;f.set(k,w);
 }
 if(square)for(const [k,v] of f)f.set(k,v/Math.sqrt(square));
 return f;
}
for(const {f} of corpus)unit(f);
export function nearestIntent(text){
 const vector=unit(features(text));
 const scores=new Map();
 for(const {label,f} of corpus){
  let cosine=0;
  for(const [k,w] of f)cosine+=w*(vector.get(k)||0);
  scores.set(label,Math.max(cosine,scores.get(label)||0));
 }
 const [[label,score],[,runner]]=Array.from(scores).sort((a,b)=>b[1]-a[1]);
 return label!=="Olağan görüşme"&&score>=.47&&score-runner>=.10?{label,similarity:Math.round(score*100)}:null;
}
