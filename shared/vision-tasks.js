export const visionTasks = {
  weed: { names: ["Yabancı ot", "Weeds"], engine: "segment", metric: "IoU" },
  disease: { names: ["Hastalık belirtisi", "Disease symptoms"], engine: "segment", metric: "IoU" },
  stress: { names: ["Yaprak stresi", "Leaf stress"], engine: "segment", metric: "IoU" },
  frost: { names: ["Don hasarı", "Frost damage"], engine: "segment", metric: "IoU" },
  hail: { names: ["Dolu hasarı", "Hail damage"], engine: "segment", metric: "IoU" },
  flood: { names: ["Su basması", "Flood damage"], engine: "segment", metric: "IoU" },
  emergence: { names: ["Bitki çıkış sayımı", "Emergence count"], engine: "detect", metric: "mAP50–95 / MAE" },
  row_gap: { names: ["Sıra boşluğu", "Row gaps"], engine: "detect", metric: "mAP50–95 / MAE" },
};
