import { useEffect, useState } from "react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";

export default function VisionSignal({ fieldId, onOpen }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const action = new AbortController();
    api("v1/fields/" + fieldId + "/vision", undefined, "GET", { signal: action.signal }).then(data => {
      if (action.signal.aborted || !data.enabled) return;
      const row = data.jobs.find(run => run.state === "succeeded" && run.kind === "infer" && run.origin === "field" && (run.task || "weed") === "weed" &&
        data.images.some(image => image.id === run.imageId && !image.historical));
      if (row) setResult({ row, fieldId });
    }).catch(() => {});
    return () => action.abort();
  }, [fieldId]);
  if (!result || result.fieldId !== fieldId) return null;
  const tr = getLocale() === "tr";
  const { row } = result;
  return <div className="vision-signal">
    <strong>{tr ? "Drone görüntüsü" : "Drone imagery"}</strong>
    <p>{row.result.regions} {tr ? "yabancı ot adayı · saha teyidi gerekli" : "weed candidate regions · field review needed"}</p>
    <button type="button" className="secondary" onClick={onOpen}>{tr ? "Architect’te incele" : "Review in Architect"}</button>
  </div>;
}
