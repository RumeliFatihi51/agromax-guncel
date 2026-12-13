import { test } from "node:test";
import assert from "node:assert/strict";
import { localFlightScan } from "../src/features/missions/local-flight-scan.js";

const file = path => ({name:path.split("/").at(-1),webkitRelativePath:path});
test("local scan serves nested tiles on demand and releases blob URLs", () => {
  const made=[], revoked=[];
  const scan=localFlightScan([file("Saha/tileset.json"),file("Saha/kaplama/Toprak 01.glb")], {
    origin:"http://127.0.0.1:5173",id:"scan",urls:{
      createObjectURL:f=>{made.push(f.name);return "blob:"+f.name;},
      revokeObjectURL:url=>revoked.push(url),
    },
  });
  const tile = new URL("kaplama/Toprak%2001.glb?v=1", scan.url).href;
  assert.equal(scan.name,"Saha");
  assert.deepEqual(made,[]);
  assert.equal(scan.proxy.getURL(tile),"blob:Toprak 01.glb");
  assert.equal(scan.proxy.getURL(tile),"blob:Toprak 01.glb");
  assert.deepEqual(made,["Toprak 01.glb"]);
  assert.throws(()=>scan.proxy.getURL("https://elsewhere.invalid/tile.glb"),/external/);
  assert.throws(()=>scan.proxy.getURL(new URL("../../klasor.glb",scan.url).href),/external/);
  scan.dispose();
  assert.deepEqual(revoked,["blob:Toprak 01.glb"]);
});
test("folder with two top-level tilesets requires an unambiguous selection", () => {
  assert.throws(()=>localFlightScan([file("root/a/tileset.json"),file("root/b/tileset.json")],{
    origin:"https://example.invalid",id:"test",
  }),/root/);
});
