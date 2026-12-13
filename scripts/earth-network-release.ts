import { createStore } from "../commercial/db/store";
import { publishEarthRelease } from "../commercial/field-learning/earth-store";

if (process.argv[2] !== "--publish" || !process.env.AGROMAX_DATABASE_URL)
  throw new Error("Yetkili merkezi veritabanını AGROMAX_DATABASE_URL ile seçip --publish kullanın.");
const store=await createStore({url:process.env.AGROMAX_DATABASE_URL,migrate:false});
try {console.log(JSON.stringify(await publishEarthRelease(store)));}
finally {await store.close();}
