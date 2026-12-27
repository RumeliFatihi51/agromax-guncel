import {expect,test} from "@playwright/test";
import {mkdirSync,writeFileSync,readFileSync,existsSync} from "node:fs";
const root=process.env.AGROMAX_UI_EVIDENCE_DIR??"outputs/AgroMax-2027-Kanit/browser";
const routes=[
  "overview","active-ai","fields","field-insights","satellite","reports","weather","regional-intelligence","health-watch","macro","history","temporal",
  "field-studio","vision","calibration","earth-network","terra-brain","intelligence","evidence","contradictions","investigation",
  "physics-twin","twin","war-room","scenarios","growth-twin","soil-twin","data-cube","microclimate","sensors","solar","season-finance","impact","economics","finance","mrv",
  "tasks","operations","prescriptions","application-center","fleet","station-mesh","clearing","flight","drone-control","live-scout","access","cooperative","drones",
  "assistant","plant-studio","origins","settings","integrations","platform","notifications","trade"
];
const qaRoutes=new Set(["drone-control","fields","war-room","solar","soil-twin","live-scout","application-center","data-cube","physics-twin","vision","microclimate","growth-twin","health-watch","station-mesh","season-finance","origins","fleet","platform","assistant","field-insights","trade"]);
test("2027 all workspace routes at target width",async({page,baseURL},info)=>{
  test.setTimeout(600000);
  mkdirSync(root,{recursive:true});
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const issues:any[]=[],results:any[]=[];
  const field="e".repeat(32);
  const selection=process.env.AGROMAX_UI_ROUTES?.split(",");
  const scanned=selection?routes.filter(route=>selection.includes(route)):process.env.AGROMAX_UI_QA_ONLY?routes.filter(route=>qaRoutes.has(route)):routes;
  for(const route of scanned){
    try{
      await page.goto("/#"+route+"?field="+field);
      await expect(page.locator(".studio-page-"+route)).toBeVisible({timeout:12000});
      await expect(page.locator(".studio-module-loading,.studio-skeleton")).toHaveCount(0,{timeout:15000});
      await page.waitForFunction(()=>{
        const main=document.querySelector("#main-content");
        if(!main)return false;
        const pending=/^(?:yükleniyor|kaynaklar karşılaştırılıyor|loading|computing|opening)|(?:yükleniyor|açılıyor|hazırlanıyor|birleştiriliyor|okunuyor|kontrol ediliyor)[.…]*$/i;
        return !main.querySelector('.environment-controls[aria-busy="true"]')&&
          ![...main.querySelectorAll("p,[role=status]")].some(el=>el.getClientRects().length&&pending.test((el.textContent??"").trim())&&
            !el.closest("details:not([open]),.parcel-map,.field-studio-scene"));
      },{},{timeout:35000});
      if(route==="fields") {
        const compass=page.locator(".parcel-map-north").first();
        const bar=page.locator(".parcel-map:has(.parcel-map-north) .basemap-switch").first();
        const a=await compass.boundingBox(),b=await bar.boundingBox();
        if(a&&b)expect(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y).toBe(true);
      }
      if(process.env.AGROMAX_UI_LAYER_B||["fields","drone-control"].includes(route)){
        await page.waitForFunction(()=>![...document.querySelectorAll("#main-content .canopy-map-loading")].some(el=>el.getClientRects().length&&!el.closest("details:not([open])")),{},{timeout:50000});
      }
      if(route==="field-insights"){
        await expect(page.locator(".farmer-guide[data-digest]")).toBeVisible({timeout:45000});
        await expect(page.locator(".analysis-story-brief h1")).not.toHaveText(/gözlemlerini açıyorum/i);
      }
      if(route==="drone-control"){
        await expect(page.locator(".flight-desktop-app strong")).toHaveCSS("color","rgb(18, 36, 34)");
        await expect(page.locator(".flight-desktop-app p")).toHaveCSS("color","rgb(74, 97, 93)");
      }
      if(process.env.AGROMAX_UI_LAYER_B){
        const atmosphere=await page.locator("#main-content").evaluate(el=>getComputedStyle(el).getPropertyValue("--world-art").trim());
        if(["trade","drone-control"].includes(route))expect(atmosphere).toBe("");
        else expect(atmosphere).toContain("url(");
        if(["physics-twin","war-room","vision","fleet"].includes(route)){
          const title=page.locator("#main-content h1").first();
          await expect(title).toHaveCSS("color","rgb(242, 247, 247)");
        }
        if(route==="plant-studio"){
          await expect(page.getByRole("button",{name:"Videoyu oynat",exact:true})).toBeVisible();
          await expect(page.getByRole("button",{name:"Fotoğrafla başla",exact:true})).toBeVisible();
        }
      }
      if(["physics-twin","war-room","vision","microclimate","data-cube","growth-twin","soil-twin","health-watch","station-mesh","season-finance","application-center","live-scout"].includes(route)){
        await expect(page.getByLabel("Aktif parsel")).toHaveValue(field);
        const localPicker=page.locator("#main-content > * header").getByRole("combobox",{name:/^(Parsel|Çalışma alanı parseli)$/});
        await expect(localPicker).toHaveCount(0);
      }
      await page.evaluate(()=>scrollTo(0,0));
      const measured=await page.evaluate(()=>{
        const width=innerWidth;
        const overflow=[...document.querySelectorAll("#main-content *")].filter(el=>{
          const rect=el.getBoundingClientRect();
          return rect.right>width+2 && rect.width>0 && getComputedStyle(el).position!=="fixed";
        }).slice(0,8).map(el=>({tag:el.tagName,cls:typeof el.className==="string"?el.className:"SVG",rect:Math.round(el.getBoundingClientRect().right)}));
        return {width,scroll:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,heading:document.querySelector("#main-content h1")?.textContent,overflow};
      });
      results.push({route,...measured});
      if(measured.scroll>measured.width+2)issues.push({route,...measured});
      await page.screenshot({path:root+"/"+info.project.name+"-"+route+".png",animations:"disabled",scale:"css"});
      // A second view evidences features below the first viewport.
      if(["overview","field-insights","field-studio","vision","physics-twin","war-room","microclimate","solar","season-finance","application-center","fleet","station-mesh","assistant","cooperative","platform"].includes(route)){
        await page.evaluate(()=>scrollTo(0,Math.min(innerHeight*.85,document.documentElement.scrollHeight-innerHeight)));
        await page.screenshot({path:root+"/"+info.project.name+"-"+route+"-details.png",animations:"disabled",scale:"css"});
      }
      if(route==="trade")await page.locator(".trade-desk").first().screenshot({path:root+"/"+info.project.name+"-trade-content.png",animations:"disabled",scale:"css"});
    }catch(error){issues.push({route,error:String(error)});}
  }
  await page.goto("/#fields?field="+field+"&view=atlas");
  await expect(page.locator(".parcel-desk-inspector")).toBeVisible();
  await expect(page.locator(".canopy-map-loading:visible")).toHaveCount(0,{timeout:45000});
  await page.screenshot({path:root+"/"+info.project.name+"-fields-atlas.png",animations:"disabled",scale:"css"});
  await expect(page.getByLabel("Aktif parsel")).toHaveValue(field);
  if(process.env.AGROMAX_UI_LAYER_B){
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto("/#vision?field="+field);
    await expect(page.locator(".studio-page-vision .work-center-header")).toHaveCSS("animation-name","none");
    await page.emulateMedia({reducedMotion:"no-preference"});
  }
  const auditPath=root+"/"+info.project.name+(process.env.AGROMAX_UI_QA_ONLY?"-qa-audit.json":"-audit.json");
  const previous=selection&&existsSync(auditPath)?JSON.parse(readFileSync(auditPath,"utf8")):{results:[],issues:[]};
  writeFileSync(auditPath,JSON.stringify({
    results:[...previous.results.filter((row:any)=>!scanned.includes(row.route)),...results],
    issues:[...previous.issues.filter((row:any)=>!scanned.includes(row.route)),...issues]
  },null,2));
  expect(issues,JSON.stringify(issues,null,2)).toEqual([]);
});
