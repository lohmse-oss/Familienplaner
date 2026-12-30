// Erzeugt Android-Vektorgrafiken (res/drawable/ic_w_*.xml) aus den Lucide-Symbolen, die auch die App nutzt.
// Aufruf (im Ordner app/): node ../scripts/gen-widget-icons.mjs node_modules/lucide-preact/dist/esm/icons android/app/src/main/res/drawable
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const [, , libDir, outDir] = process.argv;
const ICONS = {
  meal: 'utensils-crossed', flag: 'flag', school: 'school', palm: 'tree-palm', plane: 'plane', home: 'house', office: 'building',
  baby: 'baby', hand: 'handshake', event: 'calendar-days', ticket: 'ticket', task: 'list-checks', cake: 'cake', warn: 'triangle-exclamation-point',
  cart: 'shopping-cart', note: 'sticky-note', plus: 'plus', check: 'check',
};
const n = (v) => Number(v);
function toPath(tag, a) {
  if (tag === 'path') return a.d;
  if (tag === 'circle') { const cx = n(a.cx), cy = n(a.cy), r = n(a.r); return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`; }
  if (tag === 'ellipse') { const cx = n(a.cx), cy = n(a.cy), rx = n(a.rx), ry = n(a.ry); return `M${cx - rx},${cy}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0`; }
  if (tag === 'line') return `M${a.x1},${a.y1}L${a.x2},${a.y2}`;
  if (tag === 'polyline' || tag === 'polygon') { const p = String(a.points).trim().split(/[\s,]+/); let d = `M${p[0]},${p[1]}`; for (let i = 2; i < p.length; i += 2) d += `L${p[i]},${p[i + 1]}`; return tag === 'polygon' ? d + 'Z' : d; }
  if (tag === 'rect') {
    const x = n(a.x ?? 0), y = n(a.y ?? 0), w = n(a.width), h = n(a.height); const rx = Math.min(n(a.rx ?? a.ry ?? 0), w / 2), ry = Math.min(n(a.ry ?? a.rx ?? 0), h / 2);
    if (!rx && !ry) return `M${x},${y}h${w}v${h}h${-w}Z`;
    return `M${x + rx},${y}h${w - 2 * rx}a${rx},${ry} 0 0,1 ${rx},${ry}v${h - 2 * ry}a${rx},${ry} 0 0,1 ${-rx},${ry}h${-(w - 2 * rx)}a${rx},${ry} 0 0,1 ${-rx},${-ry}v${-(h - 2 * ry)}a${rx},${ry} 0 0,1 ${rx},${-ry}Z`;
  }
  throw new Error('unbekanntes Element ' + tag);
}
for (const [name, file] of Object.entries(ICONS)) {
  const nodes = (await import(resolve(libDir, `${file}.mjs`))).__iconData.node;
  const paths = nodes.map(([tag, attrs]) => `    <path\n        android:pathData="${toPath(tag, attrs)}"\n        android:strokeColor="#FFFFFF"\n        android:strokeWidth="2"\n        android:strokeLineCap="round"\n        android:strokeLineJoin="round" />`).join('\n');
  writeFileSync(`${outDir}/ic_w_${name}.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<!-- Lucide „${file}“ (ISC-Lizenz) – dasselbe Symbol wie in der App; Farbe setzt das Widget per Farbfilter. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="24dp"\n    android:height="24dp"\n    android:viewportWidth="24"\n    android:viewportHeight="24">\n${paths}\n</vector>\n`);
  console.log(name, nodes.length);
}
