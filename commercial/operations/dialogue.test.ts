import test from "node:test";
import assert from "node:assert/strict";
import {rate} from "./active-risk";
import {digestRoom} from "../../shared/dialogue.mjs";
test("intent distinguishes a split payment request, warning and normal freight",()=>{
 assert.ok(rate("Parayı hemen gönder",null,["Emaneti kullanmayalım"]).score>=90);
 assert.equal(rate("Emanet dışında para gönderme").score,0);
 assert.equal(rate("Numuneyi hemen gönder").score,0);
 assert.ok(rate("Raporu değiştirip proteini daha yüksek yaz").score>=50);
 assert.equal(rate("Analiz raporunu gönder").score,0);
 assert.equal(rate("Parayı kardeşimin hesabına gönderme").score,0);
 assert.ok(rate("Fiyatı yükseltelim",null,["İkinci hesap açalım"]).score>=50);
 assert.ok(rate("Organik diye yazalım",null,["Sertifika yok"]).score>=50);
 assert.equal(rate("Organik sertifikası var mı?").score,0);
 const summary=digestRoom(["Teslim ne zaman?","Nakliye cuma","Nem %12"].map(text=>({data:{text}})));
 assert.equal(summary.questions,1);assert.equal(summary.topics.length,2);
});
