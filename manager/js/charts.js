// 図はすべて実データから描く。色は検証済みの4色（青・橙・青緑・黄）とブランドの深緑だけ
import { esc } from './ui.js';
import { yen, yenShort } from './money.js';

export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

// 横棒（大きい順）。budget を渡すと予算の目印を描く
export function hbars(rows, { act } = {}) {
  if (!rows.length) return '<p class="muted small">データがありません。</p>';
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.budget || 0)));
  return rows.map((r) => `<div class="hbar"${act && r.id ? ` data-act="${act}" data-id="${esc(r.id)}" role="button"` : ''} title="${esc(r.name)} ${yen(r.value)}${r.budget ? ' / 予算 ' + yen(r.budget) : ''}">
    <span class="name">${esc(r.name)}</span>
    <span class="track"><i style="width:${(r.value / max) * 100}%;${r.budget && r.value > r.budget ? 'background:var(--danger)' : ''}"></i>${r.budget ? `<b style="left:calc(${(r.budget / max) * 100}% - 1px)"></b>` : ''}</span>
    <span class="val">${yen(r.value)}${r.pct != null ? `<span class="muted tiny"> ${r.pct}%</span>` : ''}</span></div>`).join('');
}

// 積み上げ1本（構成比）。各区切りに2pxの隙間
export function stack(parts) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  if (!total) return '<p class="muted small">まだ支払いがありません。</p>';
  return `<div class="stack" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${yen(p.value)}`).join('、'))}">${parts.filter((p) => p.value > 0).map((p) => `<i style="flex:${p.value} 1 0;background:${p.color}" title="${esc(p.name)} ${yen(p.value)}"></i>`).join('')}</div>
  <div class="legend">${parts.map((p) => `<span><i style="background:${p.color}"></i>${esc(p.name)} ${yen(p.value)}（${Math.round((p.value / total) * 100)}%）</span>`).join('')}</div>`;
}

// 折れ線（月ごと）。series: [{ name, color, values[] }]
export function lineChart(labels, series, { height = 170 } = {}) {
  const W = 340; const H = height; const L = 44; const R = 10; const T = 12; const B = 22;
  const all = series.flatMap((s) => s.values);
  const max = Math.max(1, ...all) * 1.08;
  const x = (i) => L + (labels.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max].map((v) => Math.round(v / 10000) * 10000);
  const step = Math.ceil(labels.length / 6);
  const svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((s) => s.name + ' 最新 ' + yen(s.values[s.values.length - 1] || 0)).join('、'))}" data-line='${esc(JSON.stringify({ labels, series: series.map((s) => ({ name: s.name, values: s.values })) }))}'>
    ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${yenShort(t)}</text>`).join('')}
    ${labels.map((l, i) => (i % step === 0 || i === labels.length - 1 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>` : '')).join('')}
    ${series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>
      ${s.values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="${labels.length > 12 ? 2 : 3.5}" fill="${s.color}" stroke="var(--bg)" stroke-width="2"/>`).join('')}`).join('')}
    <line class="xh" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--text-3)" stroke-width="1" visibility="hidden"/>
  </svg>`;
  return svg + `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}（最新 ${yen(s.values[s.values.length - 1] || 0)}）</span>`).join('')}</div>`;
}

// 折れ線のホバー（指でなぞる・マウス）
export function bindLineHover(root) {
  root.querySelectorAll('svg[data-line]').forEach((svg) => {
    const data = JSON.parse(svg.dataset.line);
    let tip = null;
    const move = (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * 340;
      const n = data.labels.length;
      const i = n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - 44) / (340 - 54)) * (n - 1))));
      const xi = n <= 1 ? 44 + (340 - 54) / 2 : 44 + (i * (340 - 54)) / (n - 1);
      const xh = svg.querySelector('.xh'); xh.setAttribute('x1', xi); xh.setAttribute('x2', xi); xh.setAttribute('visibility', 'visible');
      if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.append(tip); }
      tip.textContent = `${data.labels[i]}　` + data.series.map((s) => `${s.name} ${yen(s.values[i])}`).join('　');
      tip.style.left = Math.min(window.innerWidth - 120, Math.max(120, r.left + (xi / 340) * r.width)) + 'px';
      tip.style.top = r.top + 'px';
    };
    const end = () => { svg.querySelector('.xh')?.setAttribute('visibility', 'hidden'); tip?.remove(); tip = null; };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', end); svg.addEventListener('pointercancel', end); svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') setTimeout(end, 1200); });
  });
}
