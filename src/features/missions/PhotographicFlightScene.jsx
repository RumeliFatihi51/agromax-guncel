import { useEffect, useRef, useState } from "react";
import {
  ArcType, Cartesian3, Cartographic, Cesium3DTileset, Color, DirectionalLight, HeadingPitchRange,
  HeadingPitchRoll, Ion, Matrix3, Matrix4, Model, Resource, ShadowMode, SkyAtmosphere, Transforms, Viewer, buildModuleUrl,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { liveFlightClock, sampleFlight } from "../../../shared/flight-playback";
import { polygons } from "../../../shared/spatial";

const RADIANS = Math.PI / 180;
const modelCorrection = Matrix3.fromRotationZ(Math.PI);
const aircraftUrl = "/visuals/rehearsal-aircraft.glb";
const googleAsset = 2275207;
const MiB = 1024 ** 2;
const strasbourgCatalog = "https://data.strasbourg.eu/explore/dataset/pm3d_2022/";
const strasbourgTiles = "https://s3.eu-west-2.wasabisys.com/ems-sgct-photomaillage/ODACIT/EMS_PM2022/tileset.json";
const strasbourgLogos = "https://raw.githubusercontent.com/Ville-Eurometropole-Strasbourg/ODACiT/master/src/img/logo/";

const strings = {
  tr: {
    loading: "3D tarama ve kalkış yüzeyi yükleniyor…",
    refining: "Yakın detay yükleniyor…",
    source: "Google Photorealistic 3D Tiles",
    survey: "Saha taraması",
    failed: "3D kaynak alınamadı. Bağlantıyı kontrol edebilir veya farklı bir kaynak seçebilirsin.",
    coverage: "Bu kaynakta kalkış noktasının 3D yüzeyi bulunamadı. Parsele ait bir tarama seç.",
    timeout: "3D kaynak zamanında yüklenemedi.",
    partial: "Bazı 3D parçalar yüklenemedi.",
    retry: "Yeniden dene",
    map: "Görev haritasına geç",
    aircraft: "Drone gövde modeli yüklenemedi.",
  },
  en: {
    loading: "Loading the 3D scan and takeoff surface…",
    refining: "Loading close-up detail…",
    source: "Google Photorealistic 3D Tiles",
    survey: "Field survey",
    failed: "The 3D source could not load. Check the connection or choose another source.",
    coverage: "This source has no 3D surface at takeoff. Choose a scan of this field.",
    timeout: "The 3D source timed out.",
    partial: "Some 3D tiles could not load.",
    retry: "Retry",
    map: "Open mission map",
    aircraft: "The aircraft model could not load.",
  },
};

function drawPaths(viewer, state, home, elevation) {
  viewer.entities.removeAll();
  function line(positions, color, width, clampToGround = false) {
    if (positions.length < 2) return;
    viewer.entities.add({ polyline: {
      positions, width, clampToGround, arcType: clampToGround ? ArcType.GEODESIC : ArcType.NONE,
      material: Color.fromCssColorString(color),
    }});
  }
  for (const polygon of polygons(state.geometry)) {
    for (const ring of polygon) {
      line(ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat)), "#e6eec6", 2, true);
    }
  }
  const { plan, samples, reference } = state;
  const planned = [Cartesian3.fromDegrees(home[0], home[1], elevation + .12)];
  for (const row of plan?.items || []) {
    if ([16, 21, 22].includes(row.command)) {
      planned.push(Cartesian3.fromDegrees(row.params[5], row.params[4], elevation + row.params[6] + .12));
    }
  }
  line(planned, "#ffd088", 2.3);
  const recorded = rows => rows.map(({ lon, lat, relativeM }) => Cartesian3.fromDegrees(lon, lat, elevation + relativeM + .12));
  line(recorded(samples), "#67eee5", 2.6);
  if (reference?.plan?.home && reference.samples.length) {
    const [lat, lon] = reference.plan.home;
    // Each run has its own takeoff datum. Only draw a 3D comparison if they share it.
    if (Math.abs(lon - home[0]) < 1e-7 && Math.abs(lat - home[1]) < 1e-7) {
      line(recorded(reference.samples), "#c3a3ff", 2.2);
    } else {
      line(reference.samples.map(({ lon, lat: rowLat }) => Cartesian3.fromDegrees(lon, rowLat)), "#c3a3ff", 2.2, true);
    }
  }
}

function cameraAt(scene, transform, eye, look, protectCamera, bank = 0) {
  let destination = Matrix4.multiplyByPoint(transform, eye, new Cartesian3());
  if (protectCamera && scene.sampleHeightSupported) {
    const location = Cartographic.fromCartesian(destination);
    const ground = scene.sampleHeight(location);
    if (Number.isFinite(ground) && location.height < ground + 1.1) {
      location.height = ground + 1.1;
      destination = Cartesian3.fromRadians(location.longitude, location.latitude, location.height);
    }
  }
  const target = Matrix4.multiplyByPoint(transform, look, new Cartesian3());
  const direction = Cartesian3.normalize(Cartesian3.subtract(target, destination, target), target);
  const vertical = Matrix4.multiplyByPointAsVector(transform, Cartesian3.UNIT_Z, new Cartesian3());
  const right = Cartesian3.normalize(Cartesian3.cross(direction, vertical, new Cartesian3()), new Cartesian3());
  const up = Cartesian3.cross(right, direction, new Cartesian3());
  if (bank) {
    Cartesian3.multiplyByScalar(up, Math.cos(bank), up);
    Cartesian3.multiplyByScalar(right, -Math.sin(bank), right);
    Cartesian3.add(up, right, up);
  }
  scene.camera.setView({ destination, orientation: { direction, up } });
}

export default function PhotographicFlightScene({ frame, geometry, tr, plan, samples, reference,
  clock, playing, live, rate, mode, showRoutes, sourceUrl, localScan, onMap, onUnavailable }) {
  const mount = useRef(null);
  const input = useRef(null);
  input.current = { geometry, plan, samples, reference, clock, playing, live, rate, mode, showRoutes, onUnavailable };
  const [status, setStatus] = useState("loading");
  const [notice, setNotice] = useState("");
  const [refining, setRefining] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const labels = tr ? strings.tr : strings.en;
  const source = localScan ? labels.survey + ' · ' + localScan.name : sourceUrl ? labels.survey : labels.source;
  const lon = plan?.home?.[1] ?? frame.center[0];
  const lat = plan?.home?.[0] ?? frame.center[1];
  useEffect(() => {
    let viewer, terrain, aircraft, frameRequest, cancelled = false, ready = false, expired = false;
    const listeners = [];
    const stopRendering = () => {
      cancelAnimationFrame(frameRequest);
      listeners.splice(0).forEach(remove => remove());
      if (viewer && !viewer.isDestroyed()) viewer.destroy();
    };
    const fail = key => {
      if (cancelled || expired) return;
      expired = true;
      clearTimeout(deadline);
      setStatus(key);
      stopRendering();
      input.current.onUnavailable?.();
    };
    const deadline = setTimeout(() => fail("timeout"), 42_000);
    const active = () => !cancelled && !expired;
    setStatus("loading");
    setNotice("");
    setRefining(false);

    async function open() {
      try {
        buildModuleUrl.setBaseUrl("/cesium/");
        if (import.meta.env.VITE_CESIUM_ION_TOKEN) Ion.defaultAccessToken = import.meta.env.VITE_CESIUM_ION_TOKEN;
        const compact = mount.current.clientWidth < 600;
        const survey = localScan ? new Resource({ url: localScan.url, proxy: localScan.proxy }) : sourceUrl;
        const useSurfaceShadows = Boolean(survey) && !compact;
        viewer = new Viewer(mount.current, {
          globe: false, baseLayer: false, skyBox: false, skyAtmosphere: new SkyAtmosphere(),
          shadows: useSurfaceShadows,
          geocoder: false, animation: false, timeline: false, baseLayerPicker: false,
          homeButton: false, sceneModePicker: false, navigationHelpButton: false,
          fullscreenButton: false, infoBox: false, selectionIndicator: false,
          requestRenderMode: true, maximumRenderTimeChange: Infinity, showRenderLoopErrors: false,
          useBrowserRecommendedResolution: false,
        });
        const { scene, camera } = viewer;
        const controller = scene.screenSpaceCameraController;
        viewer.resolutionScale = Math.min(1, (compact ? 1.25 : 1.5) / window.devicePixelRatio);
        scene.backgroundColor = Color.fromCssColorString("#a3bfd0");
        scene.highDynamicRange = false;
        scene.postProcessStages.fxaa.enabled = true;
        if (useSurfaceShadows) {
          viewer.shadowMap.size = 1536;
          viewer.shadowMap.maximumDistance = 400;
          viewer.shadowMap.softShadows = true;
          viewer.shadowMap.darkness = .32;
        }
        camera.frustum.near = .15;
        camera.frustum.fov = 60 * RADIANS;
        controller.minimumZoomDistance = 1.8;
        controller.maximumZoomDistance = Math.max(2400, frame.span * 5);
        controller.enableCollisionDetection = false;
        listeners.push(scene.renderError.addEventListener(() => fail("failed")));

        const options = {
          showCreditsOnScreen: true, maximumScreenSpaceError: compact ? 6 : 2.75,
          cacheBytes: (compact ? 128 : 320) * MiB, maximumCacheOverflowBytes: (compact ? 64 : 160) * MiB,
          foveatedScreenSpaceError: false, dynamicScreenSpaceError: false,
          shadows: useSurfaceShadows ? ShadowMode.RECEIVE_ONLY : ShadowMode.DISABLED,
        };
        terrain = survey
          ? await Cesium3DTileset.fromUrl(survey, options)
          : await Cesium3DTileset.fromIonAssetId(googleAsset, { ...options, accessToken: import.meta.env.VITE_CESIUM_ION_TOKEN });
        if (!active()) { terrain.destroy(); return; }
        scene.primitives.add(terrain);
        let visibleTile = false;
        listeners.push(terrain.tileVisible.addEventListener(() => { visibleTile = true; }));
        listeners.push(terrain.loadProgress.addEventListener((pending, processing) => {
          setRefining(pending + processing > 0);
        }));
        listeners.push(terrain.tileFailed.addEventListener(() => { if (active() && ready) setNotice("partial"); }));
        scene.requestRender();
        const point = Cartographic.fromDegrees(lon, lat);
        if (!scene.sampleHeightSupported) { fail("failed"); return; }
        viewer.camera.setView({ destination: Cartesian3.fromDegrees(lon, lat, 9500),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 } });
        const [surface] = await scene.sampleHeightMostDetailed([point]);
        if (!active()) return;
        if (!Number.isFinite(surface.height)) { fail("coverage"); return; }
        const elevation = surface.height;
        const home = Cartesian3.fromDegrees(lon, lat, elevation);
        const homeMatrix = Transforms.eastNorthUpToFixedFrame(home);
        scene.light = new DirectionalLight({ direction: Matrix4.multiplyByPointAsVector(
          homeMatrix, new Cartesian3(.38, .23, -.90), new Cartesian3()),
          color: Color.fromCssColorString("#fff6e8"), intensity: 2.05 });
        const range = Math.max(95, Math.min(1200, frame.span * 1.24));
        // Set the first local camera view immediately so visible tile requests begin before the model.
        cameraAt(scene, homeMatrix, new Cartesian3(-range*.62,-range*.65,range*.65), Cartesian3.ZERO, false);
        scene.requestRender();
        try {
          aircraft = await Model.fromGltfAsync({ url: aircraftUrl, show: false, incrementallyLoadTextures: false,
            allowPicking: false, shadows: useSurfaceShadows ? ShadowMode.CAST_ONLY : ShadowMode.DISABLED,
            environmentMapOptions: {
              groundColor: Color.fromCssColorString("#687650"), groundAlbedo: .22, brightness: 1.08,
              maximumPositionEpsilon: 75,
            },
          });
          if (!active()) { aircraft.destroy(); return; }
          aircraft.imageBasedLighting.imageBasedLightingFactor.x = 1.08;
          aircraft.imageBasedLighting.imageBasedLightingFactor.y = .89;
          scene.primitives.add(aircraft);
        } catch {
          if (!active()) return;
          setNotice("aircraft");
        }

        const pos = new Cartesian3(), hpr = new HeadingPitchRoll(), aircraftTransform = new Matrix4();
        const rotorNodes = [-1,1].flatMap(a => [-1,1].map(b => [`SurveyRotor_${a}_${b}`, a*b]));
        const rotorRest = new Map(), rotorTurn = new Matrix3();
        const realtime = liveFlightClock();
        let chaseDistance = 1, chaseZoomDirty = false;
        const adjustChaseDistance = event => {
          if (input.current.mode !== "chase" || !input.current.samples.length) return;
          event.preventDefault();
          chaseDistance = Math.min(3.8, Math.max(.62, chaseDistance * Math.exp(event.deltaY * .0018)));
          chaseZoomDirty = true;
        };
        viewer.canvas.addEventListener("wheel", adjustChaseDistance, { passive: false });
        listeners.push(() => { if (!viewer.isDestroyed()) viewer.canvas.removeEventListener("wheel", adjustChaseDistance); });
        let lastClock, lastPlaying, since = 0, lastTime, lastGeometry, lastRows, lastRef, lastPlan,
          lastRoute, lastMode, smoothedYaw, priorFrame = performance.now();
        const onFrame = () => {
          if (!active()) return;
          frameRequest = requestAnimationFrame(onFrame);
          if (document.hidden) return;
          const now = performance.now();
          const dt = Math.min(.1, Math.max(.001, (now - priorFrame) / 1000));
          priorFrame = now;
          if (!ready && visibleTile) {
            ready = true;
            clearTimeout(deadline);
            setStatus("ready");
          }
          const props = input.current;
          if (props.clock !== lastClock || props.playing !== lastPlaying) {
            lastClock = props.clock; lastPlaying = props.playing; since = now;
          }
          const liveTime = realtime(props.samples, now, props.live);
          const time = props.live ? liveTime : props.clock !== null && props.playing
            ? props.clock + (now - since) / 1000 * props.rate : props.clock;
          const sample = sampleFlight(props.samples, time);
          const modeChanged = lastMode !== props.mode;
          const poseChanged = modeChanged || chaseZoomDirty || sample?.t !== lastTime || props.samples !== lastRows;
          chaseZoomDirty = false;
          if (lastGeometry !== props.geometry || lastRows !== props.samples || lastRef !== props.reference || lastPlan !== props.plan) {
            drawPaths(viewer, props, [lon, lat], elevation);
            lastGeometry = props.geometry; lastRows = props.samples; lastRef = props.reference; lastPlan = props.plan;
          }
          if (lastRoute !== props.showRoutes || poseChanged) {
            viewer.entities.show = props.showRoutes;
            lastRoute = props.showRoutes;
            scene.requestRender();
          }
          if (!poseChanged && !props.playing) return;
          const surfacePosition = sample ? Cartesian3.fromDegrees(sample.lon, sample.lat, elevation + sample.relativeM, undefined, pos) : home;
          const transform = sample ? Transforms.eastNorthUpToFixedFrame(surfacePosition) : homeMatrix;
          if (aircraft) {
            aircraft.show = Boolean(sample || props.plan?.home) && props.mode !== "nose";
            if (!sample && props.plan?.home) {
              const parked = Matrix4.multiplyByTranslation(homeMatrix, new Cartesian3(0,0,.30), new Matrix4());
              Matrix4.multiplyByMatrix3(parked, modelCorrection, parked);
              aircraft.modelMatrix = parked;
            }
            if (sample) {
              hpr.heading = (sample.yaw - 90) * RADIANS;
              hpr.pitch = sample.pitch * RADIANS;
              hpr.roll = sample.roll * RADIANS;
              const modelOrigin = Cartesian3.fromDegrees(sample.lon, sample.lat, elevation + sample.relativeM + .3);
              Transforms.headingPitchRollToFixedFrame(modelOrigin, hpr, undefined, undefined, aircraftTransform);
              Matrix4.multiplyByMatrix3(aircraftTransform, modelCorrection, aircraftTransform);
              aircraft.modelMatrix = aircraftTransform;
              if (aircraft.ready) for (const [name, direction] of rotorNodes) {
                const node = aircraft.getNode(name);
                if (!node) continue;
                if (!rotorRest.has(name)) rotorRest.set(name, Matrix4.clone(node.matrix));
                Matrix3.fromRotationY(sample.t * 38 * direction, rotorTurn);
                node.matrix = Matrix4.multiplyByMatrix3(rotorRest.get(name), rotorTurn, new Matrix4());
              }
            }
          }
          controller.enableInputs = props.mode === "orbit";
          if (props.mode === "orbit") {
            if (modeChanged || (lastTime === undefined && sample)) {
              camera.lookAtTransform(transform, new HeadingPitchRange(38 * RADIANS, -28 * RADIANS, sample ? 5.4 : range));
            } else if (sample && poseChanged) {
              const offset = Cartesian3.clone(camera.position);
              camera.lookAtTransform(transform, offset);
            }
          } else {
            if (modeChanged) camera.lookAtTransform(Matrix4.IDENTITY);
            if (!sample) {
              if (modeChanged) {
                cameraAt(scene, homeMatrix, new Cartesian3(-range*.62,-range*.65,range*.65), Cartesian3.ZERO, false);
              }
            } else {
              const yaw = sample.yaw * RADIANS;
              const delta = smoothedYaw === undefined ? 0 : Math.atan2(Math.sin(yaw - smoothedYaw), Math.cos(yaw - smoothedYaw));
              smoothedYaw = smoothedYaw === undefined || modeChanged || !(props.playing || props.live)
                ? yaw : smoothedYaw + delta * (1 - Math.exp(-dt * 7));
              const s = Math.sin(smoothedYaw), c = Math.cos(smoothedYaw);
              if (props.mode === "nose") {
                const bodyYaw = sample.yaw * RADIANS;
                const alongEast = Math.sin(bodyYaw), alongNorth = Math.cos(bodyYaw);
                const lookPitch = Math.max(-1.28, Math.min(1.20, sample.pitch * RADIANS - .13));
                cameraAt(scene, transform, new Cartesian3(alongEast * .58, alongNorth * .58, .26),
                  new Cartesian3(alongEast * 27, alongNorth * 27, 27 * Math.tan(lookPitch)), false, sample.roll * RADIANS);
              } else {
                cameraAt(scene, transform, new Cartesian3((-3.7 * s + 1.95 * c) * chaseDistance,
                  (-3.7 * c - 1.95 * s) * chaseDistance, 1.7 * chaseDistance),
                  new Cartesian3(s * .85, c * .85, .38), true);
              }
            }
          }
          lastMode = props.mode;
          lastTime = sample?.t;
          scene.requestRender();
        };
        onFrame();
      } catch {
        fail("failed");
      }
    }
    void open();
    return () => {
      cancelled = true;
      clearTimeout(deadline);
      stopRendering();
    };
  }, [lon, lat, frame.span, attempt, sourceUrl, localScan]);

  return <div className="rehearsal-scene rehearsal-photographic" data-scene-status={status} data-detail-state={refining?"refining":"settled"}>
    <div ref={mount} className="rehearsal-cesium" aria-label={tr ? "Fotogrametri uçuş sahnesi" : "Photogrammetry flight scene"}/>
    {status === "ready" ? <>
      <span className="rehearsal-scan-source">{source}{refining&&" · "+labels.refining}</span>
      {notice && <p className="rehearsal-scan-notice" role="status">{labels[notice]}</p>}
      {sourceUrl === strasbourgTiles && <a className="rehearsal-survey-credit" href={strasbourgCatalog} target="_blank" rel="noreferrer">
        <span>Ville et Eurométropole de Strasbourg · Données produites avec le soutien du FEDER et de DataGrandEst</span>
        <img src={strasbourgLogos + "logo-strasbourg.png"} alt="Eurométropole de Strasbourg"/>
        <img src={strasbourgLogos + "logo-ue.jpg"} alt="Union européenne"/>
        <img src="https://www.datagrandest.fr/site/wp-content/themes/web-ui/assets/static/logo.svg" alt="DataGrandEst"/>
      </a>}
    </> : <div className="rehearsal-render-status" role="status">
      {labels[status]}
      {status !== "loading" && <div className="rehearsal-recovery">
        <button type="button" onClick={() => setAttempt(value => value + 1)}>{labels.retry}</button>
        <button type="button" onClick={onMap}>{labels.map}</button>
      </div>}
    </div>}
  </div>;
}
