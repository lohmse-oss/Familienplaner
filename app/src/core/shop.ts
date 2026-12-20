import type { Item, ShopCat } from './types';

/**
 * Einkaufsliste: Mengen aus der Eingabe lösen („2 Milch“, „Milch x2“, „500 g Mehl“) und Artikel
 * den Gängen im Laden zuordnen (Obst & Gemüse zuerst … Drogerie/Haushalt zuletzt).
 */

const UNITS: Record<string, string> = {
  g: 'g', gr: 'g', gramm: 'g', kg: 'kg', kilo: 'kg', ml: 'ml', l: 'l', liter: 'l',
  x: '×', '×': '×', stk: '×', 'stk.': '×', st: '×', 'st.': '×', stück: '×',
  pck: 'Pck.', 'pck.': 'Pck.', pkg: 'Pck.', 'pkg.': 'Pck.', packung: 'Pck.', packungen: 'Pck.', pack: 'Pck.',
  dose: 'Dose', dosen: 'Dose', fl: 'Fl.', 'fl.': 'Fl.', flasche: 'Fl.', flaschen: 'Fl.', becher: 'Becher', bund: 'Bund', netz: 'Netz', glas: 'Glas', gläser: 'Glas', tüte: 'Tüte', tüten: 'Tüte', kiste: 'Kiste', kisten: 'Kiste',
};
const UNIT_RE = Object.keys(UNITS).sort((a, b) => b.length - a.length).map((u) => u.replace('.', '\\.')).join('|');
const NUM = '(\\d+(?:[.,]\\d+)?|½|¼)';
const LEAD = new RegExp(`^${NUM}\\s*(${UNIT_RE})?\\s+(.+)$`, 'i'); // „2 Milch“, „2x Milch“, „500 g Mehl“
const LEAD_X = new RegExp(`^${NUM}(x|×)(.+)$`, 'i'); // „2xMilch“
const TRAIL = new RegExp(`^(.+?)\\s+(?:(x|×)\\s*${NUM}|${NUM}\\s*(${UNIT_RE}))$`, 'i'); // „Milch x2“, „Milch 2x“, „Mehl 500 g“

const PLURAL: Record<string, string> = { Dose: 'Dosen', Glas: 'Gläser', Tüte: 'Tüten', Kiste: 'Kisten', Netz: 'Netze' };
const fmtQty = (n: string, unit?: string) => {
  const u = unit ? UNITS[unit.toLowerCase()] ?? unit : '×';
  if (u === '×') return `${n}×`;
  return `${n} ${n !== '1' && PLURAL[u] ? PLURAL[u] : u}`;
};

/** „2 Milch“ → { title: 'Milch', qty: '2×' } · „Milch“ → { title: 'Milch' } */
export function parseShop(text: string): { title: string; qty?: string } {
  const t = text.trim().replace(/\s+/g, ' ');
  let m = t.match(LEAD);
  if (m) return { title: m[3].trim(), qty: fmtQty(m[1], m[2]) };
  m = t.match(LEAD_X);
  if (m) return { title: m[3].trim(), qty: fmtQty(m[1]) };
  m = t.match(TRAIL);
  if (m) return m[3] ? { title: m[1].trim(), qty: fmtQty(m[3]) } : { title: m[1].trim(), qty: fmtQty(m[4], m[5]) };
  return { title: t };
}

/** Anzeige: „2× Milch“ */
export const shopText = (i: Pick<Item, 'title' | 'qty'>) => (i.qty ? `${i.qty} ${i.title ?? ''}` : i.title ?? '');

export const SHOP_CATS: { cat: ShopCat; label: string }[] = [
  { cat: 'obst', label: 'Obst & Gemüse' },
  { cat: 'brot', label: 'Brot & Backwaren' },
  { cat: 'kuehl', label: 'Kühlregal' },
  { cat: 'fleisch', label: 'Fleisch & Fisch' },
  { cat: 'tk', label: 'Tiefkühl' },
  { cat: 'vorrat', label: 'Vorrat & Konserven' },
  { cat: 'suess', label: 'Süßes & Snacks' },
  { cat: 'getraenke', label: 'Getränke' },
  { cat: 'kind', label: 'Baby & Kind' },
  { cat: 'drogerie', label: 'Drogerie' },
  { cat: 'haushalt', label: 'Haushalt' },
  { cat: 'sonst', label: 'Sonstiges' },
];
export const SHOP_CAT_LABEL = Object.fromEntries(SHOP_CATS.map((c) => [c.cat, c.label])) as Record<ShopCat, string>;

/**
 * Stichwörter je Gang. Bewertet wird je Wort: ganzes Wort > Wortende (deutsche Komposita: „Orangensaft“ → Saft,
 * „Vollmilch“ → Milch) > Wortanfang. „=“ = nur als ganzes Wort (sonst träfe „eis“ auch „Reis“).
 */
const KEYWORDS: [ShopCat, string[]][] = [
  ['tk', ['=eis', '=tk', 'tiefkühl', 'eiscreme', 'fischstäbchen', 'pommes', 'pizza', 'spinat tk', 'kroketten']],
  ['kind', ['windel', 'feuchttücher', 'babybrei', 'gläschen', 'milchpulver', 'quetschie', 'schnuller', 'feuchttuch']],
  ['drogerie', ['shampoo', 'duschgel', 'zahnpasta', 'zahnbürste', 'zahnseide', 'deo', 'seife', 'creme', 'rasierer', 'rasierklinge', 'tampon', 'binde', 'wattepad', 'wattestäbchen', 'pflaster', 'taschentücher', 'klopapier', 'toilettenpapier', 'haargummi', 'spülung', 'kontaktlinse', 'vitamin', 'tablette', 'lippenpflege', 'bodylotion']],
  ['haushalt', ['spülmittel', 'spültabs', 'tabs', 'waschmittel', 'weichspüler', 'müllbeutel', 'müllsack', 'küchenrolle', 'alufolie', 'folie', 'backpapier', 'schwamm', 'putzmittel', 'reiniger', 'glühbirne', 'batterie', 'kerze', 'gefrierbeutel', 'serviette', 'entkalker', 'spülmaschinensalz']],
  ['getraenke', ['wasser', 'sprudel', 'saft', 'schorle', 'cola', 'limo', 'limonade', 'bier', 'wein', 'sekt', 'kaffee', 'tee', 'kakao', 'smoothie', 'mate', 'apfelschorle']],
  ['kuehl', ['milch', 'joghurt', 'jogurt', 'quark', 'käse', 'butter', 'sahne', 'schmand', 'frischkäse', 'mozzarella', 'feta', 'eier', '=ei', 'pudding', 'margarine', 'skyr', 'kefir', 'tofu', 'aufstrich', 'hefe', 'blätterteig', 'pizzateig', 'gnocchi', 'maultaschen', 'tortellini', 'parmesan', 'gouda', 'creme fraiche', 'crème fraîche']],
  ['fleisch', ['fleisch', 'hack', 'hackfleisch', 'wurst', 'würstchen', 'schinken', 'salami', 'hähnchen', 'huhn', 'pute', 'rind', 'schwein', 'steak', 'schnitzel', 'speck', 'lachs', 'fisch', 'thunfisch', 'garnele', 'aufschnitt', 'wiener', 'filet']],
  ['obst', ['apfel', 'äpfel', 'banane', 'birne', 'orange', 'mandarine', 'clementine', 'zitrone', 'limette', 'traube', 'erdbeere', 'himbeere', 'heidelbeere', 'blaubeere', 'kiwi', 'mango', 'melone', 'wassermelone', 'ananas', 'pfirsich', 'nektarine', 'pflaume', 'kirsche', 'avocado', 'tomate', 'gurke', 'paprika', 'salat', 'karotte', 'möhre', 'zwiebel', 'knoblauch', 'kartoffel', 'zucchini', 'aubergine', 'brokkoli', 'blumenkohl', 'spinat', 'lauch', 'porree', 'pilz', 'champignon', 'kohl', 'radieschen', 'sellerie', 'ingwer', 'kräuter', 'petersilie', 'schnittlauch', 'basilikum', 'rucola', 'mais', 'süßkartoffel', 'kürbis', 'obst', 'gemüse', 'beere', 'fenchel', 'rote bete', 'spargel', 'frühlingszwiebel']],
  ['brot', ['brot', 'brötchen', 'semmel', 'toast', 'baguette', 'croissant', 'brezel', 'kuchen', 'zwieback', 'knäckebrot', 'wrap', 'tortilla', 'laugenstange']],
  ['suess', ['schokolade', 'schoki', 'gummibärchen', 'chips', 'keks', 'kekse', 'bonbon', 'süßigkeiten', 'nutella', 'riegel', 'popcorn', 'salzstangen', 'nüsse', 'erdnüsse', 'cracker', 'waffel', 'lakritz', 'marshmallow']],
  ['vorrat', ['nudel', 'nudeln', 'spaghetti', 'penne', 'reis', 'mehl', 'zucker', 'salz', 'pfeffer', 'gewürz', 'öl', 'essig', 'ketchup', 'senf', 'mayo', 'brühe', 'müsli', 'haferflocken', 'cornflakes', 'marmelade', 'honig', 'konserve', 'bohne', 'linse', 'kichererbse', 'passierte tomaten', 'tomatenmark', 'soße', 'sauce', 'pesto', 'couscous', 'bulgur', 'backpulver', 'vanillezucker', 'puderzucker', 'grieß', 'kokosmilch', 'olive']],
];

/** Gang aus dem Namen raten (beste Wortübereinstimmung, siehe KEYWORDS). */
export function guessShopCat(title: string): ShopCat {
  const lower = title.toLowerCase();
  const words = lower.split(/[^a-zäöüßéèâ]+/).filter(Boolean);
  let best: ShopCat = 'sonst';
  let bestScore = 0;
  for (const [cat, kws] of KEYWORDS)
    for (const raw of kws) {
      const exact = raw.startsWith('=');
      const k = exact ? raw.slice(1) : raw;
      let sc = 0;
      if (k.includes(' ')) {
        if (lower.includes(k)) sc = k.length + 70;
      } else {
        const forms = [k, `${k}n`, `${k}en`, `${k}s`, `${k}e`, `${k}er`];
        for (const w of words) {
          if (forms.includes(w)) sc = Math.max(sc, k.length + 60);
          else if (exact) continue;
          else if (k.length >= 3 && forms.some((f) => w.endsWith(f))) sc = Math.max(sc, k.length + 50);
          else if (k.length >= 4 && w.startsWith(k)) sc = Math.max(sc, k.length);
        }
      }
      if (sc > bestScore) {
        bestScore = sc;
        best = cat;
      }
    }
  return best;
}

export const shopCatOf = (i: Pick<Item, 'title' | 'shopCat'>): ShopCat => i.shopCat ?? guessShopCat(i.title ?? '');

/** Zuletzt gemerkter Gang für einen Artikelnamen (falls ihn jemand von Hand umsortiert hat). */
export const learnedShopCat = (items: Item[], title: string): ShopCat | undefined => {
  const k = title.toLowerCase();
  let best: Item | undefined;
  for (const i of items) if (i.kind === 'shop' && i.shopCat && i.title?.toLowerCase() === k && (!best || i.updated > best.updated)) best = i;
  return best?.shopCat;
};

/** Offene Artikel nach Gängen gruppiert (Ladenreihenfolge), innerhalb eines Gangs neueste zuerst. */
export function groupShop(list: Item[]): { cat: ShopCat; label: string; items: Item[] }[] {
  return SHOP_CATS.map(({ cat, label }) => ({ cat, label, items: list.filter((i) => shopCatOf(i) === cat).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)) })).filter((g) => g.items.length);
}
