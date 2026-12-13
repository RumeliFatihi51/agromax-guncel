// Local QA against an isolated, seeded AgroMax guest workspace. Does not save or mutate records.
import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const baseUrl=process.env.AGROMAX_QA_URL || 'http://127.0.0.1:5173';
await fs.mkdir('data',{recursive:true});
const browser=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-webgl']});
const errors=[];
try {
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>localStorage.setItem('agromax.locale','tr'));
await page.goto(baseUrl+'/#field-studio');
await expect(page.locator('.signature-summary')).toBeVisible();
await expect(page.locator('.signature-measure')).toContainText('0,685');
await expect(page.getByRole('heading',{name:'3D Saha Stüdyosu',exact:true})).toHaveCount(0);
await page.getByRole('combobox',{name:'İndeks',exact:true}).selectOption('NDMI');
await expect(page.locator('.signature-measure')).toContainText('NDMI');
const dates=page.getByRole('combobox',{name:'Gözlem tarihi',exact:true});
const values=await dates.locator('option').evaluateAll(opts=>opts.map(o=>o.value));
await dates.selectOption(values[1]);
await expect(dates).toHaveValue(values[1]);
await page.getByRole('slider',{name:'Gözlem zaman çizgisi',exact:true}).fill('0');
await expect(dates).toHaveValue(values[values.length-1]);
for(const [label,panel] of [['Kaynaklar','layers'],['İndeks ve nokta okuması','index'],['Ürün ve sezon','season'],['Saha faaliyetleri','tasks'],['Saha gözlemleri','observations'],['Kök bölgesi su dengesi','water']]){
 await page.locator('.signature-toolrail').getByRole('button',{name:label,exact:true}).click();
 await expect(page.locator('#signature-inspector')).toHaveAttribute('data-panel',panel);
 await page.keyboard.press('Escape');
 await expect(page.locator('#signature-inspector')).toHaveCount(0);
}
await page.getByRole('button',{name:'Tarih farkı',exact:true}).click();
await expect(page.locator('#signature-inspector')).toHaveAttribute('data-panel','change');
await page.getByRole('button',{name:'Bölgeler',exact:true}).click();
await expect(page.locator('#signature-inspector')).toHaveAttribute('data-panel','zones');
await page.getByRole('button',{name:'Paneli kapat',exact:true}).click();
await page.getByRole('button',{name:'Doğal renk',exact:true}).click();
await page.getByRole('button',{name:'3D sütun',exact:true}).click();
await expect(page.getByRole('button',{name:'3D sütun',exact:true})).toHaveAttribute('aria-pressed','true');
await page.getByRole('button',{name:'İndeks yüzeyi',exact:true}).click();
await page.getByRole('combobox',{name:'İndeks',exact:true}).selectOption('NDVI');
await dates.selectOption(values[0]);
await page.getByRole('combobox',{name:'Saha stüdyosu parseli',exact:true}).selectOption({index:1});
await expect(dates.locator('option')).toHaveCount(8);
await page.getByRole('combobox',{name:'Saha stüdyosu parseli',exact:true}).selectOption({index:0});
await page.getByRole('button',{name:'Kaynaklar',exact:true}).click();
await page.getByRole('button',{name:'Drone dosyalarını yönet',exact:true}).click();
await expect(page).toHaveURL(/#drones/);
await page.goto(baseUrl+'/#field-studio');
await page.reload();
await expect(page.locator('.signature-summary')).toBeVisible();
await page.waitForTimeout(5000);
for(const width of [1440,768,390,360]){
 await page.setViewportSize({width,height:width===1440?1000:900});
 await page.waitForTimeout(400);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow at '+width);
 await expect(page.getByRole('combobox',{name:'İndeks',exact:true})).toBeVisible();
 await expect(page.locator('.signature-toolrail')).toBeVisible();
 await page.locator('.signature-toolrail').getByRole('button',{name:'Saha faaliyetleri',exact:true}).click();
 await expect(page.locator('#signature-inspector')).toHaveAttribute('data-panel','tasks');
 await page.getByRole('button',{name:'Paneli kapat',exact:true}).click();
 await page.locator('.signature-extras summary').click();
 await page.locator('.signature-extras').getByRole('button',{name:'İndeks ölçümü',exact:true}).click();
 await page.locator('.signature-extras summary').click();
 await page.screenshot({path:`data/signature-${width}.png`,fullPage:true});
}
assert.deepEqual(errors,[]);
console.log('PASS: six drawers, source navigation, parcel/metric/date synchronization, five modes, 1440/768/390/360 layouts; no page errors.');
}finally{await browser.close();}

