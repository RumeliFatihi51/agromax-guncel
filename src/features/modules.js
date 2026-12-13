import { translate } from "../i18n/locale.js";
﻿import { platformFeatures, platformPages } from '../../shared/platform.js';
export const modules = [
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
  {id:"fields", label:["Tarlalar","Fields"], pages:["fields","field-insights","satellite","temporal","history","weather"]},
  {id:"architect", label:["Architect","Architect"], pages:["field-studio","intelligence","earth-network","evidence","terra-brain","contradictions","investigation"], aliases:["architect"], extra:["contradictions","investigation"]},
  {id:"twin", label:["Dijital İkiz","Digital Twin"], pages:["twin","scenarios","economics","finance"]},
  {id:"tasks", label:["Saha","Fieldwork"], pages:["tasks","operations","prescriptions","flight","drone-control","drones","reports","mrv"], extra:["drones","reports","mrv"]},
  {id:"assistant", label:["Filiz","Filiz"], pages:["assistant","plant-studio"]},
  {id:"settings", label:["İşletme","Workspace"], pages:["settings","integrations","access","platform"]},
];
export const workspaceSection = page => workspaceSections.find(section => section.pages.includes(page) || section.aliases?.includes(page));
export const operationPages=['seasons','irrigation','nutrition','protection','soil','evaluations'];
export const canonicalPage=id=>operationPages.includes(id)?'operations':id;
