// Cesium resolves links against a virtual directory. The proxy serves only the
// selected files and keeps large tile payloads lazy, including implicit subtrees.
export function localFlightScan(input, { origin = location.origin, urls = URL, id = crypto.randomUUID() } = {}) {
  const files = [...input].filter(file => file.webkitRelativePath);
  if (!files.length) throw new Error("empty");
  const roots = files.filter(file => file.name.toLowerCase() === "tileset.json")
    .sort((a, b) => a.webkitRelativePath.split("/").length - b.webkitRelativePath.split("/").length);
  if (!roots[0] || (roots[1] && roots[0].webkitRelativePath.split("/").length === roots[1].webkitRelativePath.split("/").length))
    throw new Error("root");
  const prefix = "/__agromax_local_3d/" + id + "/";
  const indexed = new Map(files.map(file => [file.webkitRelativePath, file]));
  const open = new Map();
  const rootPath = roots[0].webkitRelativePath;
  return {
    name: rootPath.split("/")[0],
    url: origin + prefix + rootPath.split("/").map(encodeURIComponent).join("/"),
    proxy: {
      getURL(resource) {
        const requested = new URL(resource, origin);
        if (requested.origin !== origin || !requested.pathname.startsWith(prefix)) throw new Error("external");
        const key = decodeURIComponent(requested.pathname.slice(prefix.length));
        if (!indexed.has(key)) throw new Error("missing");
        if (!open.has(key)) open.set(key, urls.createObjectURL(indexed.get(key)));
        return open.get(key);
      },
    },
    dispose() {
      for (const url of open.values()) urls.revokeObjectURL(url);
      open.clear();
      indexed.clear();
    },
  };
}
