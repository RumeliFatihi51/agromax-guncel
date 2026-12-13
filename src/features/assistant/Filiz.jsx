import SpatialEntry from "../spatial/SpatialEntry";
import { translate } from "../../i18n/locale.js";
import { useState } from "react";
import { ArrowUpRight, BookOpen, Send, ShieldCheck } from "lucide-react";
import FilizMasthead from "./FilizMasthead";
import FilizConversation from "./FilizConversation";
export default function Filiz({ fields, tasks, onNavigate, initialQuestion = "" }) {
  const [question, setQuestion] = useState(initialQuestion),
    [messages, setMessages] = useState([]);
  function ask(text) {
    if (!text.trim()) return;
    const pending = tasks.filter((t) => !t.done);
    const query = text.toLocaleLowerCase("tr-TR");
    let answer;
    if (/^(selam|merhaba|hey|günaydın|iyi akşamlar)[!.\s]*$/.test(query))
      answer = "Merhaba! Parsellerini özetleyebilir veya bekleyen görevlerine birlikte bakabiliriz.";
    else if (/görev|plan|takvim/.test(query))
      answer = pending.length
        ? `Kayıtlı ${pending.length} tamamlanmamış göreviniz var: ${pending.map((t) => `${t.name} (${t.date})`).join("; ")}. Kaynak: kendi görev kayıtlarınız.`
        : translate("Kayıtlarınızda tamamlanmamış görev bulunmuyor. Kaynak: kendi görev kayıtlarınız.");
    else if (
      /tarla|parsel|alan/.test(query) &&
      !/sula|hast|gübre|verim|neden|ndv[iı]|ndm[iı]|ndw[iı]/.test(query)
    )
      answer = fields.length
        ? `${fields.length} kayıtlı tarlanız var: ${fields.map((f) => `${f.name}, ${f.area.toLocaleString("tr-TR")} dekar (${f.geometry ? translate("çizilmiş sınırdan yaklaşık hesap") : translate("kullanıcı beyanı")})`).join("; ")}. Kaynak: kendi tarla kayıtlarınız.`
        : translate("Henüz tarla kaydınız bulunmuyor. Haritadan ilk parselinizi çizebilirsiniz.");
    else
      answer =
        "Bu soruyu kayıt rehberiyle yanıtlayamıyorum. Parsellerin veya bekleyen görevlerin hakkında soru sorabilirsin.";
    setMessages((m) => [...m, { question: text, answer }]);
    setQuestion("");
  }
  return (
    <section className="filiz-workbench filiz-guide">
      <FilizMasthead description={translate("Sorularını, parsel kayıtlarınla birlikte incele.")} status={translate("Kayıt rehberi")} />
      <div className="filiz-research">
        <section className="business-settings-section filiz-composer" aria-labelledby="guide-composer-heading">
          <header className="filiz-section-heading"><h2 id="guide-composer-heading">{translate("Filiz’e sor")}</h2></header>
          <p className="filiz-model-note"><BookOpen size={18} aria-hidden="true" />{translate("Dil modeli kullanılamıyor. Filiz, parsel ve görev kayıtlarını özetleyebilir.")}</p>
          <FilizConversation messages={messages} renderAnswer={(message) => <p>{message.answer}</p>} />
          <div className="filiz-query-starters" aria-label={translate("Soru önerileri")}>
            {[translate("Tarlalarımı özetle"), translate("Bekleyen görevlerim neler?")].map((prompt) => (
              <button type="button" onClick={() => ask(prompt)} key={prompt}>
                {prompt}<ArrowUpRight size={18} aria-hidden="true" />
              </button>
            ))}
          </div>
          <form className="filiz-question-form" onSubmit={(event) => { event.preventDefault(); ask(question.trim()); }}>
            <label>{translate("Sorun")}<textarea rows={2} value={question} onChange={(event) => setQuestion(event.target.value)}
                maxLength={1000} required placeholder={translate("Filiz’e bir soru yazın…")} aria-label="Filiz'e sorunuz" />
            </label>
            <button className="primary" disabled={!question.trim()}><Send size={17} aria-hidden="true" />{translate("Soruyu gönder")}</button>
          </form>
        </section>
        <aside className="business-settings-section filiz-source-drawer">
          <header className="filiz-section-heading"><h2>{translate("Kayıtların")}</h2></header>
          <dl className="filiz-guide-sources">
            <div><dt>{translate("Parseller")}</dt><dd>{fields.length}</dd></div>
            <div><dt>{translate("Bekleyen görevler")}</dt><dd>{tasks.filter((task) => !task.done).length}</dd></div>
          </dl>
          <SpatialEntry inline field={fields.find(item=>item.geometry)} onNavigate={onNavigate}/>
          <button className="text-button" onClick={() => onNavigate("fields")}>{translate("Parsellerime git")}<ArrowUpRight size={16} /></button>
        </aside>
      </div>
      <aside className="business-data-note"><ShieldCheck size={18} /><p>{translate("Rehber yalnızca çalışma alanındaki kayıtları kullanır.")}</p></aside>
    </section>
  );
}
