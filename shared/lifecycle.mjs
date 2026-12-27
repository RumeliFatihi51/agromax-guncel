export const lifecyclePages={
 twin:"dynamic-twin","physics-twin":"physics-twin",scenarios:"water-balance","war-room":"war-room",
 economics:"roi-mrv",finance:"roi-mrv",impact:"roi-mrv",mrv:"mrv","season-finance":"season-finance",
 prescriptions:"application-center","application-center":"application-center",
 "growth-twin":"growth-twin","soil-twin":"soil-twin",microclimate:"microclimate","data-cube":"data-cube",vision:"vision",fleet:"fleet","station-mesh":"station-mesh",clearing:"clearing",solar:"solar","health-watch":"health-watch",trade:"trade",origins:"origins",macro:"macro"
};
export function lifecycleTarget(path,body){
 const organization=/^(?:\/api\/)?v1\/(fleet|clearing|market|trade|deals|origins|macro)(?:\/|$)/.exec(path);
 if(organization&&organization[1]==="deals"&&/\/deals\/origins(?:\/|$)/.test(path))return {field:undefined,module:"origins"};
 if(organization)return {field:undefined,module:({market:"trade",deals:"trade"})[organization[1]]??organization[1]};
 const twin=/^(?:\/api\/)?v1\/fields\/([a-f0-9]{32})\/learning\/(dynamic-twin|season-twin)(?:\/|$)/.exec(path);
 if(twin)return {field:twin[1],module:twin[2]};
 const m=/^(?:\/api\/)?v1\/fields\/([a-f0-9]{32})\/(water-balance|physics-twin|war-room|roi-mrv|season-finance|application-plans|agronomy|environment|vision|station-mesh|health-watch)(?:\/([^/?]+))?/.exec(path);
 if(!m)return null;
 const [,field,route,kind]=m;
 const module=route==="agronomy"?({growth:"growth-twin",soil:"soil-twin"})[kind]:
 route==="environment"?({climate:"microclimate",cube:"data-cube"})[kind]:
 route==="application-plans"?(body?.action==="createSolar"?"solar":"application-center"):
 route==="roi-mrv"&&(body?.kind==="mrv"||body?.request?.kind==="mrv")?"mrv":route;
 return module?{field,module}:null;
}
