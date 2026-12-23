export function canShowDesktopDemoArchive() {
  return typeof navigator !== "undefined" && typeof location !== "undefined" &&
    location.origin === "http://127.0.0.1:5173" && navigator.userAgent.includes("AgroMaxDesktop/");
}
