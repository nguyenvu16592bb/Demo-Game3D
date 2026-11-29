// home.js — home page language toggle (browser only, no own state).
// The home page has no state machine: it uses getLang()/setLang() and
// re-applies the static [data-i18n] labels on toggle.
import { applyI18n, getLang, setLang } from './i18n.js';

function init() {
  const btn = document.getElementById('btn-lang');
  if (!btn) return;
  const render = () => {
    const lang = getLang();
    applyI18n(lang);
    btn.textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
  };
  btn.onclick = () => {
    setLang(getLang() === 'vi' ? 'en' : 'vi');
    render();
  };
  render();
}
document.addEventListener('DOMContentLoaded', init);
