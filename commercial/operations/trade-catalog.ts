import {z} from "zod";
import {issue} from "./trade-core";

export const qualities={
  moisture:{label:"Nem (%)",min:0,max:100}, protein:{label:"Protein (%)",min:0,max:100},
  testWeight:{label:"Hektolitre (kg/hl)",min:0,max:120}, caliber:{label:"Kalibre (mm)",min:0,max:2000},
  purity:{label:"Saflık (%)",min:0,max:100}, oil:{label:"Yağ (%)",min:0,max:100},
  germination:{label:"Çimlenme (%)",min:0,max:100}, fat:{label:"Yağ (%)",min:0,max:100},
  brix:{label:"Brix",min:0,max:100}, dryMatter:{label:"Kuru madde (%)",min:0,max:100},
  temperature:{label:"Sıcaklık (°C)",min:-80,max:80}, hours:{label:"Çalışma saati",min:0,max:100000},
  productionYear:{label:"Üretim yılı",min:1990,max:2100},
} as const;
export const qualityKey=z.enum(Object.keys(qualities) as [keyof typeof qualities,...(keyof typeof qualities)[]]);
export const units=["kg","adet","litre","dk","ton","saat","da","km"] as const;
const commodityKeys=["wheat","barley","corn","sunflower","rice","fruit","vegetable","equipment","other"] as const;
export const productShape=z.object({id:z.string().regex(/^[a-z0-9-]{3,80}$/),category:z.string().trim().min(2).max(60),
  branch:z.string().trim().min(2).max(65),name:z.string().trim().min(2).max(85),
  unit:z.enum(units),commodity:z.enum(commodityKeys),quality:z.array(qualityKey).max(10),active:z.boolean().default(true)}).strict();
export type Product=z.infer<typeof productShape>;
const definitions=[
  ["Hububat ve Tahıllar","Buğday","kg","wheat",["moisture","protein","testWeight","purity"],"Ekmeklik buğday|Makarnalık buğday|Kırmızı sert buğday|Beyaz sert buğday|Yumuşak buğday|Siyez|Kavılca|Spelt|Karakılçık|Durum irmik nesli"],
  ["Hububat ve Tahıllar","Arpa ve diğer tahıllar","kg","barley",["moisture","protein","testWeight"],"Yemlik arpa|Maltlık arpa|Çıplak arpa|Çavdar|Tritikale|Beyaz yulaf|Siyah yulaf|Sorgum|Darı|Karabuğday|Kinoa|Teff"],
  ["Hububat ve Tahıllar","Mısır ve çeltik","kg","other",["moisture","testWeight","purity"],"Dane mısır|Sarı mısır|Beyaz mısır|Patlak mısır|Silajlık mısır|Osmancık çeltik|Baldo çeltik|Basmati çeltik|Japonica çeltik|Kepekli pirinç|Kırık pirinç"],
  ["Bakliyat","Kuru baklagiller","kg","other",["moisture","protein","caliber","purity"],"Koçbaşı nohut|Küçük dane nohut|Siyah nohut|Yeşil mercimek|Kırmızı mercimek|Sarı mercimek|Beluga mercimeği|Dermason fasulye|Horoz fasulye|Barbunya|Kuru bezelye|Kuru bakla|Maş fasulyesi|Börülce|Soya fasulyesi|Lupin"],
  ["Yağlı Tohumlar","Yağlık ve çerezlik","kg","other",["moisture","oil","purity"],"Yağlık ayçiçeği|Yüksek oleikli ayçiçeği|Çerezlik ayçiçeği|Kanola|Aspir|Susam|Keten tohumu|Kenevir tohumu|Hardal tohumu|Çörekotu|Yer fıstığı|Haşhaş tohumu"],
  ["Endüstriyel Bitkiler","Lif ve şeker","kg","other",["moisture","dryMatter","brix"],"Şeker pancarı|Şeker kamışı|Kütlü pamuk|Lif pamuk|Keten lifi|Kenevir lifi|Kurutulmuş şerbetçiotu|Endüstriyel hindiba"],
  ["Endüstriyel Bitkiler","Tıbbi ve aromatik","kg","other",["moisture","purity"],"Kekik|Lavanta|Adaçayı|Biberiye|Defne yaprağı|Tıbbi nane|Melisa|Papatya|Kimyon|Anason|Rezene|Kişniş|Ihlamur"],
  ["Meyve ve Sebze","Çekirdekli meyveler","kg","fruit",["caliber","brix","dryMatter"],"Şeftali|Nektarin|Kayısı|Kiraz|Vişne|Erik|Çağla|Zerdali"],
  ["Meyve ve Sebze","Sert ve narenciye","kg","fruit",["caliber","brix"],"Elma|Armut|Ayva|Portakal|Mandalina|Limon|Greyfurt|Turunç|Nar|Trabzon hurması|Kivi|Avokado|Muz|Kestane"],
  ["Meyve ve Sebze","Üzümsü ve kavun grubu","kg","fruit",["caliber","brix"],"Sofralık üzüm|Şaraplık üzüm|Kurutmalık üzüm|Çilek|Ahududu|Böğürtlen|Yaban mersini|Dut|İncir|Kavun|Karpuz|Frenk üzümü"],
  ["Meyve ve Sebze","Meyvesi tüketilen sebzeler","kg","vegetable",["caliber","brix"],"Sofralık domates|Salçalık domates|Çeri domates|Dolmalık biber|Kapya biber|Sivri biber|Patlıcan|Salatalık|Sakız kabak|Bal kabağı|Bamya|Taze fasulye|Taze bezelye"],
  ["Meyve ve Sebze","Yapraklı, kök ve yumru","kg","vegetable",["caliber","dryMatter"],"Patates|Tatlı patates|Kuru soğan|Kırmızı soğan|Sarımsak|Havuç|Pancar|Turp|Kereviz|Pırasa|Ispanak|Pazı|Marul|Roka|Beyaz lahana|Kırmızı lahana|Karnabahar|Brokoli|Enginar|Kuşkonmaz|Maydanoz|Dereotu"],
  ["Zeytin, Zeytinyağı ve Kuruyemiş","Zeytin ve yağ","litre","other",["oil","purity"],"Naturel sızma zeytinyağı|Naturel birinci zeytinyağı|Riviera zeytinyağı|Soğuk sıkım ayçiçek yağı|Susam yağı|Ceviz yağı"],
  ["Zeytin, Zeytinyağı ve Kuruyemiş","Sofralık zeytin ve iç ürün","kg","other",["caliber","moisture","oil"],"Yeşil sofralık zeytin|Siyah sofralık zeytin|Yağlık zeytin|Kabuklu fındık|İç fındık|Kabuklu ceviz|İç ceviz|Badem|Antep fıstığı|Kabak çekirdeği|Leblebilik nohut|Çam fıstığı"],
  ["Fide, Fidan ve Tohum","Fide ve fidan","adet","other",[],"Domates fidesi|Aşılı domates fidesi|Biber fidesi|Patlıcan fidesi|Çilek fidesi|Karpuz fidesi|Salatalık fidesi|Marul fidesi|Zeytin fidanı|Ceviz fidanı|Badem fidanı|Elma fidanı|Armut fidanı|Kiraz fidanı|Nar fidanı|Asma fidanı|Fındık fidanı|Lavanta fidesi"],
  ["Fide, Fidan ve Tohum","Sertifikalı tohum adayı","kg","other",["germination","purity","moisture"],"Buğday tohumu|Arpa tohumu|Mısır tohumu|Ayçiçeği tohumu|Kanola tohumu|Çeltik tohumu|Nohut tohumu|Mercimek tohumu|Yonca tohumu|Fiğ tohumu|Patates tohumluğu|Yem bezelyesi tohumu"],
  ["Yem ve Hayvancılık","Yem ve hayvansal ürün","kg","other",["moisture","protein","fat"],"Yonca balyası|Buğday samanı|Arpa samanı|Mısır silajı|Fiğ otu|Yem bezelyesi|Soya küspesi|Ayçiçeği küspesi|Pamuk küspesi|Kepek|Besi yemi|Süt yemi|Kanatlı yemi|Yem peleti|Yemlik mısır|Ham süt|Yapağı|Bal"],
  ["Bitki Besleme ve Koruma","Gübre ve toprak düzenleyici","kg","other",["purity","moisture"],"Üre|Amonyum sülfat|Kalsiyum amonyum nitrat|DAP|MAP|Potasyum sülfat|Potasyum nitrat|Magnezyum sülfat|Kalsiyum nitrat|NPK 15-15-15|NPK 20-20-0|Humus|Kompost|Solucan gübresi|Leonardit|Tarım kireci|Jips|Kükürt"],
  ["Bitki Besleme ve Koruma","Bitki koruma ve biyolojik girdiler","litre","other",["purity"],"Kayıtlı fungisit|Kayıtlı insektisit|Kayıtlı herbisit|Mikrobiyal gübre|Biyolojik mücadele ürünü|Bitki gelişim düzenleyici|Yaprak mikro besin karışımı|Sıvı organik gübre"],
  ["Ekipman, Sulama ve Hassas Tarım","Sulama ve sensör","adet","equipment",[],"Damla sulama hattı|Damlatıcı|Yağmurlama başlığı|Pivot sulama ünitesi|Debimetre|Basınç sensörü|Toprak nem sensörü|EC sensörü|Yağışölçer|Meteoroloji istasyonu|Solenoid vana|Disk filtre|Akıllı sulama kontrolörü|Güneş pompası"],
  ["Ekipman, Sulama ve Hassas Tarım","Makineler ve İHA","adet","equipment",["hours"],"Traktör|Biçerdöver|Yağlık ayçiçeği tablası|Mısır tablası|Mibzer|Pnömatik hassas mibzer|Gübre serpme makinesi|Pülverizatör|Balya makinesi|Pulluk|Kültivatör|Rotovatör|İlaçlama İHA|Haritalama İHA|Tarım römorku|Patates hasat makinesi"],
  ["Depo, Silo ve Nakliye","Kapasite hizmetleri","saat","equipment",["temperature"],"Traktör hizmeti|Biçerdöver hizmeti|Keşif İHA hizmeti|Soğuk hava kapasitesi|Silo kapasitesi|Kuru depo kapasitesi|Paketleme hattı|Frigorifik nakliye|Dökme yük nakliyesi|Paletli nakliye|Ön soğutma|Depo yükleme"],
] as const;
export const provinces="Adana|Adıyaman|Afyonkarahisar|Ağrı|Amasya|Ankara|Antalya|Artvin|Aydın|Balıkesir|Bilecik|Bingöl|Bitlis|Bolu|Burdur|Bursa|Çanakkale|Çankırı|Çorum|Denizli|Diyarbakır|Edirne|Elazığ|Erzincan|Erzurum|Eskişehir|Gaziantep|Giresun|Gümüşhane|Hakkari|Hatay|Isparta|Mersin|İstanbul|İzmir|Kars|Kastamonu|Kayseri|Kırklareli|Kırşehir|Kocaeli|Konya|Kütahya|Malatya|Manisa|Kahramanmaraş|Mardin|Muğla|Muş|Nevşehir|Niğde|Ordu|Rize|Sakarya|Samsun|Siirt|Sinop|Sivas|Tekirdağ|Tokat|Trabzon|Tunceli|Şanlıurfa|Uşak|Van|Yozgat|Zonguldak|Aksaray|Bayburt|Karaman|Kırıkkale|Batman|Şırnak|Bartın|Ardahan|Iğdır|Yalova|Karabük|Kilis|Osmaniye|Düzce".split("|");
export const normalizeMarket=(x:string)=>x.toLocaleLowerCase("tr").normalize("NFKD").replace(/\p{M}/gu,"").replace(/ı/g,"i");
const idFor=(name:string)=>normalizeMarket(name).replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
export const catalog:Product[]=definitions.flatMap(([category,branch,unit,family,keys,names])=>
  names.split("|").map(name=>({id:idFor(name),name,category,branch,unit,
    commodity:/mısır/i.test(name)&&category==="Hububat ve Tahıllar"?"corn":/çeltik|pirinç/i.test(name)?"rice":/ayçiçeği/i.test(name)&&category==="Yağlı Tohumlar"?"sunflower":family,
    quality:[...keys,"productionYear"],active:true})));
export function validateQuality(product:Product,values:Record<string,number>){
  for(const [k,value] of Object.entries(values)){
    const key=qualityKey.safeParse(k);
    if(!key.success||!product.quality.includes(key.data)||value<qualities[key.data].min||value>qualities[key.data].max)
      throw issue("Kalite değeri ürün şablonuyla uyumlu değil.");
  }
}
