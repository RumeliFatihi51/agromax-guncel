import SceneFilm from "./SceneFilm";
import { filmForScene } from "./sceneFilms";

// Only decorative media belongs here. Field measurements stay on the map.
export default function Panorama({ scene, tone = "light" }) {
  return <span className={"ag-panorama ag-" + tone} aria-hidden="true">
    <SceneFilm film={filmForScene(scene)} />
  </span>;
}
