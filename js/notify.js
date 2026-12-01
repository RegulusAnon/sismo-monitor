/**
 * notify.js — Alertas sonoros (Web Audio, sem arquivos), notificações do navegador e toasts.
 */

import { t } from './i18n.js';
import { escapeHtml } from './utils.js';

let audioCtx = null;

/** Precisa ser chamado a partir de um clique do usuário (política de autoplay dos navegadores). */
export function unlockAudio() {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {
    audioCtx = null;
  }
}

/** Toca uma sequência de bipes. kind: 'quake' (2 bipes) ou 'tsunami' (sirene curta). */
export function playAlert(kind = 'quake') {
  if (!audioCtx) return;
  const notes = kind === 'tsunami'
    ? [[880, 0], [660, 0.25], [880, 0.5], [660, 0.75], [880, 1.0]]
    : [[740, 0], [988, 0.18]];
  const t0 = audioCtx.currentTime;
  for (const [freq, offset] of notes) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = kind === 'tsunami' ? 'sawtooth' : 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.22);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0 + offset);
    osc.stop(t0 + offset + 0.25);
  }
}

/** Pede permissão de notificação. Retorna true se concedida. */
export async function requestBrowserPermission() {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

export function browserNotify(title, body, { tag, onClick } = {}) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag, icon: 'assets/favicon.svg', renotify: Boolean(tag) });
    n.onclick = () => { window.focus(); onClick?.(); n.close(); };
  } catch {
    /* alguns navegadores móveis só permitem notificações via Service Worker */
  }
}

/** Mensagem temporária na tela. level: 'info' | 'warn' | 'danger' */
export function toast(message, { level = 'info', timeoutMs = 7000, onClick } = {}) {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast toast-${level}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" aria-label="${escapeHtml(t('close'))}">✕</button>`;
  el.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); el.remove(); });
  if (onClick) {
    el.classList.add('clickable');
    el.addEventListener('click', () => { onClick(); el.remove(); });
  }
  box.prepend(el);
  while (box.children.length > 4) box.lastElementChild.remove();
  setTimeout(() => el.remove(), timeoutMs);
}

// ---------------------------------------------------------------------------
// Contador no título da aba: "(3) Sismo Monitor"
// ---------------------------------------------------------------------------
const baseTitle = document.title;
let unseen = 0;

export function bumpTitle(n = 1) {
  if (!document.hidden) return;
  unseen += n;
  document.title = `(${unseen}) ${baseTitle}`;
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    unseen = 0;
    document.title = baseTitle;
  }
});
