import { readFile } from "node:fs/promises";
import { expect,test } from "@playwright/test";
import type { Locator,Page } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

const field="8".repeat(32);
const path="/api/v1/fields/"+field+"/learning/pilot";
const today=()=>new Date().toISOString().slice(0,10);
const date=()=>addDays(today(),-2);

test.beforeEach(async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_LEARNING_EVIDENCE_BROWSER!=="true","Requires separate evidence fixture.");
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  const cookies=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const index=pair.indexOf("=");
    return {name:pair.slice(0,index),value:pair.slice(index+1),url:baseURL!};
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+field);
  await expect(pilot(page)).toBeVisible();
});

const pilot=(page:Page)=>page.getByRole("region",{name:"Tarla karar pilotu"});
const workbook=(page:Page)=>pilot(page).locator(".pilot-readiness");
async function expand(page:Page,title:string,selector:string) {
  await pilot(page).getByText(title,{exact:true}).click();
  const result=pilot(page).locator(selector);
  await expect(result).toHaveAttribute("open","");
  return result;
}
async function downloadJson(page:Page,button:Locator,name:RegExp) {
  const evidence=page.waitForEvent("download");
  await button.click();
  const result=await evidence;
  expect(result.suggestedFilename()).toMatch(name);
  return JSON.parse(await readFile((await result.path())!,"utf8"));
}

test("presents weather gaps and competing irrigation measurements with the exact source versions",async({page})=>{
  await expand(page,"Bu tarlanın hangi verileri hazır?",".pilot-readiness");
  const checklist=workbook(page);
  const horizons=checklist.getByRole("table",{name:"Tahmin sürelerinin hazırlığı"});
  await expect(horizons.getByRole("rowheader",{name:"7 gün",exact:true})).toBeVisible();
  await expect(checklist.getByRole("heading",{name:"Günlük uygulanan sulama"})).toBeVisible();
  const sourceDay=date();
  const agreement=await expand(page,"Aynı günün kayıtları uyuşuyor mu?",".pilot-agreement");
  await expect(agreement.getByText("Bir saha kaydını kontrol et")).toBeVisible();
  const conflicts=agreement.getByRole("table",{name:"Uyuşmayan günlük kaynaklar"});
  await expect(conflicts.getByRole("rowheader",{name:/Uygulanan sulama/})).toHaveCount(1);
  await expect(conflicts.getByText("Bir kayıtta sulama sıfır.")).toBeVisible();
  const report=await downloadJson(page,agreement.getByRole("button",{name:"Kaynak karşılaştırmasını indir"}),
    /^agromax-kaynak-karsilastirma-[0-9a-f]{10}\.json$/);
  const disagreement=report.issues.find((issue:{kind:string})=>issue.kind==="irrigation");
  expect(disagreement.day).toBe(sourceDay);
  expect(disagreement.low.value).toBe(0);
  expect(disagreement.high.value).toBe(4);
  expect(disagreement.low.source.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(disagreement.high.source.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(report.next.sourceIds).toHaveLength(2);
  await agreement.getByRole("button",{name:"Kayıt düzeltme ekranını aç"}).click();
  const corrections=pilot(page).locator(".source-correction");
  const select=corrections.getByLabel("Veri sürümü");
  await expect(corrections).toHaveAttribute("open","");
  await expect(select.locator(`option[value="${disagreement.high.source.id}"]`)).toHaveCount(1);
  await select.selectOption(disagreement.high.source.id);
  await corrections.getByRole("button",{name:"Kaynak ve değişiklik geçmişini aç"}).click();
  const lineage=corrections.getByRole("region",{name:"Kaynak sürüm geçmişi"});
  await expect(lineage.getByText("Bu kayıt için sürüm değişikliği bulunmuyor.")).toBeVisible();
  const downloaded=await downloadJson(page,lineage.getByRole("button",{name:"Sürüm kayıtlarını indir"}),
    /^agromax-veri-gecmisi-[0-9a-f]{8}\.json$/);
  expect(downloaded.source.id).toBe(disagreement.high.source.id);
  expect(downloaded.source.rows).toEqual([{date:sourceDay,gross_mm:4}]);

  await corrections.getByLabel("Düzeltilmiş CSV dosyası").setInputFiles({
    name:"corrected-irrigation.csv",mimeType:"text/csv",buffer:Buffer.from("date,gross_mm\n"+sourceDay+",0"),
  });
  await corrections.getByLabel("Düzeltme gerekçesi").fill("İzole arayüz sınamasında okunan brüt su düzeltmesi.");
  await corrections.getByLabel("Düzeltilen dosyayı kullanma iznim var.").check();
  await corrections.getByRole("button",{name:"Değişiklikleri karşılaştır"}).click();
  await expect(corrections.getByText("1 değer değişti · 0 yeni satır · 0 eksik satır")).toBeVisible();
  await corrections.getByText("Önceki ve düzeltilmiş değerler",{exact:true}).click();
  await expect(corrections.getByRole("cell",{name:"Sulama (mm) 4 → 0"})).toBeVisible();
  // The unit suite checks the version publication and redraw races. Both browser projects inspect the same baseline.
  await expect(corrections.getByRole("button",{name:"Düzeltilen sürümü kaydet"})).toBeEnabled();
});

test("creates a dated and downloadable packet and can reopen it after reloading",async({page},info)=>{
  const changes=await expand(page,"İki tarla kararı arasında ne değişti?",".decision-change");
  await expect(changes.getByText(/Önceki karar ·/)).toBeVisible();
  await expect(changes.getByText(/Seçili karar ·/)).toBeVisible();
  await changes.getByRole("button",{name:"Önceki kararın arşivini aç"}).click();
  await expect(pilot(page).getByRole("button",{name:"Güncel pilotu aç"})).toBeVisible();
  const readiness=await expand(page,"Karar günü hangi veriler hazırdı?",".pilot-readiness");
  await expect(readiness.getByText(/Karar anındaki kaynaklar/)).toBeVisible();
  const historicalAgreement=await expand(page,"Aynı günün kayıtları uyuşuyor mu?",".pilot-agreement");
  await expect(historicalAgreement.getByText("Doğrudan karşılaştırılabilen kayıt yok")).toBeVisible();
  await expect(historicalAgreement.getByRole("button",{name:"Kayıt düzeltme ekranını aç"})).toHaveCount(0);
  await pilot(page).getByText("Karar günü hangi veriler hazırdı?",{exact:true}).click();

  const packet=await expand(page,"Kararı ve kaynaklarını paketle",".study-packet");
  const title="İzole kaynak paketi · "+info.project.name;
  await packet.getByLabel("Sezon defterinin bir bölümünü ekle").check();
  await packet.getByLabel("Sezon bölümünün ilk günü").fill(addDays(today(),-4));
  await packet.getByLabel("Sezon bölümünün son günü").fill(addDays(today(),-3));
  await packet.getByRole("button",{name:"Kaynak paketini önizle"}).click();
  const sources=packet.getByRole("table",{name:"Paketin kaynakları"});
  await expect(sources.getByRole("cell",{name:"Su dengesi",exact:true})).toBeVisible();
  await expect(sources.getByRole("cell",{name:"Sezon defteri",exact:true})).toBeVisible();
  await packet.getByLabel("Paket adı").fill(title);
  await packet.getByRole("button",{name:"Paketi kaydet"}).click();
  const archived=packet.getByRole("region",{name:"Kayıtlı araştırma paketi"});
  await expect(archived.getByRole("heading",{name:title})).toBeVisible();
  const report=await downloadJson(page,archived.getByRole("button",{name:"Kaynak paketini indir"}),
    /^agromax-arastirma-[0-9a-f]{8}\.json$/);
  expect(report.title).toBe(title);
  expect(report.payload.decisionCutoff.slice(0,10)).toBe(addDays(today(),-3));
  expect(report.payload.nodes.find((node:{kind:string})=>node.kind==="ledger")).toBeTruthy();
  expect(report.payload.links.length).toBeGreaterThan(3);
  expect(report.payload.digest).toMatch(/^[0-9a-f]{64}$/);
  const fetched=await page.request.get(path+"/study-packets/"+report.id);
  expect(fetched.ok()).toBeTruthy();
  expect((await fetched.json()).record.payload.digest).toBe(report.payload.digest);
  // Browser starts on the current decision after reload, so reopen the earlier version through the same route.
  await page.reload();
  await expect(pilot(page)).toBeVisible();
  const difference=await expand(page,"İki tarla kararı arasında ne değişti?",".decision-change");
  await difference.getByRole("button",{name:"Önceki kararın arşivini aç"}).click();
  await expect(pilot(page).getByRole("button",{name:"Güncel pilotu aç"})).toBeVisible();
  const reopened=await expand(page,"Kararı ve kaynaklarını paketle",".study-packet");
  await reopened.getByText("Kaydedilmiş paketler",{exact:true}).click();
  await reopened.getByRole("button",{name:new RegExp(title)}).click();
  await expect(reopened.getByRole("region",{name:"Kayıtlı araştırma paketi"}).getByRole("heading",{name:title})).toBeVisible();
});

function probeCsv(day:string,bad=false) {
  return ["probe,captured_at,top_cm,bottom_cm,moisture,unit,status",...["prob-1","prob-2"].flatMap(probe=>
    ["16:10:00Z","16:40:00Z"].flatMap(time=>{
      const first=[probe,day+"T"+time,"0","40",probe==="prob-1"?"20":"24","%","good"].join(",");
      const second=[probe,day+"T"+time,"40","100",probe==="prob-1"?"0.27":"0.25","m3/m3","good"].join(",");
      return bad?[first]:[first,second];
    }))].join("\n");
}

test("withholds incomplete probe profiles and saves a calibrated, depth-complete observation",async({page},info)=>{
  const area=await expand(page,"Prob kayıtlarından kök profili oluştur",".probe-intake");
  const testDay=addDays(today(),info.project.name==="desktop"?-2:-1);
  await area.getByLabel("Veri kaynağı").fill("İzole prob istasyonu · "+info.project.name);
  await area.getByLabel("Ölçüm yöntemi").fill("İzole hacimsel nem probu");
  await area.getByLabel("Yerleşim planı referansı").fill("İki izole ölçüm bölgesinin krokisi");
  await area.getByText("Ölçüm bölgeleri ve prob konumları",{exact:true}).click();
  for (const [index,coordinates] of [["1",["27.502","41.252"]],["2",["27.504","41.254"]]] as const) {
    const group=area.getByRole("group",{name:"Prob "+index,exact:true});
    await group.getByLabel("Boylam").fill(coordinates[0]);
    await group.getByLabel("Enlem").fill(coordinates[1]);
    await group.getByLabel("Kalibrasyon kaydı").fill("İzole-CAL-"+index);
    await group.getByLabel("Doğruluk (yüzde puan)").fill(index);
    await group.getByLabel("Kalibrasyon başlangıcı").fill(addDays(testDay,-30));
    await group.getByLabel("Geçerlilik sonu").fill(addDays(testDay,45));
  }
  await area.getByLabel("Dosyayı ve cihaz konumlarını kullanma iznim var.").check();
  const csv=area.getByLabel("Prob okumaları CSV dosyası");
  const inspect=area.getByRole("button",{name:"Probları ve katmanları kontrol et"});
  const save=area.getByRole("button",{name:"Uygun ölçümleri kaydet"});
  await csv.setInputFiles({name:"partial.csv",mimeType:"text/csv",buffer:Buffer.from(probeCsv(testDay,true))});
  await inspect.click();
  await expect(area.getByText("0 gün kullanıma hazır")).toBeVisible();
  await expect(save).toHaveCount(0);
  await csv.setInputFiles({name:"complete.csv",mimeType:"text/csv",buffer:Buffer.from(probeCsv(testDay))});
  await inspect.click();
  await expect(area.getByText(/8 işlenen okuma · 100 cm kayıtlı kök derinliği/)).toBeVisible();
  await expect(area.getByRole("cell",{name:"Tam profil",exact:true})).toBeVisible();
  await save.click();
  await expect(area.getByText("Ölçümler kaydedildi",{exact:true})).toBeVisible();
  await area.getByText("Önceki prob çalışmaları",{exact:true}).click();
  await area.getByRole("button",{name:new RegExp("İzole prob istasyonu · "+info.project.name)}).click();
  const frozen=area.getByRole("region",{name:"Prob çalışmasının kayıtlı girdileri"});
  const written=await downloadJson(page,frozen.getByRole("button",{name:/indir/i}),/^agromax-prob-[0-9a-f]{8}\.json$/);
  expect(written.archive.days[0].day).toBe(testDay);
  expect(written.archive.days[0].layers).toHaveLength(2);
  expect(written.archive.soil.rootCm).toBe(100);
  expect(written.archive).toHaveProperty("digest");
});
