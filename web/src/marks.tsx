// The small tile in front of a name. Known brands get their letters in their own colour, everything else the
// icon and hue of its category. Drawn here: fetching logos would tell someone else where the user shops.
import type { CSSProperties } from 'react';
import type { Account } from '../../shared/api.ts';
import type { NodeKind } from '../../shared/api.ts';

const PATHS = {
  basket: 'M4 9h16l-1.6 10.2a1 1 0 0 1-1 .8H6.600a1 1 0 0 1-1-.8zM8.500 9l3-5M15.500 9l-3-5M10 13v3.500M14 13v3.500',
  cup: 'M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10.500h1.500a2.500 2.500 0 0 1 0 5H16M8 3v2.500M12 3v2.500',
  car: 'M4 16v-3.500l2-5.200A2 2 0 0 1 7.900 6h8.200A2 2 0 0 1 18 7.300l2 5.200V16zM4 12.500h16M6 16v2.500M18 16v2.500M7.500 14.300h.01M16.500 14.300h.01',
  bag: 'M5 8h14l1 12H4zM8.500 10.500V7a3.500 3.500 0 0 1 7 0v3.500',
  home: 'M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z',
  bolt: 'M13 3L5.500 13.500H12L11 21l7.500-10.500H12z',
  wifi: 'M4 10a12 12 0 0 1 16 0M7 13.500a7.500 7.500 0 0 1 10 0M10 17a3 3 0 0 1 4 0M12 19.500h.01',
  heart: 'M12 20S4 15 4 9.500A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 20 9.500C20 15 12 20 12 20z',
  drop: 'M12 3.500s6 6.300 6 10.500a6 6 0 0 1-12 0c0-4.200 6-10.500 6-10.500zM9.500 14.500a2.500 2.500 0 0 0 2.500 2.500',
  cap: 'M2.500 9.500L12 5l9.500 4.500L12 14zM6.500 11.500V16c3 2.300 8 2.300 11 0v-4.500M21.500 9.500V15',
  ticket: 'M3.500 7h17v3.500a1.700 1.700 0 0 0 0 3V17h-17v-3.500a1.700 1.700 0 0 0 0-3zM14 7v2M14 11v2M14 15v2',
  play: 'M4 5.500h16v13H4zM10 9l5 3-5 3z',
  plane: 'M10.500 13.500L3 11l1.500-1.500 7 .5L16 5.500c1-1 2.500-1.500 3-1s0 2-1 3L13.500 12l.5 7-1.500 1.500-2.500-7.500zM7 15.500L5 19',
  people: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.300a3.500 3.500 0 0 1 0 6.400M18 14.500a6.500 6.500 0 0 1 3.500 5.500',
  shield: 'M12 3l7.500 3v5.500c0 4.500-3.200 7.800-7.500 9.500-4.300-1.700-7.500-5-7.500-9.500V6zM9 12l2.200 2.200L15.200 10',
  bank: 'M3.500 9.500L12 4l8.500 5.500zM6 9.500V17M10 9.500V17M14 9.500V17M18 9.500V17M3.500 20h17M4.500 17h15',
  notes: 'M3 7h18v10H3zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM6 10h.01M18 14h.01',
  dots: 'M6.500 12h.01M12 12h.01M17.500 12h.01',
  loan: 'M4 6l6 6 3.500-3.500L20 15M20 10v5h-5M4 20h16',
  sprout: 'M12 20v-8M12 12c0-4-2.500-6-7.500-6 0 4.500 2.500 6 7.500 6zM12 14.500c0-3.500 2.500-5.500 7.500-5.500 0 4-2.500 5.500-7.500 5.500z',
  percent: 'M18 6L6 18M8 9.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16 18.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  in: 'M12 4v11M7 10.500l5 5 5-5M5 20h14',
  swap: 'M4 8.500h14l-3.500-3.500M20 15.500H6l3.500 3.500',
  ask: 'M9 9.300a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.300M12 17.500h.01',
  card: 'M3 6h18v12H3zM3 10h18M6.500 14.500h4',
  wallet: 'M4 7.500V18a1.500 1.500 0 0 0 1.500 1.500H20v-11H5A1.500 1.500 0 0 1 5 5h12.500v3.500M16 14h.01',
  pig: 'M4.500 12.500A5.500 5.500 0 0 1 10 7h4.500L18 5v3.500l1.500 2.500H21v4h-2.500L17 17v2.500h-3V18h-3.500v1.500h-3V17a5.500 5.500 0 0 1-3-4.500zM15 11h.01',
  split: 'M4 12h6l5-6h5M10 12l5 6h5M17 3l3 3-3 3M17 15l3 3-3 3',
} as const;
type Path = keyof typeof PATHS;

/** Hue in degrees, or null for grey, and the icon. */
const LOOKS: Record<string, [number | null, Path]> = {
  salary: [165, 'in'], other_income: [165, 'in'], interest: [165, 'percent'],
  groceries: [142, 'basket'], food: [48, 'cup'], transport: [250, 'car'], shopping: [350, 'bag'], housing: [292, 'home'], utilities: [85, 'bolt'], phone: [210, 'wifi'],
  health: [20, 'heart'], care: [330, 'drop'], education: [268, 'cap'], entertainment: [312, 'ticket'], subscriptions: [30, 'play'], travel: [190, 'plane'],
  family: [5, 'people'], insurance: [230, 'shield'], taxes: [70, 'bank'], cash: [118, 'notes'], other: [null, 'dots'],
  loan: [25, 'loan'], investing: [150, 'sprout'], bank_fees: [340, 'percent'], card_interest: [15, 'percent'],
};
const color = (hue: number | null) => (hue === null ? 'var(--c-grey)' : `oklch(var(--hue-l) var(--hue-c) ${hue})`);
/** An own category keeps one hue for good, because its id never changes. */
const ownHue = (id: string) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
const look = (id: string | null | undefined): [number | null, Path] => (!id || id === 'none' || id === 'todo' ? [null, 'ask'] : LOOKS[id] ?? [ownHue(id), 'dots']);
/** The colour of a category, the same in lists, bars and the flow diagram. */
export const hueOf = (category: string | null | undefined) => color(look(category)[0]);

/** Letters, tile and ink. Only names the rules in server/logic/merchants.ts write. */
const BRANDS: Record<string, [string, string, string?]> = {
  Netflix: ['N', '#141414', '#ff3b46'], Spotify: ['S', '#1db954', '#08240f'], YouTube: ['Y', '#e60023'], 'Disney+ Hotstar': ['D+', '#0d1f6b'], Vidio: ['V', '#e4002b'], 'HBO Max': ['H', '#3b1a86'], 'Prime Video': ['P', '#0b6fb8'],
  'Apple services': ['A', '#1d1d1f'], iCloud: ['iC', '#2a71cc'], OpenAI: ['O', '#111414'], Anthropic: ['A', '#b4552f'], GitHub: ['GH', '#1f2328'], Microsoft: ['M', '#0a67b8'], Adobe: ['Ad', '#d9001b'], Canva: ['C', '#6b2fe0'],
  Notion: ['N', '#1c1c1c'], Figma: ['F', '#6c2bd9'], 'Google services': ['G', '#1a66d6'], Google: ['G', '#1a66d6'], LinkedIn: ['in', '#0a66c2'], Duolingo: ['D', '#4aa802', '#0f2600'],
  Indomaret: ['I', '#0f58a8', '#ffd21f'], Alfamart: ['A', '#d9141e', '#fff'], Alfamidi: ['Am', '#c8102e'], Lawson: ['L', '#0a6cbf'], FamilyMart: ['F', '#008540'], 'Circle K': ['K', '#d9261c'], Superindo: ['S', '#c4141b', '#ffe04a'], Hypermart: ['H', '#d81f2a'], Transmart: ['T', '#c8102e'],
  GoFood: ['Go', '#d6212b'], GrabFood: ['Gr', '#00843d'], ShopeeFood: ['S', '#d23c1b'], Grab: ['Gr', '#00843d'], Gojek: ['Go', '#007d10'], Maxim: ['M', '#f5d400', '#1d1d1b'], 'Blue Bird': ['BB', '#0a3c8c'],
  Pertamina: ['P', '#0b57a4'], Shell: ['S', '#f7c600', '#a80a16'], BP: ['bp', '#00753a', '#ffe600'], Transjakarta: ['TJ', '#123f8c'], 'MRT Jakarta': ['M', '#0a4ea2'], LRT: ['L', '#c8102e'],
  Traveloka: ['T', '#0a6fd6'], 'tiket.com': ['t', '#0b59c8', '#ffdb3a'], Agoda: ['a', '#4a4f57'], 'Booking.com': ['B.', '#0a3b8f'], Airbnb: ['A', '#d92b52'], KAI: ['K', '#23317e', '#ff8a3c'], 'Garuda Indonesia': ['G', '#0b5d7a'],
  'Kopi Kenangan': ['KK', '#9c1b20'], 'Janji Jiwa': ['JJ', '#2b2522', '#f0dcc0'], Starbucks: ['S', '#00643c'], 'Fore Coffee': ['f', '#12563b'], "McDonald's": ['M', '#c8102e', '#ffc72c'], KFC: ['K', '#c8102e'], 'Burger King': ['BK', '#b52a16', '#ffe2b8'], 'Pizza Hut': ['PH', '#c8102e'], "Domino's Pizza": ['D', '#0b5a93'], 'Mie Gacoan': ['G', '#c2185b'],
  Tokopedia: ['T', '#03871f'], Shopee: ['S', '#d23c1b'], Lazada: ['L', '#1a1a78', '#ff7ad1'], Blibli: ['b', '#0a74c9'], Zalora: ['Z', '#1a1a1a'], Uniqlo: ['U', '#d9000d'], 'H&M': ['HM', '#c40019'], Decathlon: ['D', '#3643ba'], Gramedia: ['G', '#0d4fa0'], IKEA: ['I', '#0b51a5', '#ffdb00'], AZKO: ['A', '#d6212b'],
  Telkomsel: ['T', '#d9141e'], IndiHome: ['iH', '#d6212b'], Indosat: ['IM', '#f5c400', '#8a0f1c'], PLN: ['PLN', '#08718f', '#fff04a'], BPJS: ['BP', '#0a7f45'], Halodoc: ['h', '#d61f55'], Cinema: ['XX', '#1c1c1c', '#e3c069'], Steam: ['St', '#1b2838', '#a9d3f5'],
  Bibit: ['b', '#00854a'], Ajaib: ['A', '#1a58d6'], Stockbit: ['S', '#0c834f'],
};

const Glyph = ({ path }: { path: Path }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[path]} /></svg>;
const Tile = ({ hue, path, small }: { hue: number | null; path: Path; small?: boolean }) => <span className={small ? 'mark small' : 'mark'} style={{ '--c': color(hue) } as CSSProperties} aria-hidden="true"><Glyph path={path} /></span>;

/** In front of a merchant. `moved`: money between own accounts. `split`: spread over several categories. */
export function Mark({ name, category, moved, split, small }: { name: string; category?: string | null; moved?: boolean; split?: boolean; small?: boolean }) {
  const brand = Object.hasOwn(BRANDS, name) ? BRANDS[name]! : null;
  if (brand) return <span className={small ? 'mark brand small' : 'mark brand'} style={{ background: brand[1], color: brand[2] ?? '#fff', '--n': brand[0].length } as CSSProperties} aria-hidden="true">{brand[0]}</span>;
  if (moved) return <Tile hue={null} path="swap" small={small} />;
  if (split) return <Tile hue={null} path="split" small={small} />;
  return <CategoryMark id={category} small={small} />;
}
export function CategoryMark({ id, small }: { id: string | null | undefined; small?: boolean }) {
  const [hue, path] = look(id);
  return <Tile hue={hue} path={path} small={small} />;
}
const ACCOUNTS: Record<string, [number | null, Path]> = { bank: [250, 'bank'], savings: [150, 'pig'], ewallet: [210, 'wallet'], cash: [118, 'notes'], credit: [292, 'card'], loan: [25, 'loan'], investment: [165, 'sprout'], asset: [70, 'home'] };
export function AccountMark({ type, small }: { type: Account['type']; small?: boolean }) {
  const [hue, path] = ACCOUNTS[type] ?? [null, 'bank'];
  return <Tile hue={hue} path={path} small={small} />;
}
/** A coloured dot with the name of a category. */
export const CategoryName = ({ id, name }: { id: string | null; name: string }) => <span className="cat-name-dot"><i style={{ background: hueOf(id) }} />{name}</span>;

/** Colours of the flow diagram. A category has its own hue, everything else the colour of what it is. */
export const flowColor = (id: string, kind: NodeKind): string => {
  const category = /^[cs]:(\w+)/.exec(id)?.[1];
  if (kind === 'income' || kind === 'refund') return 'var(--in)';
  if (kind === 'saved' || kind === 'savings') return 'var(--c-green)';
  if (kind === 'account') return 'var(--node)';
  if (kind === 'drawn') return 'var(--c-yellow)';
  if (kind === 'own' || kind === 'other' || kind === 'todo') return 'var(--c-grey)';
  if (kind === 'debt') return 'var(--c-red)';
  return hueOf(category ?? 'other');
};
