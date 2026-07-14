// toast.js — transient notifications + a promise-based confirm modal.

import { el, clear } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';

const root = () => document.getElementById('toasts');

export function toast(message, kind = 'ok', ms = 2400) {
  const node = el('div', { class: `toast ${kind}` });
  node.innerHTML = `${iconSVG(kind === 'err' ? 'x-circle' : kind === 'warn' ? 'alert' : 'check')}<span></span>`;
  node.querySelector('span').textContent = message;
  root().appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(8px)';
    setTimeout(() => node.remove(), 220);
  }, ms);
}

export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const overlay = el('div', { class: 'overlay' });
    const modal = el('div', { class: 'modal' });
    modal.innerHTML = `
      <div class="modal__head"><h3></h3></div>
      <div class="modal__body"><p style="color:var(--fg-muted);line-height:1.6"></p></div>
      <div class="modal__foot">
        <button class="btn" data-act="cancel">Cancel</button>
        <button class="btn ${danger ? '' : 'btn--primary'}" data-act="ok" ${danger ? 'style="background:var(--danger);border-color:transparent;color:#fff"' : ''}></button>
      </div>`;
    modal.querySelector('h3').textContent = title;
    modal.querySelector('p').textContent = message;
    modal.querySelector('[data-act="ok"]').textContent = confirmText;
    overlay.appendChild(modal);
    document.getElementById('overlayRoot').appendChild(overlay);

    const close = (val) => { overlay.remove(); resolve(val); };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(false); });
    modal.querySelector('[data-act="cancel"]').onclick = () => close(false);
    modal.querySelector('[data-act="ok"]').onclick = () => close(true);
    document.addEventListener('keydown', function esc(e) {
      if (e.key === 'Escape') { close(false); document.removeEventListener('keydown', esc); }
    });
  });
}
