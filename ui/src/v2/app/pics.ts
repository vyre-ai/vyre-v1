// Little pictures of an app, as in the prototype (pic()). Static drawings: nothing in them comes from data.
export const pic = (k: string): string => {
  const L = 'stroke:var(--edge2);fill:none;stroke-width:1', F = 'fill:var(--raised);stroke:var(--edge2);stroke-width:1', A = 'fill:var(--vf-c-line)', G = 'fill:var(--edge2)';
  const sv = (b: string): string => `<svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid meet">${b}</svg>`;
  if (k === 'board') {
    let b = ''; ([[14, 4], [60, 3], [106, 2]] as [number, number][]).forEach(([x, n]) => { b += `<rect x="${x}" y="16" width="40" height="92" rx="6" style="fill:var(--main);${L.slice(0, 0)}opacity:.7"/>`; for (let i = 0; i < n; i++) b += `<rect x="${x + 4}" y="${22 + i * 22}" width="32" height="17" rx="3.5" style="${F}"/><rect x="${x + 8}" y="${27 + i * 22}" width="18" height="2.5" rx="1.2" style="${G}"/><rect x="${x + 8}" y="${32 + i * 22}" width="12" height="2.5" rx="1.2" style="${G};opacity:.6"/>`; });
    return sv(b + `<rect x="110" y="22" width="2.5" height="17" rx="1.2" style="${A}"/>`);
  }
  if (k === 'table') {
    let b = `<rect x="14" y="16" width="132" height="92" rx="6" style="${F}"/><path d="M14 32h132" style="${L}"/>`;
    for (let i = 0; i < 5; i++) b += `<rect x="22" y="${42 + i * 13}" width="${30 + (i * 11) % 26}" height="3" rx="1.5" style="${G}"/><rect x="80" y="${42 + i * 13}" width="22" height="3" rx="1.5" style="${G};opacity:.6"/><rect x="118" y="${42 + i * 13}" width="18" height="3" rx="1.5" style="${i === 1 ? A : G + ';opacity:.6'}"/>`;
    return sv(b + `<rect x="22" y="22" width="26" height="3" rx="1.5" style="${G}"/>`);
  }
  if (k === 'thread') {
    let b = `<rect x="14" y="16" width="50" height="92" rx="6" style="${F}"/><rect x="70" y="16" width="76" height="92" rx="6" style="${F}"/>`;
    for (let i = 0; i < 5; i++) b += `<rect x="20" y="${24 + i * 16}" width="${26 + (i * 7) % 14}" height="3" rx="1.5" style="${G}"/><rect x="20" y="${30 + i * 16}" width="18" height="2.5" rx="1.2" style="${G};opacity:.5"/>`;
    return sv(b + `<rect x="78" y="26" width="52" height="3" rx="1.5" style="${G}"/><rect x="78" y="33" width="40" height="3" rx="1.5" style="${G};opacity:.6"/><rect x="78" y="56" width="60" height="34" rx="5" style="fill:var(--side)"/><rect x="82" y="62" width="2.5" height="22" rx="1.2" style="${A}"/><rect x="90" y="63" width="40" height="3" rx="1.5" style="${G}"/><rect x="90" y="70" width="32" height="3" rx="1.5" style="${G};opacity:.6"/>`);
  }
  if (k === 'ledger') {
    let b = `<rect x="14" y="16" width="132" height="92" rx="6" style="${F}"/>`;
    for (let i = 0; i < 4; i++) b += `<rect x="24" y="${28 + i * 17}" width="${44 + (i * 17) % 30}" height="3" rx="1.5" style="${G}"/><rect x="118" y="${28 + i * 17}" width="18" height="3" rx="1.5" style="${G};opacity:.6"/>`;
    return sv(b + `<path d="M24 94h112" style="${L}"/><rect x="104" y="98" width="32" height="4" rx="2" style="${A}"/>`);
  }
  if (k === 'site') {
    let b = `<rect x="14" y="16" width="132" height="92" rx="6" style="${F}"/><path d="M14 30h132" style="${L}"/><circle cx="23" cy="23" r="2" style="${G}"/><circle cx="30" cy="23" r="2" style="${G}"/><rect x="26" y="42" width="60" height="6" rx="3" style="${G}"/><rect x="26" y="54" width="44" height="4" rx="2" style="${G};opacity:.6"/><rect x="26" y="64" width="22" height="8" rx="4" style="${A}"/>`;
    for (let i = 0; i < 3; i++) b += `<rect x="${26 + i * 38}" y="82" width="30" height="18" rx="4" style="${G};opacity:.45"/>`;
    return sv(b);
  }
  if (k === 'email') {
    let b = `<rect x="22" y="22" width="116" height="80" rx="6" style="${F}"/><path d="M22 30l58 40 58-40" style="${L}"/><rect x="36" y="76" width="44" height="3" rx="1.5" style="${G}"/><rect x="36" y="84" width="30" height="3" rx="1.5" style="${G};opacity:.6"/>`;
    return sv(b + `<rect x="96" y="78" width="30" height="10" rx="5" style="${A}"/>`);
  }
  if (k === 'form') {
    let b = `<rect x="36" y="14" width="88" height="96" rx="6" style="${F}"/><rect x="46" y="24" width="40" height="5" rx="2.5" style="${G}"/>`;
    for (let i = 0; i < 3; i++) b += `<rect x="46" y="${38 + i * 18}" width="68" height="11" rx="3.5" style="${L}"/>`;
    return sv(b + `<rect x="46" y="94" width="26" height="9" rx="4.5" style="${A}"/>`);
  }
  let b = ''; [26, 40, 52, 44, 66, 58, 74].forEach((h, i) => { b += `<rect x="${20 + i * 18}" y="${100 - h}" width="11" height="${h}" rx="2.5" style="${i === 6 ? A : G}"/>`; });
  return sv(b);
};
