const key = "agromax-offline-v1";
const byId = (id) => document.getElementById(id);
let state;
try { state = JSON.parse(localStorage.getItem(key) || "null"); } catch {}

if (state?.field && Array.isArray(state.tasks) && Array.isArray(state.drafts)) {
  byId("workspace").hidden = false;
  byId("status").textContent = "Bu tarayıcıda saklanan saha özeti gösteriliyor.";
  byId("field").textContent = state.field.name;
  byId("summary").textContent = `${state.field.crop || "Ürün belirtilmedi"} · Sınır ve kayıt sürümü ${state.field.version}`;
  byId("no-tasks").hidden = state.tasks.length > 0;
  for (const task of state.tasks) {
    const item = document.createElement("li");
    item.textContent = `${task.date} · ${task.name}`;
    byId("tasks").append(item);
  }
  const updateCount = () => {
    byId("draft-count").textContent = `${state.drafts.length} eşitlenmemiş saha notu`;
  };
  updateCount();
  const localDate = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });
  byId("note-form").elements.date.value = localDate.format(new Date());
  let resuming = false;
  const canResume = () => navigator.onLine && !byId("workspace").hidden && state.drafts.length &&
    !byId("note-form").elements.observation.value.trim();
  window.addEventListener("online", async () => {
    if (!canResume()) {
      byId("status").textContent = "Bağlantı geri geldi. Taslağını tamamlayıp AgroMax’ı açabilirsin.";
      return;
    }
    if (resuming) return;
    resuming = true;
    try {
      for (const delay of [0, 350, 900]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        if (!canResume()) return;
        const response = await fetch("/?resume=offline", { cache: "no-store", signal: AbortSignal.timeout(2500) }).catch(() => null);
        if (response?.ok && canResume()) {
          location.replace("/?resume=offline#access");
          return;
        }
      }
      byId("status").textContent = "AgroMax’a henüz ulaşılamadı. Taslakların bu cihazda kayıtlı.";
    } finally {
      resuming = false;
    }
  });
  window.addEventListener("storage", event => {
    if (event.key !== key) return;
    let current;
    try { current = JSON.parse(event.newValue || "null"); } catch {}
    if (!current?.field || !Array.isArray(current.drafts) || current.userId !== state.userId || current.organizationId !== state.organizationId ||
        current.field.id !== state.field.id || current.field.version !== state.field.version) {
      byId("workspace").hidden = true;
      byId("status").textContent = "Bu çevrimdışı kopya değişti. Sayfayı yeniden açın.";
    } else {
      state = current;
      updateCount();
    }
  });
  byId("note-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const observation = String(values.get("observation") || "").trim();
    if (!observation) {
      byId("status").textContent = "Saha notunu yazın.";
      return;
    }
    try {
      const append = () => {
        const current = JSON.parse(localStorage.getItem(key) || "null");
        if (!current?.field || !Array.isArray(current.drafts) || current.userId !== state.userId || current.organizationId !== state.organizationId ||
          current.field.id !== state.field.id || current.field.version !== state.field.version)
          throw new Error("Bu çevrimdışı kopya değişti. Sayfayı yeniden açın.");
        if (current.drafts.length >= 20) throw new Error("Eşitlenmemiş 20 not sınırına ulaşıldı.");
        current.drafts.push({
          draftId: crypto.randomUUID().replaceAll("-", ""),
          date: String(values.get("date")), observation, fieldVersion: state.field.version,
          geometryHash: state.field.geometryHash, fieldName: state.field.name, crop: state.field.crop,
        });
        localStorage.setItem(key, JSON.stringify(current));
        state = current;
      };
      if (navigator.locks) await navigator.locks.request(key, append);
      else append();
      if (form.elements.observation.value.trim() === observation) form.elements.observation.value = "";
      byId("status").textContent = "Saha notu taslak olarak kaydedildi.";
      updateCount();
    } catch (error) {
      byId("status").textContent = error.message || "Taslak kaydedilemedi.";
    }
  });
} else {
  byId("status").textContent = "Bu tarayıcıda kaydedilmiş çevrimdışı parsel yok.";
}
