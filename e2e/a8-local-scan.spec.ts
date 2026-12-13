import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Cartesian3, Matrix4, Transforms } from "cesium";
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";

test.use({launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader","--disable-quic"]}});

test("opens a coordinate-matched 3D Tiles folder through local file URLs", async ({page,baseURL},info) => {
  test.skip(info.project.name!=="desktop");
  test.setTimeout(85_000);
  const folder=info.outputPath("Explicit fixture scan");
  await mkdir(folder,{recursive:true});
  const [lon,lat]=process.env.AGROMAX_SCAN_DEMO==="1"?[7.7515,48.4789]:[27.5005,38.5005];
  const inverse=Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon,lat,145));
  const positions=new Float32Array([-85,0,-85, -85,0,85, 85,0,85, 85,0,-85]);
  const indices=new Uint16Array([0,1,2,0,2,3]);
  const binary=Buffer.concat([Buffer.from(positions.buffer),Buffer.from(indices.buffer)]);
  // Explicit test plate. The live provider test uses a separate actual aerial survey.
  const model={
    asset:{version:"2.0"},
    scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.12,.38,.18,1]}}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],
    buffers:[{byteLength:binary.length}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:positions.byteLength},{buffer:0,byteOffset:positions.byteLength,byteLength:indices.byteLength}],
    accessors:[
      {bufferView:0,componentType:5126,count:4,type:"VEC3",min:[-85,0,-85],max:[85,0,85]},
      {bufferView:1,componentType:5123,count:6,type:"SCALAR",min:[0],max:[3]},
    ],
  };
  const json=JSON.stringify(model);
  const jsonChunk=Buffer.from(json.padEnd(Math.ceil(Buffer.byteLength(json)/4)*4," "));
  const header=Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2,4);
  header.writeUInt32LE(28+jsonChunk.length+binary.length,8);
  header.writeUInt32LE(jsonChunk.length,12);
  header.write("JSON",16);
  const binHeader=Buffer.alloc(8);
  binHeader.writeUInt32LE(binary.length,0);
  binHeader.write("BIN\0",4);
  const tileset={asset:{version:"1.1"},geometricError:170,root:{
    transform:Matrix4.pack(inverse,[]),boundingVolume:{box:[0,0,0, 85,0,0, 0,85,0, 0,0,3]},
    geometricError:0,refine:"REPLACE",content:{uri:"saha-testi.glb"},
  }};
  await Promise.all([
    writeFile(join(folder,"saha-testi.glb"),Buffer.concat([header,jsonChunk,binHeader,binary])),
    writeFile(join(folder,"tileset.json"),JSON.stringify(tileset)),
  ]);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.route("https://api.cesium.com/v1/assets/2275207/endpoint**",route=>route.abort());
  await page.goto("/#flight?field="+"e".repeat(32));
  await page.getByRole("button",{name:/3D’de Simüle Et/}).click();
  const panel=page.getByRole("region",{name:"3D Uçuş provası"});
  await panel.getByRole("combobox",{name:"Görüntü kaynağı",exact:true}).selectOption("survey");
  await panel.locator("input[webkitdirectory]").setInputFiles(folder);
  const stage=panel.locator(".rehearsal-map");
  await stage.scrollIntoViewIfNeeded();
  await expect(panel.locator('.rehearsal-photographic[data-scene-status="ready"] canvas')).toBeVisible({timeout:50_000});
  await expect(panel.locator(".rehearsal-scan-source")).toContainText("Explicit fixture scan");
  await expect.poll(async()=>{
    const image=PNG.sync.read(await stage.screenshot({timeout:15_000}));
    const pixel=(Math.floor(image.width*.5)+Math.floor(image.height*.5)*image.width)*4;
    return image.data[pixel+1]-image.data[pixel+2];
  },{timeout:20_000}).toBeGreaterThan(15);
  await panel.getByRole("button",{name:"Görev haritası",exact:true}).click();
  await expect(panel.locator(".rehearsal-map")).toHaveAttribute("data-view","map");
});
