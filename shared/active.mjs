const normalizedCode=value=>String(value??"").normalize("NFKC").trim().toLocaleLowerCase("tr").replace(/\s+/g," ");
export function matchesProduct(plan,product){
 const id=plan.product_id??plan.productId;
 if(id)return id===product.id;
 const code=normalizedCode(plan.productCode??plan.name);
 return !!code&&(code===normalizedCode(product.id)||code===normalizedCode(product.name));
}
export function prioritize(field,signal={},regional,health,vision,market,catalog,now=Date.now()){
 const rows=new Map(),id=field.id;
 function add(page,priority,source,reason,options={}){
  const key=id+"/"+page;
  if(!rows.has(key))rows.set(key,{key,field:id,name:field.name,page,priority,source,reason,options,demo:field.demo||signal.demo});
 }
 const frost=signal.climate?.frost;
 if(signal.climate?.synthetic===false&&Date.parse(frost?.until)>now&&Date.parse(frost.from)<=now+86400000)
 add("microclimate",100,"Mikro-iklim","Don penceresi yaklaşıyor. Çukur hücrelerde sıcaklığı doğrula. "+frost.from);
 const moisture=Number(signal.sensor?.moisture);
 if(moisture>=0&&moisture<.18&&signal.sensor?.moisture!=null)
 add("sensors",90,"Sensör · "+signal.sensor.at,"Hacimsel nem %"+(100*moisture).toFixed(1)+". Referans %18 altında. Kök derinliğinde kontrol et.");
 if(regional?.alert)add("regional-intelligence",85,"Bölgesel Tarım Zekâsı","Benzer koşullarda su stresi sinyali var. Kök nemini doğrula.");
 if(!health?.sample&&health?.weekly?.some(w=>["disease","pest"].includes(w.category)&&w.range&&w.range!=="0"))
 add("health-watch",70,"Bölgesel saha kayıtları","Paylaşıma açık haftalık kayıtları incele. Yerel belirtileri karşılaştır.");
 const job=vision?.jobs?.find(j=>j.origin==="field"&&j.kind==="infer"&&j.state==="succeeded"&&j.result?.regions>0&&Date.parse(j.createdAt)>now-86400000*3);
 if(job)add("vision",75,"Görüntü ML",job.result.regions+" aday bölge bulundu. Haritada doğrula.");
 if(signal.soil?.reference===false&&signal.soil.risks?.length)
 add("soil-twin",65,"Toprak ikizi","Uzun vadeli riskler · "+signal.soil.risks.join(", ")+". Tahlili kontrol et.");
 for(const {plan:p,id:plan} of signal.plans??[]){
  const delta=Date.parse(p.day+"T00:00:00+03:00")-now;
  if(p.solar?.hours.some(h=>delta+h*3600000>=-3600000&&delta+h*3600000<3600000)&&p.solar.standard*100>p.costMinor)
   add("solar",80,"Onaylı güneş planı","Ekonomik sulama saati. Nem ve kuyu seviyesini doğrula.");
  if(!["nutrition","protection"].includes(p.kind)||p.currency!=="TRY"||p.quantity<=0)continue;
  for(const lot of market?.lots??[]){
   const product=catalog?.products.find(x=>x.id===lot.product);
   if(!product||lot.own||!lot.verified||lot.mode!=="spot"||lot.stock<p.quantity||lot.price*p.quantity>=p.costMinor||
    product.unit!==({L:"litre",l:"litre",kg:"kg"})[p.unit]||product.branch!==(p.kind==="nutrition"?"Gübre ve toprak düzenleyici":"Bitki koruma ve biyolojik girdiler")||
    !matchesProduct(p,product))continue;
   add("trade",50,"2A × Spot pazar",product.name+" için reçete bütçesinin altında birim fiyat. Lot büyüklüğü ve uygunluğu incele.",{view:"lot",plan:lot.id});
  }
 }
 if(rows.has(id+"/sensors")&&rows.has(id+"/regional-intelligence")){
  const moistureAlert=rows.get(id+"/sensors");
  moistureAlert.reason+=" Bölgesel stres uyarısı da bu kontrolü destekliyor.";
  moistureAlert.source+=" × Bölgesel Tarım Zekâsı";
  moistureAlert.priority=95;
  rows.delete(id+"/regional-intelligence");
 }
 return [...rows.values()];
}
