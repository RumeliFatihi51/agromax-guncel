import { useCallback, useEffect, useState } from "react";
import { modules, canonicalPage } from "../features/modules";

type WorkspaceParams = { field?: string; metric?: string; date?: string; earlier?: string; analysis?: string; priorAnalysis?: string; decision?: string; region?: string; view?: string; plan?: string; zone?: string; season?: string; point?: string; preserveScroll?: boolean };

function readLocation() {
  const [route, query] = window.location.hash.slice(1).split("?", 2);
  const id = canonicalPage(route);
  const params = new URLSearchParams(query);
  return {
    page: modules.some(([key]) => key === id) ? id : "overview",
    field: params.get("field") || "",
    metric: params.get("metric") || "",
    date: params.get("date") || "",
    earlier: params.get("earlier") || "",
    analysis: params.get("analysis") || "",
    priorAnalysis: params.get("priorAnalysis") || "",
    decision: params.get("decision") || "",
    region: params.get("region") || "",
    view: params.get("view") || "",
    plan: params.get("plan") || "",
    zone: params.get("zone") || "",
    season: params.get("season") || "",
    point: params.get("point") || "",
  };
}

export default function useWorkspacePage() {
  const [location, updateLocation] = useState(readLocation);
  useEffect(() => {
    const changed = () => updateLocation(readLocation());
    window.addEventListener("popstate", changed);
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("popstate", changed);
      window.removeEventListener("hashchange", changed);
    };
  }, []);
  const setPage = useCallback((id: string, params: WorkspaceParams = {}, replace = false) => {
    const next = canonicalPage(id);
    const search = new URLSearchParams();
    if (params.field) search.set("field", params.field);
    if (params.metric) search.set("metric", params.metric);
    if (params.date) search.set("date", params.date);
    if (params.earlier) search.set("earlier", params.earlier);
    if (params.analysis) search.set("analysis", params.analysis);
    if (params.priorAnalysis) search.set("priorAnalysis", params.priorAnalysis);
    if (params.decision) search.set("decision", params.decision);
    if (params.region) search.set("region", params.region);
    for (const key of ["view", "plan", "zone", "season", "point"] as const) {
      if (params[key]) search.set(key, params[key]);
    }
    const hash = `#${next}${search.size ? `?${search}` : ""}`;
    if (window.location.hash !== hash) {
      if (replace) window.history.replaceState({}, "", hash);
      else window.history.pushState({}, "", hash);
      updateLocation(readLocation());
    }
    if (!replace && !params.preserveScroll) window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  return [location.page, setPage, location] as const;
}
