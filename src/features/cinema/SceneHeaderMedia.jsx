import { createContext, useContext } from "react";
import SceneFilm from "./SceneFilm";
import { filmForScene } from "./sceneFilms";

export const SceneContext = createContext(null);

// The frame belongs to the heading so media never crosses into forms or maps.
export default function SceneHeaderMedia() {
  const activeScene = useContext(SceneContext);
  const film = filmForScene(activeScene?.id);
  if (!film) return null;
  return <div className="scene-header-media" data-composition={film.composition} data-motion={activeScene.motion} aria-hidden="true" key={activeScene.id}>
    <SceneFilm film={film} />
  </div>;
}
