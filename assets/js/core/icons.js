// icons.js — reference the inline SVG sprite defined in index.html.

export function iconSVG(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export function icon(name, cls = '') {
  const wrap = document.createElement('span');
  wrap.style.display = 'contents';
  wrap.innerHTML = iconSVG(name, cls);
  return wrap.firstElementChild;
}
