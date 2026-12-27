import { translate } from "../i18n/locale.js";
﻿import { platformFeatures, platformPages } from '../../shared/platform.js';
export const workspaces = [
  ["active-ai","Aktif Zekâ Merkezi","Active Intelligence","Activity"],
  ["macro","Makro Gıda & Kuraklık Merkezi","Macro Food & Drought","Globe2"],
  ["origins","Menşe Pasaportları & QR","Origin passports & QR","ShieldCheck"],
  ["trade", "B2B Ticaret Merkezi", "B2B Trade Center", "ShieldCheck"],
  ["clearing", "Bölgesel Kaynak Takas", "Regional Resource Exchange", "Handshake"],
  ["station-mesh", "Saha Mesh & İstasyon Kontrolü", "Field Mesh & Station Control", "Radar"],
  ["fleet", "Filo İşletim Sistemi", "Fleet Operations", "Truck"],
  ["microclimate", "Mikro-İklim & Don Savunma", "Microclimate & Frost Defense", "CloudSun"],
  ["data-cube", "Veri Birleştirme Küpü", "Data Assimilation Cube", "Layers3"],
  ["growth-twin", "Bitki Büyüme & Çeşit Kıyaslama", "Crop Growth & Cultivar Comparison", "Sprout"],
  ["soil-twin", "Toprak Sağlığı İkizi", "Soil Health Twin", "Layers3"],
  ["solar","Güneş–Su–Tarife Optimizasyonu","Solar irrigation optimizer","CloudSun"],
  ["war-room","4D Zaman Makinesi / War-Room","4D Season War Room","History"],
  ["physics-twin", "4D Fizik İkizi", "4D Physics Twin", "LandPlot"],
  ["season-finance", "Sezon Simülatörü ve Finans Kanıt Merkezi", "Season Simulator and Finance Evidence Center", "ChartNoAxesCombined"],
  ["live-scout", "Canlı Keşif ve Müdahale Provası", "Live Scout and Response Rehearsal", "Radar"],
  ["health-watch","Salgın ve Zararlı Radarı","Crop Health Watch","Radar"],
  ["regional-intelligence", "Bölgesel Tarım Zekâsı", "Regional Crop Intelligence", "Globe"],
  ["vision", "Görüntü ve Öğrenen ML", "Imagery and Learning ML", "ScanLine"],
  ["sensors", "Canlı Saha Sensörleri", "Live Field Sensors", "Activity"],
  ["calibration", "Hibrit Kalibrasyon", "Hybrid Calibration", "SlidersHorizontal"],
  ["impact", "Ekonomi ve MRV", "Economics and MRV", "ChartNoAxesCombined"],
  ["application-center", "Reçete ve Operasyonlar", "Prescriptions and Operations", "MapPinned"],
  ["access", "İnternetsiz Saha", "Offline Fieldwork", "Download"],
  ["cooperative", "Kooperatif Merkezi", "Cooperative Center", "UsersRound"],
  ["assistant", "Filiz Karar Asistanı", "Filiz Decision Assistant", "Sprout"],
];
export const modules = [
  ...workspaces.filter(([id])=>!["access","cooperative","assistant"].includes(id))
    .map(([id,tr,,icon])=>[id,translate(tr),icon,"blue"]),
  ['overview',translate("Genel bakış"),'LayoutDashboard','green'],
  ['terra-brain',translate("Araştırma"),'FlaskConical','green'],
  ['flight',translate("Uçuş planı"),'Navigation','green'],
  ['drone-control','Drone Kontrol','Navigation','green'],
  ['architect','AgroMax Architect','LandPlot','green'],
  ['earth-network',translate("Tarla Ağı"),'Layers3','green'],
  ['plant-studio',translate("Bitki Tanıma"),'ScanLine','green'],
  ['field-studio',translate("3D Saha Stüdyosu"),'LandPlot','green'],
  ['platform','Platform merkezi','Layers3','green'],
  ['fields','Parseller ve analiz','Sprout','green'],
  ...platformFeatures.filter(feature=>feature.id!=='fields').map(feature=>[feature.id,feature.title,feature.icon,feature.group==='assure'?'blue':'green']),
  ['field-insights',translate("Anlaşılır analiz"),'FileCheck2','green'],
  ['history',"Analiz geçmişi",'History','green'],
  ['weather','Hava durumu','CloudSun','blue'],
  ['tasks',translate("Takvim & görevler"),'CalendarDays','orange'],
  ['cooperative',translate("Kooperatif Merkezi"),'UsersRound','blue'],
  ['operations','Sezon ve saha','Leaf','green'],
  ['finance',translate("Maliyet yönetimi"),'Wallet','purple'],
  ['reports',translate("Raporlar"),'ChartNoAxesCombined','blue'],
  ['notifications',translate("Bildirimler"),'Bell','green'],
  ['assistant','Filiz','Sprout','green'],
  ['integrations',translate("Veri bağlantıları"),'Cable','purple'],
  ['settings',translate("Hesap ve işletme"),'ShieldCheck','green'],
];
const legacyPages=new Set(['overview','flight','drone-control','architect','field-studio','terra-brain','plant-studio','fields','field-insights','history','weather','tasks','notifications','assistant','integrations',...platformPages]);
export const availableModules=(commercial=false)=>commercial?modules:modules.filter(([id])=>legacyPages.has(id));
export const workspaceSections = [
  {id:"overview", label:["Genel Bakış","Overview"], pages:["overview","active-ai"]},
  {id:"fields", label:["Tarlalar","Fields"], pages:["fields","field-insights","satellite","weather","regional-intelligence","health-watch","macro","history","temporal","reports"]},
  {id:"architect", label:["Architect","Architect"], pages:["field-studio","intelligence","vision","calibration","earth-network","evidence","terra-brain","contradictions","investigation"], aliases:["architect"], extra:["contradictions","investigation"]},
  {id:"twin", label:["Dijital İkiz","Digital Twin"], pages:["twin","physics-twin","war-room","scenarios","growth-twin","soil-twin","data-cube","microclimate","sensors","solar","season-finance","impact","economics","finance","mrv"], extra:["economics","finance","mrv"]},
  {id:"tasks", label:["Saha","Fieldwork"], pages:["tasks","operations","prescriptions","application-center","fleet","station-mesh","clearing","flight","drone-control","live-scout","access","cooperative","drones"], extra:["drones"]},
  {id:"assistant", label:["Filiz","Filiz"], pages:["assistant","plant-studio"]},
  {id:"settings", label:["İşletme","Workspace"], pages:["settings","integrations","platform","origins","notifications"]},
];
export const workspaceSection = page => workspaceSections.find(section => section.pages.includes(page) || section.aliases?.includes(page));
export const operationPages=['seasons','irrigation','nutrition','protection','soil','evaluations'];
export const canonicalPage=id=>operationPages.includes(id)?'operations':id;
