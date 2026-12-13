import { useLayoutEffect, useRef } from "react";
import { filmForScene } from "./sceneFilms";
import { LogoMark } from "../../components/Brand";

export default function RouteCurtain({ id, label = "AgroMax", scene = null }) {
  const curtain = useRef(null);
  const previous = useRef(id);
  const composition = filmForScene(scene)?.composition;

  useLayoutEffect(() => {
    if (previous.current === id) return;
    previous.current = id;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches || document.hidden || !curtain.current?.animate) return;
    const phone = window.matchMedia("(max-width: 720px)").matches;
    const sideways = !phone && ["optics", "archive", "survey"].includes(composition);
    const entry = sideways ? "translateX(102%)" : "translateY(102%)";
    const exit = sideways ? "translateX(-102%)" : "translateY(-102%)";
    const animation = curtain.current.animate([
      { transform: entry, visibility: "visible", offset: 0, easing: "cubic-bezier(.69,0,.24,1)" },
      { transform: "translateY(0)", offset: .39 },
      { transform: "translateY(0)", offset: .48, easing: "cubic-bezier(.22,.72,.24,1)" },
      { transform: exit, visibility: "visible", offset: 1 },
    ], { duration: phone ? 260 : 340 });
    const stop = () => animation.cancel();
    const hide = () => { if (document.hidden) stop(); };
    motion.addEventListener("change", stop);
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      motion.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [id, composition]);

  return <div className="cinema-route-cut" data-composition={composition} ref={curtain} aria-hidden="true">
    <div className="route-cut-signature"><LogoMark size={34} /><span>{label}</span></div>
  </div>;
}
