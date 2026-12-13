import { evaluateCropStage } from "../../../../shared/crop-curve";
import { cropLabel, text } from "./presentation";

export function configuredCoefficient(configuration, day) {
  return evaluateCropStage(configuration.calendar, configuration.kc, day)?.coefficient ?? configuration.kc.initial;
}

const stages = [
  ["development", "Gelişme başlangıcı", "Development starts"],
  ["mid", "Tam örtü başlangıcı", "Full cover starts"],
  ["late", "Olgunlaşma başlangıcı", "Maturation starts"],
  ["end", "Model sezonu sonu", "End of modeled season"],
];

export function calendarFrom(form, profile) {
  if (!profile) return undefined;
  return {
    profile, stages: {
      development: form.get("crop-development"), mid: form.get("crop-mid"),
      late: form.get("crop-late"), end: form.get("crop-end"),
      source: form.get("crop-source"), cultivar: form.get("crop-cultivar"),
      permission: form.get("crop-permission") === "on",
    },
  };
}

export default function CropCalendarFields({ profile }) {
  return <fieldset className="zone-form-panel">
    <legend>{cropLabel(profile)} · {text("Araştırma takvimi", "Research calendar")}</legend>
    <p>{text("Saha kaydından büyüme evrelerini gir. Takvim ve kaynak sezonla birlikte saklanır.",
      "Enter stage dates from your field records. The season retains the calendar and its source.")}</p>
    <div className="zone-form-grid">
      {stages.map(([key, tr, en]) => <label key={key}>{text(tr, en)}<input name={"crop-" + key} type="date" required/></label>)}
      <label>{text("Çeşit", "Cultivar")}<input name="crop-cultivar" required minLength={2} maxLength={80}/></label>
      <label>{text("Evre takviminin kaynağı", "Stage calendar source")}<input name="crop-source" required minLength={5} maxLength={200}/></label>
    </div>
    <label className="zone-check"><input name="crop-permission" type="checkbox" required/>
      {text("Bu saha kayıtlarını kullanmaya yetkim var.", "I have permission to use these field records.")}</label>
  </fieldset>;
}
