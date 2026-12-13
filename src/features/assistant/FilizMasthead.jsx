import Panorama from "../cinema/Panorama";
import { translate } from "../../i18n/locale.js";
import { FilizAvatar } from "../../components/Brand";

export default function FilizMasthead({ description, status, modelAvailable = false }) {
  return (
    <header className="filiz-stage ag-frame">
      <Panorama scene="assistant" tone="forest" />
      <div className="filiz-stage-identity">
        <FilizAvatar size={40} />
        <h1>{translate("Filiz")}<span>{translate("AI")}</span></h1>
        <p>{description}</p>
      </div>
      <span className="filiz-stage-status" data-ready={modelAvailable}>{status}</span>
    </header>
  );
}
