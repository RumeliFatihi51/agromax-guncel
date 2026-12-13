(() => {
  const key = "agromax-operations-offline-v1";
  const panel = document.getElementById("offline-operation");
  const status = document.getElementById("operation-status");
  const form = panel.querySelector("form");
  const read = () => JSON.parse(localStorage.getItem(key) || "null");
  let snapshot;
  try { snapshot = read(); } catch {}
  if (!snapshot?.row || !Array.isArray(snapshot.drafts)) return;
  const { row, field } = snapshot;
  const title = panel.querySelector("h2");
  title.textContent = row.plan.title;
  panel.querySelector("[data-operation-field]").textContent = field.name + " · " + row.plan.day + " · " + row.plan.team;
  panel.querySelector("[data-operation-location]").textContent = row.plan.source?.coordinates?.join(", ") || "Bu görev için ayrı kontrol noktası kayıtlı değil.";
  panel.querySelector("[data-operation-notes]").textContent = [row.plan.source?.instruction, row.plan.notes].filter(Boolean).join(" · ");
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
  form.elements.day.value = today;
  form.elements.day.max = today;
  panel.hidden = false;

  async function getPhoto(file) {
    if (!file?.size) return null;
    if (!file.type.startsWith("image/") || file.size > 18_000_000) throw new Error("En fazla 18 MB boyutunda bir fotoğraf seç.");
    const photo = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 900 / Math.max(photo.width, photo.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(photo.width * scale));
      canvas.height = Math.max(1, Math.round(photo.height * scale));
      canvas.getContext("2d").drawImage(photo, 0, 0, canvas.width, canvas.height);
      for (const quality of [.8,.6,.4,.22]) {
        const data = canvas.toDataURL("image/jpeg",quality);
        if (data.length <= 200_000) return data;
      }
      throw new Error("Daha küçük bir fotoğraf seç.");
    } finally { photo.close(); }
  }

  window.addEventListener("storage", event => {
    if (event.key !== key) return;
    const current = read();
    if (!current || current.user !== snapshot.user || current.org !== snapshot.org || current.row.id !== row.id) {
      panel.hidden = true;
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const data = new FormData(form);
      const val = key => data.get(key)==="" ? null : Number(data.get(key));
      const outcome = {
        observedOn:String(data.get("day")), observation:String(data.get("observation")).trim(),
        finding:String(data.get("finding")),minutes:val("minutes"),water:val("water"),cost:val("cost"),
        moisture:val("moisture"),depthCm:val("depth"),
        checklist:{site:data.has("site"),measurement:data.has("measurement")},photo:await getPhoto(data.get("photo")),
      };
      if (outcome.observation.length<8 || ((outcome.moisture===null)!==(outcome.depthCm===null)))
        throw new Error("Gözlem en az 8 karakter olmalı. Nem ve derinliği birlikte gir.");
      const draft = {action:"observe",id:row.id,revision:row.revision,mutation:crypto.randomUUID().replaceAll("-",""),outcome};
      const append = () => {
        const current=read();
        if (!current || current.user!==snapshot.user || current.org!==snapshot.org || current.row.id!==row.id || current.row.revision!==row.revision)
          throw new Error("Cihazdaki görev kopyası değişti. Bu ekranı yeniden aç.");
        if(current.drafts.length>=12) throw new Error("Eşitlenmemiş 12 saha sonucu sınırına ulaşıldı.");
        localStorage.setItem(key,JSON.stringify({...current,drafts:[...current.drafts,draft]}));
      };
      if (navigator.locks) await navigator.locks.request(key,append);
      else append();
      form.reset();
      form.elements.day.value=today;
      status.textContent="Gözlem bu cihazda kaydedildi. Bağlantı gelince Saha ekranını aç.";
    } catch(error) {
      status.textContent=error.message || "Gözlem kaydedilemedi.";
    } finally {button.disabled=false;}
  });
})();
