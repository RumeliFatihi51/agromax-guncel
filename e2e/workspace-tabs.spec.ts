import { expect,test } from "@playwright/test";

const categories = [
  { name:"Tarlalar", tabs:[
    { name:"Bölgesel Tarım Zekâsı", route:"regional-intelligence", screen:".regional-desk" },
  ] },
  { name:"Architect", tabs:[
    { name:"Görüntü ve ML", route:"vision", screen:".vision-desk" },
    { name:"Hibrit Kalibrasyon", route:"calibration", screen:".zone-desk" },
  ] },
  { name:"Dijital İkiz", tabs:[
    { name:"Sezon Simülatörü", route:"season-finance", screen:".season-finance" },
    { name:"Ekonomi ve MRV", route:"impact", screen:".work-center-tabs" },
    { name:"Canlı Sensörler", route:"sensors", screen:".sensor-overview" },
  ] },
  { name:"Saha", tabs:[
    { name:"Reçete ve Operasyonlar", route:"application-center", screen:".application-desk" },
    { name:"Canlı Keşif", route:"live-scout", screen:".live-scout" },
    { name:"İnternetsiz Saha", route:"access", screen:"[aria-label='İnternetsiz Saha paketi']" },
  ] },
];

test("dedicated workspaces open from their category tabs and keep the selected parcel",async({page,baseURL},info)=>{
  test.setTimeout(110_000);
  const field="e".repeat(32);
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const separator=pair.indexOf("=");
    return {name:pair.slice(0,separator),value:pair.slice(separator+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#fields?field="+field);
  const primary=page.getByRole("navigation",{name:"Ana gezinme"});
  const secondary=page.getByRole("navigation",{name:"Bölüm sekmeleri"});
  for(const category of categories){
    const group=primary.getByRole("button",{name:category.name,exact:true});
    if(info.project.name==="mobile") await page.locator(".agromax-primary-menu").click();
    await group.click();
    for(const item of category.tabs){
      const tab=secondary.getByRole("button",{name:item.name,exact:true});
      if(info.project.name==="mobile") await page.locator(".agromax-section-menu").click();
      await tab.click();
      await expect(page).toHaveURL(new RegExp("#"+item.route+"[?]field="+field));
      await expect(page.locator(".season-home-nav button").filter({hasText:category.name}).first()).toHaveAttribute("aria-current","page");
      await expect(page.locator(".agromax-subnav button").filter({hasText:item.name}).first()).toHaveAttribute("aria-current","page");
      await expect(page.locator(item.screen).first()).toBeVisible();
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
    }
  }
  await expect(page.getByLabel("Saha paketi parseli")).toHaveValue(field);
  await page.locator(".agromax-subnav-bar").screenshot({path:info.outputPath("saha-sekmeleri.png")});
});
