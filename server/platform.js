import { readRegionalNdvi } from "./nasa-regional-ndvi.js";
import { readEcostress } from "./ecostress.js";
import { nasaLayerStatus, searchNasaScenes } from './nasa-products.js';
import { validateGeometry } from '../shared/geometry.js';
import { randomBytes, createHash } from 'node:crypto';
import { platformFeatures, sourceAdapters, droneAdapters } from '../shared/platform.js';
import { parseDraft, scenarioTotals } from '../shared/platform-contracts.js';
import { satelliteStatus } from './satellite.js';
import { openLandscapeImage, parcelSatelliteStatus } from './parcel-satellite.js';
import { openSentinelMethod, openSentinelMetrics, openSentinelProvider } from '../shared/open-sentinel.js';
import { geometryHash } from './analysis-jobs.js';
import { availableMetrics } from '../shared/metrics.js';
import { validateManagementZones } from './management-zones.js';
import { containsPoint } from '../shared/spatial.js';
import { planSimulation } from '../shared/drone-mission.js';
import { coverageFlight, qgcPlan } from '../shared/qgc-plan.js';
import { fieldConsistency } from './field-consistency.js';
import area from '@turf/area';
import {isDemoAnalysis} from '../shared/demo-raster.js';
import {indices} from '../shared/metrics.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const stamp=()=>new Date().toISOString();
const id=()=>randomBytes(16).toString('hex');
export async function createPlatformService(db, { ownership = 'account_private' } = {}) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS platform_records(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,field_id TEXT NOT NULL,kind TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS platform_records_owner ON platform_records(user_id,field_id,updated_at);
    CREATE TABLE IF NOT EXISTS platform_revisions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,record_id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS platform_revision_unique ON platform_revisions(record_id,version);
  `);
  async function ownField(tx,userId,fieldId) {
    const row=await tx.prepare("SELECT id,body FROM records WHERE id=? AND user_id=? AND kind='field'").get(fieldId,userId);
    if(!row) throw fail('Parsel bulunamadı.',404);
    const value=JSON.parse(row.body);
    if(value.deletedAt) throw fail('Parsel kaldırılmış.',404);
    return {...value,id:row.id};
  }
  function publicRecord(row) {
    const body=JSON.parse(row.body);
    const record = {id:row.id,fieldId:row.field_id,kind:row.kind,name:row.name,status:row.status,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,...body};
    if (row.kind === 'scenario') record.calculation = scenarioTotals(body.payload);
    if (row.kind === 'prescription' && body.payload.zones?.length) {
      const zones = body.payload.zones.map(zone => {
        const hectares = area(zone.geometry) / 10000;
        return { name: zone.name, hectares, quantity: hectares * zone.rate };
      });
      record.calculation = { zones, quantity: zones.reduce((total, zone) => total + zone.quantity, 0),
        unit: body.payload.application === 'irrigation' ? 'm³' : 'kg' };
    }
    return record;
  }
  async function records(userId,fieldId) {
    await ownField(db,userId,fieldId);
    return (await db.prepare('SELECT * FROM platform_records WHERE user_id=? AND field_id=? ORDER BY updated_at DESC LIMIT 250').all(userId,fieldId)).map(publicRecord);
  }
  async function flightTarget(tx, userId, field, payload) {
    if (payload.geometryHash !== geometryHash(field.geometry))
      throw fail('Parsel sınırı değişti. Güncel sınırla yeni uçuş planı oluştur.', 409);
    const target = payload.target;
    if (target.kind === 'field') return field.geometry;
    let geometry;
    if (target.kind === 'prescription') {
      const row = await tx.prepare("SELECT id FROM platform_records WHERE id=? AND user_id=? AND field_id=? AND kind='prescription'").get(target.recordId,userId,field.id);
      const revision = row && await tx.prepare('SELECT body FROM platform_revisions WHERE record_id=? AND user_id=? AND version=?').get(row.id,userId,target.version);
      const record = revision && JSON.parse(revision.body);
      if (!record) throw fail('Reçete sürümü bulunamadı.',404);
      if (record.fieldSnapshot.geometryHash !== payload.geometryHash) throw fail('Reçetenin sınırı güncel değil.',409);
      geometry = record.payload.zones?.[target.zoneIndex]?.geometry;
      if (!geometry) throw fail('Reçete bölgesi bulunamadı.',404);
    } else {
      const row = await tx.prepare("SELECT result FROM analysis_jobs WHERE id=? AND user_id=? AND field_id=? AND state='completed' AND geometry_hash=?").get(target.analysisId,userId,field.id,payload.geometryHash);
      const analysis = row?.result && JSON.parse(row.result);
      const scene = analysis?.scenes?.find(scene=>scene.properties?.datetime?.slice(0,10)===target.date);
      const time = Date.parse(scene?.properties?.datetime);
      if (!scene ||
          !analysis.observations?.some(item=>time>=Date.parse(item.from)&&time<Date.parse(item.to)&&Number.isFinite(item.stats?.[target.metric]?.mean)))
        throw fail('Hedefin kayıtlı uydu gözlemi doğrulanamadı.',422);
      // This geometry is an operator-selected inspection target, not a diagnosis.
      geometry = target.geometry;
    }
    try { validateManagementZones([{name:'Uçuş hedefi',geometry}],field.geometry); }
    catch (error) { throw fail(error.message); }
    return geometry;
  }
  async function validateProject(tx, userId, field, project) {
    if (!field.geometry || project.geometryHash !== geometryHash(field.geometry))
      throw fail("Proje için güncel parsel sınırı gerekli. Parseli yeniden aç.",409);
    if (project.pins.some(pin=>!containsPoint(field.geometry,pin.coordinate)))
      throw fail("Proje noktaları parsel sınırı içinde olmalı.",422);
    if (project.scene && [...(project.scene.line||[]),...project.scene.area].some(point=>!containsPoint(field.geometry,point)))
      throw fail("Kesit ve ölçüm köşeleri seçili parselin içinde olmalı.",422);
    const analyses=[];
    for (const capture of [project.primary,project.comparison].filter(Boolean)) {
      const row=await tx.prepare("SELECT result FROM analysis_jobs WHERE id=? AND user_id=? AND field_id=? AND geometry_hash=? AND state='completed'").get(capture.analysisId,userId,field.id,project.geometryHash);
      const analysis=row?.result&&JSON.parse(row.result);
      const instant=Date.parse(analysis?.scenes?.find(scene=>scene.properties?.datetime?.slice(0,10)===capture.date)?.properties?.datetime);
      if (!analysis?.observations?.some(item=>instant>=Date.parse(item.from)&&instant<Date.parse(item.to)&&Number.isFinite(item.stats?.[project.metric]?.mean)))
        throw fail("Seçili tarih veya indeks bu parselin analizinde bulunamadı.",422);
      analyses.push(analysis);
    }
    if (analyses.length===2 && (analyses[0].provider!==analyses[1].provider || analyses[0].method!==analyses[1].method))
      throw fail("Karşılaştırma için aynı sağlayıcı ve yöntem gerekli.",422);
    for(const reference of project.references) {
      const row=await tx.prepare("SELECT kind,status FROM platform_records WHERE id=? AND user_id=? AND field_id=?").get(reference.id,userId,field.id);
      const revision=row&&await tx.prepare("SELECT body FROM platform_revisions WHERE record_id=? AND user_id=? AND version=?").get(reference.id,userId,reference.version);
      const snapshot=revision&&JSON.parse(revision.body);
      if(row?.kind!==reference.kind || row.status==="archived" || snapshot?.fieldSnapshot?.geometryHash!==project.geometryHash)
        throw fail("Bağlı çalışma dosyası veya sürümü bu parselde bulunamadı.",422);
    }
  }
  async function save(userId,input,recordId,actorId=userId) {
    let value;
    try { value=parseDraft(input); } catch { throw fail('Taslak alanları veya birimleri geçersiz. Gerekli alanları kontrol edin.'); }
    if(value.kind==='scenario') scenarioTotals(value.payload);
    return db.transaction(async tx=>{
      const field=await ownField(tx,userId,value.fieldId);
      if (value.kind === 'architect_project') await validateProject(tx,userId,field,value.payload);
      if (value.kind === 'laboratory_run' && value.payload.geometryHash !== geometryHash(field.geometry))
        throw fail('Laboratuvarın parsel sınırı değişti. Güncel parseli yeniden aç.',409);
      if (value.kind === 'flight_plan') {
        const target = await flightTarget(tx,userId,field,value.payload);
        try { coverageFlight(field.geometry,target,value.payload); }
        catch (error) { throw fail(error.message,422); }
      }
      if (value.kind === 'prescription') {
        try { validateManagementZones(value.payload.zones, field.geometry); }
        catch (error) { throw fail(error.message); }
      }
      if (['observation', 'investigation'].includes(value.kind) && value.payload.coordinate &&
          (!field.geometry || !containsPoint(field.geometry, value.payload.coordinate)))
        throw fail('Saha noktası kayıtlı parsel sınırının içinde olmalı.');
      if (value.kind === 'investigation' && value.payload.analysisId) {
        const source = await tx.prepare("SELECT id FROM analysis_jobs WHERE id=? AND user_id=? AND field_id=? AND state='completed' AND geometry_hash=? AND result IS NOT NULL")
          .get(value.payload.analysisId, userId, value.fieldId, geometryHash(field.geometry));
        if (!source) throw fail('Bu parselin güncel sınırına bağlı tamamlanmış analiz bulunamadı.', 404);
      }
      const existing=recordId?await tx.prepare('SELECT * FROM platform_records WHERE id=? AND user_id=?').get(recordId,userId):null;
      if(recordId&&!existing) throw fail('Dosya bulunamadı.',404);
      if(existing&&(existing.field_id!==value.fieldId||existing.kind!==value.kind)) throw fail('Dosyanın parseli veya türü değiştirilemez.');
      if(existing&&existing.version!==value.version) throw fail('Dosya başka bir işlemde değişti. Yenileyip tekrar deneyin.',409);
      if(existing&&JSON.parse(existing.body).fieldSnapshot.geometryHash!==geometryHash(field.geometry)) throw fail('Parsel sınırı bu dosyadan sonra değişmiş. Kaynağı korumak için güncel sınırla yeni dosya oluşturun.',409);
      if (value.kind === 'observation') {
        const priorFinding = existing && JSON.parse(existing.body).payload.missionFinding;
        if (priorFinding) {
          if (value.payload.missionFinding && JSON.stringify(value.payload.missionFinding) !== JSON.stringify(priorFinding))
            throw fail('Saha kaydının görev ve nokta bağlantısı değiştirilemez. Yeni gözlem ekleyin.', 409);
          value.payload.missionFinding = priorFinding;
        }
        const finding = value.payload.missionFinding;
        if (finding) {
          const source = await tx.prepare("SELECT id FROM platform_records WHERE id=? AND user_id=? AND field_id=? AND kind='investigation'")
            .get(finding.reviewId, userId, field.id);
          const revision = source && await tx.prepare('SELECT body FROM platform_revisions WHERE record_id=? AND user_id=? AND version=?')
            .get(finding.reviewId, userId, finding.reviewVersion);
          const record = revision && JSON.parse(revision.body);
          if (!record?.payload.simulationReview) throw fail('Bağlı görev incelemesi veya sürümü bulunamadı.', 404);
          if (record.fieldSnapshot.geometryHash !== geometryHash(field.geometry))
            throw fail('İncelemenin parsel sınırı güncelliğini kaybetmiş. Güncel sınırla yeni inceleme oluşturun.', 409);
          if (!record.payload.simulationReview.waypoints[finding.waypointIndex])
            throw fail('İnceleme noktası bu görev sürümünde bulunmuyor.');
          if (!value.payload.coordinate) throw fail('Göreve bağlı saha bulgusunda ölçüm konumu gerekli.');
          if (value.payload.observedAt > new Date().toLocaleDateString('sv-SE', {timeZone:'Europe/Istanbul'}))
            throw fail('Saha bulgusu gelecekte yapılmış bir gözlem olarak kaydedilemez.');
        }
      }
      if (value.kind === "investigation") {
        const priorReview = existing && JSON.parse(existing.body).payload.simulationReview;
        if (priorReview) {
          if (value.payload.simulationReview && JSON.stringify(value.payload.simulationReview) !== JSON.stringify(priorReview))
            throw fail("Kayıtlı simülasyon kanıtı değiştirilemez. Yeni bir inceleme oluşturun.", 409);
          value.payload.simulationReview = priorReview;
        } else if (value.payload.simulationReview) {
          const snapshot = value.payload.simulationReview;
          if (!field.geometry || snapshot.geometryHash !== geometryHash(field.geometry))
            throw fail("Parsel sınırı değişti. Simülasyonu güncel sınırla açın.", 409);
          const simulation = planSimulation(field.geometry, snapshot.waypoints, snapshot.settings);
          if (simulation.error) throw fail(simulation.error);
          const source = snapshot.satellite;
          if (source) for (const capture of [source.current, source.previous]) {
            const row = await tx.prepare("SELECT result FROM analysis_jobs WHERE id=? AND user_id=? AND field_id=? AND state='completed' AND geometry_hash=?")
              .get(capture.analysisId, userId, field.id, snapshot.geometryHash);
            const analysis = row?.result && JSON.parse(row.result);
            const scene = analysis?.scenes?.find(item => item.properties?.datetime?.slice(0,10) === capture.date);
            const time = Date.parse(scene?.properties?.datetime);
            const hasMetric = analysis?.observations?.some(item => time >= Date.parse(item.from) &&
              time < Date.parse(item.to) && Number.isFinite(item.stats?.[source.metric]?.mean));
            if (!hasMetric || analysis.provider !== source.provider || analysis.method !== source.method)
              throw fail("Simülasyonun kayıtlı uydu gözlemi doğrulanamadı.", 422);
          }
        }
      }
      if(!existing) {
        const count=await tx.prepare('SELECT COUNT(*) AS count FROM platform_records WHERE user_id=? AND field_id=?').get(userId,value.fieldId);
        if(Number(count.count)>=250) throw fail('Bu parsel için 250 dosya sınırına ulaşıldı.',409);
      }
      const record={id:existing?.id||id(),user_id:userId,field_id:value.fieldId,kind:value.kind,name:value.name,status:value.status,version:(existing?.version||0)+1,created_at:existing?.created_at||stamp(),updated_at:stamp()};
      record.body=JSON.stringify({createdBy:existing?JSON.parse(existing.body).createdBy:actorId,updatedBy:actorId,payload:value.payload,fieldSnapshot:{id:field.id,name:field.name,area:field.area,geometry:field.geometry||null,geometryHash:geometryHash(field.geometry)},review:{approval:'not_approved',machineExecution:false}});
      if (value.kind === 'flight_plan') {
        const body=JSON.parse(record.body);
        body.review={approval:'not_approved',deviceVerified:false,actuation:'none',fileCanExecute:true};
        record.body=JSON.stringify(body);
      }
      if(existing) {
        const result=await tx.prepare('UPDATE platform_records SET name=?,status=?,version=?,body=?,updated_at=? WHERE id=? AND user_id=? AND version=?').run(record.name,record.status,record.version,record.body,record.updated_at,record.id,userId,value.version);
        if(result.changes!==1) throw fail('Dosya sürümü değişti.',409);
      } else await tx.prepare('INSERT INTO platform_records(id,user_id,field_id,kind,name,status,version,body,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(record.id,userId,record.field_id,record.kind,record.name,record.status,record.version,record.body,record.created_at,record.updated_at);
      await tx.prepare('INSERT INTO platform_revisions(id,user_id,record_id,version,body,created_at) VALUES(?,?,?,?,?,?)').run(id(),userId,record.id,record.version,JSON.stringify(publicRecord(record)),record.updated_at);
      return publicRecord(record);
    });
  }
  async function fieldContext(userId,fieldId) {
    const field=await ownField(db,userId,fieldId),hash=geometryHash(field.geometry);
    const rows=await db.prepare('SELECT id,state,created_at,finished_at,geometry_hash,result,error FROM analysis_jobs WHERE user_id=? AND field_id=? ORDER BY created_at DESC,id DESC LIMIT 50').all(userId,fieldId);
    const history = rows.map(row => ({ ...row, analysis: row.result ? JSON.parse(row.result) : null }));
    const comparable = history.filter(row => row.state === 'completed' && row.geometry_hash === hash && row.analysis);
    const latest = comparable[0], analysis = latest?.analysis;
    const issues=[];
    if(!field.geometry) issues.push({code:'boundary_missing',level:'review',title:'Parsel sınırı eksik',detail:'Konuma bağlı analiz için sınır çizilmeli.',action:'fields'});
    if(!field.crop) issues.push({code:'crop_missing',level:'info',title:'Ürün bilgisi eksik',detail:'Ürün ve sezon yorumu için saha kaydını tamamlayın.',action:'fields'});
    if(!analysis) issues.push({code:'observation_missing',level:'review',title:'Güncel sınır için tamamlanmış analiz yok',detail:'Uydu değerlendirmesi henüz yapılamaz.',action:'fields'});
    if(rows.some(row=>row.state==='completed'&&row.geometry_hash!==hash)) issues.push({code:'geometry_changed',level:'review',title:'Farklı parsel sınırıyla alınmış gözlemler var',detail:'Bu kayıtlar mevcut alanla eşdeğer kabul edilmez; tarihçede saklanır.',action:'history'});
    const saved = await records(userId, fieldId);
    issues.push(...fieldConsistency(field, hash, rows, comparable, saved));
    const comparison=Object.entries(analysis?.comparison||{}).filter(([,item])=>item&&Number.isFinite(item.current?.mean)&&Number.isFinite(item.previous?.mean)).map(([metric,item])=>({metric,current:item.current.mean,previous:item.previous.mean,delta:item.current.mean-item.previous.mean,currentCoverage:item.current.meanCoverage??null,previousCoverage:item.previous.meanCoverage??null}));
    return {field,geometryHash:hash,generatedAt:stamp(),issues,comparison,latestAnalysis:analysis?{id:latest.id,source:analysis.source,method:analysis.method,range:analysis.range,fetchedAt:analysis.fetchedAt,observationCount:analysis.observations?.length||0,minimumCoverage:analysis.minimumCoverage}:null,history:history.map(({ analysis: value, ...row })=>({id:row.id,state:row.state,createdAt:row.created_at,finishedAt:row.finished_at,geometryHash:row.geometry_hash,comparable:row.geometry_hash===hash,source:value?.source||null,range:value?.range||null,observationCount:value?.observations?.length||0,error:row.error||null})),limitations:['Parsel özeti, kalibre edilmiş tarımsal simülasyon modeli değildir.','İndeks değişimi gözlemseldir; müdahalenin etkisini veya hastalık nedenini kanıtlamaz.','Eksik ölçümler sıfır kabul edilmez.']};
  }
  async function spatialCatalog(userId, fieldId, pinned = []) {
    const field = await ownField(db, userId, fieldId);
    const hash = geometryHash(field.geometry);
    const rows = await db.prepare(
      "SELECT id,result FROM analysis_jobs WHERE user_id=? AND field_id=? AND geometry_hash=? AND state='completed' ORDER BY created_at DESC,id DESC LIMIT 20"
    ).all(userId, fieldId, hash);
    for (const id of pinned) {
      if (rows.some(row=>row.id===id)) continue;
      const row=await db.prepare("SELECT id,result FROM analysis_jobs WHERE id=? AND user_id=? AND field_id=? AND geometry_hash=? AND state='completed'").get(id,userId,fieldId,hash);
      if(row) rows.push(row);
    }
    const pinnedObservations=[];
    const byDate = new Map();
    for (const row of rows) {
      if (!row.result) continue;
      const analysis = JSON.parse(row.result);
      const open = analysis.provider === openSentinelProvider && analysis.method === openSentinelMethod;
      if (!isDemoAnalysis(analysis) && !open && (analysis.method !== "s2-l2a-v3" || !["cdse", "sentinelhub"].includes(analysis.provider))) continue;
      const supported = isDemoAnalysis(analysis) ? indices : open ? openSentinelMetrics : availableMetrics(analysis.provider);
      const observations = (analysis.observations || []).map(day => ({
        from: Date.parse(day.from), to: Date.parse(day.to),
        coverage: Object.fromEntries(supported.map(metric => {
          const value = day.stats?.[metric.id]?.coverage ?? day.stats?.[metric.id]?.meanCoverage;
          return [metric.id, Number.isFinite(value) && value >= 0 && value <= 1 ? value : null];
        })),
        metrics: Object.fromEntries(supported
          .filter(metric => Number.isFinite(day.stats?.[metric.id]?.mean))
          .map(metric => [metric.id, day.stats[metric.id].mean])),
      }));
      for (const scene of analysis.scenes || []) {
        const timestamp = scene.properties?.datetime;
        if (typeof timestamp !== "string") continue;
        const date = timestamp.slice(0, 10), instant = Date.parse(timestamp);
        if (byDate.has(date) && !pinned.includes(row.id)) continue;
        const day = observations.find(observation => instant >= observation.from && instant < observation.to);
        if (!day || !Object.keys(day.metrics).length) continue;
        const observation = { id: row.id, date, metrics: day.metrics, source: analysis.source, sceneId: open ? scene.id : undefined,
          provider: analysis.provider, method: analysis.method,
          period: { from: new Date(day.from).toISOString(), to: new Date(day.to).toISOString() }, coverage: day.coverage,
          minimumCoverage: Number.isFinite(analysis.minimumCoverage) ? analysis.minimumCoverage : null };
        if (!byDate.has(date)) byDate.set(date,observation);
        else if (byDate.get(date).id!==row.id) pinnedObservations.push(observation);
      }
    }
    const sorted = [...byDate.values()].sort((a,b)=>b.date.localeCompare(a.date));
    pinnedObservations.push(...sorted.slice(180).filter(item=>pinned.includes(item.id)));
    return {geometryHash:hash,observations:sorted.slice(0,180),...(pinned.length?{pinnedObservations}:{})};
  }
  async function bundle(userId,fieldId) {
    const context=await fieldContext(userId,fieldId),saved=await records(userId,fieldId);
    const revisions=await db.prepare('SELECT r.record_id,r.version,r.created_at FROM platform_revisions r JOIN platform_records p ON p.id=r.record_id WHERE r.user_id=? AND p.user_id=? AND p.field_id=? ORDER BY r.created_at DESC LIMIT 1000').all(userId,userId,fieldId);
    const content={schema:'agromax.evidence-bundle.v1',usage:'review_only',certified:false,machineExecution:false,context,records:saved,revisions};
    return {...content,integrity:{algorithm:'SHA-256',digest:createHash('sha256').update(JSON.stringify(content)).digest('hex'),scope:'Üstteki içerik; bağımsız doğrulama veya dijital imza değildir.'}};
  }
  async function routes({req,body,session,reply,res}) {
    const url=new URL(req.url,'http://localhost');
    if(!url.pathname.startsWith('/api/platform/')) return false;
    try {
      if (url.pathname === "/api/platform/nasa/layers" && req.method === "GET") {
        reply(200, await nasaLayerStatus());
        return true;
      }
      const nasa = url.pathname.match(/^\/api\/platform\/fields\/([a-f0-9]{32})\/nasa-(scenes|summary|regional-ndvi)$/);
      if (nasa && req.method === "GET") {
        const field = await ownField(db, session.id, nasa[1]);
        if (!field.geometry) throw fail("Önce parsel sınırını kaydet.", 422);
        if (nasa[2] === "regional-ndvi") {
          reply(200, await readRegionalNdvi(url.searchParams.get("source"), url.searchParams.get("date"), field.geometry));
          return true;
        }
        if (nasa[2] === "summary") {
          reply(200, await readEcostress(url.searchParams.get("source"), url.searchParams.get("scene"), url.searchParams.get("end"), field.geometry));
          return true;
        }
        reply(200, await searchNasaScenes(url.searchParams.get("source"), validateGeometry(field.geometry).bbox, url.searchParams.get("end")));
        return true;
      }
      const spatial = url.pathname.match(/^\/api\/platform\/fields\/([a-f0-9]{32})\/spatial$/);
      if (spatial && req.method === "GET") {
        reply(200, await spatialCatalog(session.id, spatial[1], [...new Set(url.searchParams.getAll("analysis").filter(id=>/^[a-f0-9]{32}$/.test(id)))].slice(0,2)));
        return true;
      }
      const archive = url.pathname.match(/^\/api\/platform\/fields\/([a-f0-9]{32})\/spatial\/earth-search(?:\/(raster|landscape))?$/);
      if (archive && req.method === "GET") {
        const field = await ownField(db, session.id, archive[1]);
        const hash = geometryHash(field.geometry);
        if (!field.geometry) throw fail("Önce parsel sınırını kaydet.", 422);
        if (hash !== url.searchParams.get("geometry"))
          throw fail("Parsel sınırı değişti. Çalışma alanını yeniden aç.", 409);
        if (archive[2] === "landscape") {
          const result = await openLandscapeImage(field.geometry, url.searchParams.get("date"), url.searchParams.get("scene"));
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "private, no-store");
          res.setHeader("X-Image-Bounds", JSON.stringify(result.bounds));
          res.setHeader("X-Image-Date", result.date);
          res.setHeader("X-Image-Resolution", JSON.stringify(result.resolution));
          res.setHeader("X-Image-Scene", result.sceneId);
          res.statusCode = 200;
          res.end(result.image);
          return true;
        }
        const { searchOpenSentinel, readOpenSentinel } = await import("./open-sentinel.js");
        const data = archive[2]
          ? await readOpenSentinel(field.geometry, url.searchParams.get("scene"), url.searchParams.get("layer"))
          : await searchOpenSentinel(field.geometry, url.searchParams.get("month"));
        reply(200, { ...data, geometryHash: hash });
        return true;
      }
      if(url.pathname==='/api/platform/bootstrap'&&req.method==='GET') {
        const counts=await db.prepare('SELECT kind,COUNT(*) AS count FROM platform_records WHERE user_id=? GROUP BY kind').all(session.id);
        const satellite = satelliteStatus();
        const sources = sourceAdapters.map((source) => {
          if (source.id === 'sentinel2') {
            const optical = parcelSatelliteStatus();
            return {...source, name:optical.source || source.name, state:optical.configured?'configured':'unconfigured',
              detail:optical.provider === openSentinelProvider ? 'Parsel analizi ve tarihli indeks katmanları açık arşivden alınır.' : source.detail};
          }
          if (ownership === 'organization' && source.id === 'sentinel1')
            return {...source, state:satellite.configured && satellite.provider === 'cdse'?'configured':'unconfigured',
              detail:'CDSE yörüngesine göre VV/VH ve radar kalite istatistikleri. Gerçek sağlayıcı kabulü ayrı doğrulanır.'};
          if (ownership === 'organization' && source.id === 'landsat')
            return {...source, state:process.env.AGROMAX_LANDSAT_AWS_ENABLED === 'true'?'configured':'catalog',
              detail:'USGS kataloğunda yüzey yansıtımı ve sıcaklığı. Piksel işlemesi için yetkili COG erişimi gerekir.'};
          if (ownership === 'account_private' && process.env.AGROMAX_WORKSPACE_ENABLED === 'true') {
            if (source.id === 'sentinel1') return {...source, state:'configured', detail:'Uydu raporunda Sentinel-1 RTC parsel örnekleri ve VV/VH geri saçılımı.'};
            if (source.id === 'landsat') return {...source, state:'configured', detail:'Uydu raporunda Collection 2 Level-2 yansıtım, indeks ve mevcutsa yüzey sıcaklığı.'};
            if (source.id === 'hls') return {...source, state:'configured', detail:'Uydu raporunda Fmask ile elenen piksellerin dışındaki NASA L30 ve S30 yüzey yansıtımı ve indeksler.'};
          }
          return source;
        });
        reply(200,{schemaVersion:1,features:platformFeatures,sources,drones:droneAdapters,counts:Object.fromEntries(counts.map(row=>[row.kind,Number(row.count)])),capabilities:{predictiveTwin:false,aiAnomalyModel:false,machinePrescription:false,certifiedMrv:false,draftPersistence:true,scenarioArithmetic:true},ownership});return true;
      }
      const fieldRoute=url.pathname.match(/^\/api\/platform\/fields\/([a-f0-9]{32})(?:\/(export))?$/);
      if(fieldRoute&&req.method==='GET') {
        if(fieldRoute[2]) {res.setHeader('Content-Disposition',`attachment; filename="agromax-evidence-${fieldRoute[1]}.json"`);reply(200,await bundle(session.id,fieldRoute[1]));}
        else reply(200,{context:await fieldContext(session.id,fieldRoute[1]),records:await records(session.id,fieldRoute[1])});
        return true;
      }
      if(url.pathname==='/api/platform/records'&&req.method==='POST') {reply(201,{record:await save(session.id,body,undefined,session.actorId||session.id)});return true;}
      const recordRoute=url.pathname.match(/^\/api\/platform\/records\/([a-f0-9]{32})(?:\/(revisions|export|qgc-plan))?$/);
      if(recordRoute) {
        const row=await db.prepare('SELECT * FROM platform_records WHERE id=? AND user_id=?').get(recordRoute[1],session.id);
        if(!row) throw fail('Dosya bulunamadı.',404);
        await ownField(db,session.id,row.field_id);
        if(req.method==='PATCH'&&!recordRoute[2]) {reply(200,{record:await save(session.id,body,row.id,session.actorId||session.id)});return true;}
        if(req.method==='GET') {
          if (recordRoute[2] === 'qgc-plan') {
            if (row.kind !== 'flight_plan') throw fail('Bu kayıt uçuş planı değil.',422);
            if (String(row.version) !== url.searchParams.get('version')) throw fail('Plan sürümü değişti. Kaydı yeniden aç.',409);
            const field=await ownField(db,session.id,row.field_id), record=publicRecord(row);
            const target=await flightTarget(db,session.id,field,record.payload);
            let plan;
            try { plan=qgcPlan(field.geometry,target,record.payload); } catch(error) { throw fail(error.message,422); }
            res.setHeader('Content-Disposition',`attachment; filename="agromax-${field.demo===true?'ORNEK-':''}${row.id}-v${row.version}.plan"`);
            res.setHeader('Cache-Control','private, no-store');
            reply(200,plan);
          }
          else if(recordRoute[2]==='revisions') reply(200,{revisions:(await db.prepare('SELECT body FROM platform_revisions WHERE record_id=? AND user_id=? ORDER BY version DESC').all(row.id,session.id)).map(item=>JSON.parse(item.body))});
          else if(recordRoute[2]==='export') {const field=await ownField(db,session.id,row.field_id);res.setHeader('Content-Disposition',`attachment; filename="agromax-review-${row.id}.json"`);reply(200,{schema:'agromax.review.v1',usage:'review_only',machineExecution:false,expertApproval:'not_approved',geometryChanged:publicRecord(row).fieldSnapshot.geometryHash!==geometryHash(field.geometry),record:publicRecord(row)});}
          else reply(200,{record:publicRecord(row)});
          return true;
        }
      }
      reply(404,{error:'Platform yolu veya işlem türü desteklenmiyor.'});
    } catch(error) {reply(error.status||500,{error:error.status?error.message:'Platform verisi işlenemedi.'});}
    return true;
  }
  return {routes,save,records,fieldContext,bundle};
}
