import { translate } from "../i18n/locale.js";
import { useEffect, useState } from "react";
import AccountRecovery from "./AccountRecovery";
import { ArrowUpRight, ShieldCheck, Eye, EyeOff } from "lucide-react";
import { api } from "../api";
import SceneFilm from "../features/cinema/SceneFilm";
import { filmForScene } from "../features/cinema/sceneFilms";
import RouteCurtain from "../features/cinema/RouteCurtain";
export default function Auth({ onLogin, existingOnly = false }) {
  const [register, setRegister] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [runtime, setRuntime] = useState(null),
    [recovery, setRecovery] = useState(() =>
      new URLSearchParams(window.location.search).get("flow") === "reset"
        ? "reset"
        : "",
    );
  useEffect(() => {
    const controller = new AbortController();
    api("runtime", undefined, "GET", { signal: controller.signal })
      .then(setRuntime)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onLogin(
        await api(
          register ? "register" : "login",
          Object.fromEntries(new FormData(e.target)),
        ),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="observation-auth">
      <RouteCurtain id={recovery || (register ? "register" : "login")} />
      <header className="observation-auth-bar">
        <img src="/brand/agromax-logo-light-v1.svg" width="151" height="36" alt="AgroMax" />
        <span>{translate("Hesap alanı")}</span>
      </header>
      <section className="observation-auth-scene">
        <SceneFilm film={filmForScene("portal")} priority loop />
        <div className="observation-auth-inscription">
          <span>{translate("AGROMAX / OBSERVATION PORTAL")}</span>
          <h1>{translate("Gözlem.")}<br />{translate("Bağlam.")}<br />{translate("Yeni bir başlangıç.")}</h1>
          <p>{translate("Toprağa yakın, veriye bağlı bir bakış.")}</p>
        </div>
      </section>
      <section className="observation-auth-panel" aria-labelledby="observation-auth-title">
        <div className="observation-auth-form">
          {!existingOnly && <div className="observation-auth-tabs" role="group" aria-label={translate("Hesap işlemi")}>
            <button
              className={!register ? "selected" : ""}
              aria-pressed={!register}
              disabled={busy}
              onClick={() => {
                setRegister(false);
                setRecovery("");
                setError("");
              }}
            >{translate("Giriş yap")}</button>
            <button
              className={register ? "selected" : ""}
              aria-pressed={register}
              disabled={busy}
              onClick={() => {
                setRegister(true);
                setRecovery("");
                setError("");
              }}
            >{translate("Hesap oluştur")}</button>
          </div>}
          {existingOnly && <a href="/">{translate("Misafir olarak devam et")}</a>}
          <h2 id="observation-auth-title">
            {recovery ? translate("Erişimini yenile.") : register ? translate("Yeni bir bakış aç.") : translate("Yeniden hoş geldin.")}
          </h2>
          {recovery ? (
            <AccountRecovery
              mode={recovery}
              available={!!runtime?.emailConfigured}
              onBack={() => {
                setRecovery("");
                setRegister(false);
                window.history.replaceState({}, "", window.location.pathname);
              }}
            />
          ) : (
            <form onSubmit={submit}>
              {register && (
                <label>{translate("Adınız soyadınız")}<input
                    name="name"
                    autoComplete="name"
                    required
                    maxLength={100}
                    placeholder={translate("Adınız ve soyadınız")}
                  />
                </label>
              )}
              <label>{translate("E-posta adresiniz")}<input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  placeholder="E-posta adresinizi girin"
                />
              </label>
              <label>{translate("Şifreniz")}<span className="auth-password-field">
                  <input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    minLength={register ? 12 : undefined}
                    maxLength={256}
                    required
                    autoComplete={
                      register ? "new-password" : "current-password"
                    }
                    placeholder={register ? "En az 12 karakter" : translate("Şifrenizi girin")}
                  />
                  <button
                    type="button"
                    className="auth-password-toggle"
                    aria-label={
                      showPassword ? translate("Şifreyi gizle") : translate("Şifreyi göster")
                    }
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
              </label>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              {register &&
                runtime?.runtime === "commercial" &&
                !runtime.emailConfigured && (
                  <p role="status">{translate("Yeni hesap kaydı için e-posta hizmetinin etkinleştirilmesi gerekiyor.")}</p>
                )}
              <button
                className="primary full"
                disabled={
                  busy ||
                  (register &&
                    runtime?.runtime === "commercial" &&
                    !runtime.emailConfigured)
                }
              >
                {busy
                  ? translate("İşlem yapılıyor…")
                  : register
                    ? translate("Hesabımı oluştur")
                    : translate("Platforma giriş yap")}
                <ArrowUpRight size={18} />
              </button>
            </form>
          )}
          {!register && !recovery && runtime?.runtime === "commercial" && (
            <button
              className="text-button"
              onClick={() => setRecovery("forgot")}
            >{translate("Şifremi unuttum")}</button>
          )}
          <div className="auth-trust">
            <ShieldCheck size={20} />
            <span>{translate("Verileriniz size ait.")}<br />
              <small>{translate("Yalnızca kendi işletmenizin kayıtlarına erişirsiniz.")}</small>
            </span>
          </div>
        </div>
        <small className="observation-auth-footer">
          {runtime?.runtime === "commercial"
            ? translate("Hesap ve işletme çalışma alanı")
            : translate("Agromax · Parsel ve tarımsal veri çalışma alanı")}
        </small>
      </section>
    </main>
  );
}
