import { translate } from "../i18n/locale.js";
import { Component } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";

export default class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous) {
    if (previous.resetKey !== this.props.resetKey && this.state.failed)
      this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <section className="studio-module-empty" role="alert">
        <span>
          <TriangleAlert size={30} />
        </span>
        <h2>{translate("Bu çalışma alanı açılamadı.")}</h2>
        <p>{translate("Sayfayı yeniden yükleyerek tekrar deneyebilirsin. Kaydedilmemiş çizimler yenilemede kaybolabilir.")}</p>
        <button className="primary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} />{translate("Yeniden yükle")}</button>
      </section>
    );
  }
}
