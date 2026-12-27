import {expect,test} from "@playwright/test";
test("tools below the main workspace remain reachable",async({page,baseURL},info)=>{
  await page.setViewportSize({width:info.project.name==="mobile"?390:1440,height:850});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  for(const [route,selector] of [
    ["overview",".season-home-observations"],
    ["field-insights",".farmer-guide details summary"],
    ["field-studio","details.vision-desk:has-text('Canlı saha sensörleri') > summary"],
    ["flight",".flight-planner-settings"],
    ["assistant",".filiz-center-evidence summary"],
    ["platform",".feature-atlas-chapter:last-child"],
  ]){
    await page.goto("/#"+route+"?field="+"e".repeat(32));
    const tool=page.locator(selector).first();
    await expect(tool).toBeVisible();
    await tool.scrollIntoViewIfNeeded();
    await expect(tool).toBeInViewport();
    if(selector.endsWith("summary")){
      await tool.click();
      await expect(tool.locator("..")).toHaveAttribute("open","");
    }
    if(route==="field-studio")await expect(tool.locator("..").locator(".vision-body, .vision-row, p, form").first()).toBeVisible();
    await page.screenshot({path:info.outputPath(route+"-tools.png"),scale:"css",animations:"disabled"});
  }
});


