import english from './en.json' with { type: 'json' };

export function getLocale() {
  try { return localStorage.getItem('agromax.locale') === 'tr' ? 'tr' : 'en'; }
  catch { return 'en'; }
}
export function translate(text) {
  return getLocale() === 'tr' ? text : (english[text] || text);
}
export function setLocale(locale) {
  localStorage.setItem('agromax.locale', locale === 'tr' ? 'tr' : 'en');
  window.location.reload();
}
if (typeof document !== 'undefined') document.documentElement.lang = getLocale();
