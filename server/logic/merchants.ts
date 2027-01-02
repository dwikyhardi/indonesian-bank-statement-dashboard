// Rules come from general knowledge of Indonesian merchants and bank wording, not from anyone's
// statements. A remembered correction always wins over a rule.
import type { ISODate } from '../../shared/dates.ts';

/** Bump when the rules change: stored transactions are then re-read once at start-up. */
export const RULES_VERSION = 5;

export type Hint = 'transfer' | 'wallet' | 'card-payment' | 'cash' | 'pocket' | 'purchase' | 'fee' | 'interest' | 'refund' | null;

export interface Identity {
  /** Stable key that all visits to the same merchant share. */
  key: string;
  name: string;
  category: string | null;
  hint: Hint;
  instalment: { no: number; of: number } | null;
}

const WALLET = /\b(GOPAY|GO-PAY|OVO|SHOPEEPAY|SHOPEE PAY|LINKAJA|DOKU|ISAKU|ASTRAPAY|FLAZZ|E-?MONEY|TAPCASH|BRIZZI)\b/i;
/** "Dana" is also the ordinary word for money, so the wallet needs top-up wording, a company code or a phone number. */
const WALLET_DANA = /(TOP ?-?UP|ISI ULANG|ISI SALDO)(\W*E-?WALLET)?\W*(KE |AKUN )?DANA\b|\bDANA\W*(TOP ?-?UP|E-?WALLET|INDONESIA)\b|\d{3,6}\/(ESPAY )?DANA\b|\bDANA\W+(0|62)8\d{7}/i;

// [pattern, name, category]. First match wins, so specific names come first.
const BRANDS: [RegExp, string, string | null][] = [
  // digital subscriptions
  [/NETFLIX/i, 'Netflix', 'subscriptions'], [/SPOTIFY/i, 'Spotify', 'subscriptions'],
  [/YOUTUBE|GOOGLE ?\*? ?YOU/i, 'YouTube', 'subscriptions'], [/DISNEY|HOTSTAR/i, 'Disney+ Hotstar', 'subscriptions'],
  [/\bVIDIO\b/i, 'Vidio', 'subscriptions'], [/\bWETV\b/i, 'WeTV', 'subscriptions'], [/\bVIU\b/i, 'Viu', 'subscriptions'],
  [/\bHBO|MAX\.COM/i, 'HBO Max', 'subscriptions'], [/PRIME ?VIDEO|AMAZON PRIME/i, 'Prime Video', 'subscriptions'],
  [/APPLE\.COM|APPLE ?SERVICES|ITUNES/i, 'Apple services', 'subscriptions'], [/ICLOUD/i, 'iCloud', 'subscriptions'],
  [/OPENAI|CHATGPT/i, 'OpenAI', 'subscriptions'], [/ANTHROPIC|CLAUDE\.AI/i, 'Anthropic', 'subscriptions'],
  [/GITHUB/i, 'GitHub', 'subscriptions'], [/CURSOR(,| |\.|$)/i, 'Cursor', 'subscriptions'], [/JETBRAINS/i, 'JetBrains', 'subscriptions'],
  [/MICROSOFT|MSFT/i, 'Microsoft', 'subscriptions'], [/ADOBE/i, 'Adobe', 'subscriptions'], [/CANVA/i, 'Canva', 'subscriptions'],
  [/NOTION/i, 'Notion', 'subscriptions'], [/FIGMA/i, 'Figma', 'subscriptions'], [/DROPBOX/i, 'Dropbox', 'subscriptions'],
  [/DIGITALOCEAN/i, 'DigitalOcean', 'subscriptions'], [/AMAZON WEB|\bAWS\b/i, 'Amazon Web Services', 'subscriptions'],
  [/NAMECHEAP/i, 'Namecheap', 'subscriptions'], [/NIAGAHOSTER|HOSTINGER/i, 'Hostinger', 'subscriptions'], [/CLOUDFLARE/i, 'Cloudflare', 'subscriptions'],
  [/GOOGLE ?\*? ?(ONE|STORAGE|CLOUD|WORKSPACE|GSUITE)/i, 'Google services', 'subscriptions'], [/GOOGLE/i, 'Google', 'subscriptions'],
  [/LINKEDIN/i, 'LinkedIn', 'subscriptions'], [/MEDIUM\.COM/i, 'Medium', 'subscriptions'], [/DUOLINGO/i, 'Duolingo', 'subscriptions'],
  // groceries
  [/INDOMARET|INDOMRT|\bIDM\b/i, 'Indomaret', 'groceries'], [/ALFAMIDI/i, 'Alfamidi', 'groceries'], [/ALFAMART|ALFA ?MART|\bSAT[ -]ALFA/i, 'Alfamart', 'groceries'],
  [/ALFAGIFT/i, 'Alfagift', 'groceries'], [/LAWSON/i, 'Lawson', 'food'], [/FAMILY ?MART/i, 'FamilyMart', 'food'], [/CIRCLE ?K\b/i, 'Circle K', 'groceries'],
  [/SUPER ?INDO/i, 'Superindo', 'groceries'], [/HYPERMART/i, 'Hypermart', 'groceries'], [/TRANS ?MART|CARREFOUR/i, 'Transmart', 'groceries'],
  [/LOTTE ?(MART|GROSIR)/i, 'Lotte Mart', 'groceries'], [/RANCH ?MARKET|FARMERS ?MARKET/i, 'Ranch Market', 'groceries'], [/FOOD ?HALL/i, 'The FoodHall', 'groceries'],
  [/\bYOGYA\b|GRIYA/i, 'Yogya', 'groceries'], [/SAYURBOX/i, 'Sayurbox', 'groceries'], [/SEGARI/i, 'Segari', 'groceries'], [/ASTRO(\b|NAUT)/i, 'Astro', 'groceries'],
  [/\bAEON\b/i, 'AEON', 'groceries'], [/TIP ?TOP/i, 'Tip Top', 'groceries'], [/HERO ?SUPER/i, 'Hero', 'groceries'], [/MINIMARKET|SUPERMARKET|SWALAYAN|GROSIR|\bTOKO BUAH\b|FRESH MARKET/i, '', 'groceries'],
  // rides, fuel, transport
  [/GO-?FOOD/i, 'GoFood', 'food'], [/GRAB ?\*? ?FOOD/i, 'GrabFood', 'food'], [/SHOPEE ?FOOD/i, 'ShopeeFood', 'food'],
  [/\bGRAB\b/i, 'Grab', 'transport'], [/GO-?JEK|GO-?RIDE|GO-?CAR/i, 'Gojek', 'transport'], [/\bMAXIM\b/i, 'Maxim', 'transport'], [/BLUE ?BIRD/i, 'Blue Bird', 'transport'],
  [/PERTAMINA|\bSPBU\b|MYPERTAMINA/i, 'Pertamina', 'transport'], [/\bSHELL\b/i, 'Shell', 'transport'], [/\bBP ?AKR\b/i, 'BP', 'transport'], [/\bVIVO ENERGY/i, 'Vivo', 'transport'],
  [/TRANSJAKARTA|\bTIJE\b|\bJAKLINGKO/i, 'Transjakarta', 'transport'], [/\bMRT\b/i, 'MRT Jakarta', 'transport'], [/\bLRT\b/i, 'LRT', 'transport'], [/\bKRL\b|COMMUTER|\bKCI\b/i, 'KRL Commuter Line', 'transport'],
  [/PARKIR|PARKING|SECURE ?PARK|\bCENTREPARK|SKY ?PARKING/i, 'Parking', 'transport'], [/JASA ?MARGA|\bTOL\b|JALAN TOL/i, 'Toll road', 'transport'],
  [/BENGKEL|AUTO ?2000|SHOP ?& ?DRIVE|PLANET BAN|\bAHASS\b/i, '', 'transport'],
  // travel
  [/TRAVELOKA/i, 'Traveloka', 'travel'], [/TIKET\.?COM/i, 'tiket.com', 'travel'], [/AGODA/i, 'Agoda', 'travel'], [/BOOKING\.?COM/i, 'Booking.com', 'travel'], [/AIRBNB/i, 'Airbnb', 'travel'],
  [/KAI ACCESS|KERETA API|PT KAI|\bKAI\b/i, 'KAI', 'travel'], [/GARUDA INDO/i, 'Garuda Indonesia', 'travel'], [/CITILINK/i, 'Citilink', 'travel'], [/LION ?AIR|BATIK AIR/i, 'Lion Air', 'travel'], [/AIR ?ASIA/i, 'AirAsia', 'travel'],
  [/\bHOTEL\b|RESORT|HOMESTAY|REDDOORZ|\bOYO\b/i, '', 'travel'],
  // food and drink
  [/KOPI KENANGAN/i, 'Kopi Kenangan', 'food'], [/JANJI JIWA/i, 'Janji Jiwa', 'food'], [/STARBUCKS/i, 'Starbucks', 'food'], [/FORE COFFEE|\bFORE\b/i, 'Fore Coffee', 'food'], [/TOMORO/i, 'Tomoro Coffee', 'food'],
  [/POINT COFFEE/i, 'Point Coffee', 'food'], [/\bTUKU\b/i, 'Tuku', 'food'], [/MC ?DONALD|\bMCD\b/i, "McDonald's", 'food'], [/\bKFC\b/i, 'KFC', 'food'], [/BURGER ?KING/i, 'Burger King', 'food'], [/HOKBEN|HOKA HOKA/i, 'HokBen', 'food'],
  [/PIZZA ?HUT|\bPHD\b/i, 'Pizza Hut', 'food'], [/DOMINO/i, "Domino's Pizza", 'food'], [/RICHEESE/i, 'Richeese Factory', 'food'], [/SOLARIA/i, 'Solaria', 'food'], [/MIXUE/i, 'Mixue', 'food'], [/CHATIME/i, 'Chatime', 'food'],
  [/MIE GACOAN|GACOAN/i, 'Mie Gacoan', 'food'], [/YOSHINOYA/i, 'Yoshinoya', 'food'], [/SUSHI ?TEI/i, 'Sushi Tei', 'food'], [/SUSHI ?RO\b/i, 'Sushiro', 'food'], [/J\.?CO\b/i, 'J.CO', 'food'], [/DUNKIN/i, "Dunkin'", 'food'], [/ES ?TEH INDONESIA/i, 'Es Teh Indonesia', 'food'],
  [/\b(WARUNG|WARTEG|WARKOP|WR|RM|RUMAH MAKAN|KEDAI|KOPI|COFFEE|CAFE|KAFE|RESTO|RESTAURANT|RESTORAN|BAKSO|BAKMI|MIE|AYAM|BEBEK|SATE|SATAY|NASI|SOTO|SEAFOOD|MARTABAK|ROTI|BAKERY|PATISSERIE|PIZZA|BURGER|SUSHI|RAMEN|DIMSUM|GEPREK|PECEL|PADANG|KITCHEN|DAPUR|DESSERT|GELATO|JUICE|JUS|TEA|BOBA|CATERING|KANTIN|FOOD ?COURT|STEAK|GRILL|BBQ|SEBLAK|BUBUR|GORENGAN|ES KRIM|ICE CREAM|EATERY|BISTRO|CULINARY|KULINER|LALAPAN|PENYET|TAHU|TEMPE|BATAGOR|SIOMAY|PEMPEK|GUDEG|RAWON|SNACK|DONAT|DONUT|BASO|GADO|LELE|CIMOL|CILOK|NOODLE|RICE|CHICKEN|KEBAB|CAFFE|BAKERIES|FOOD|FOODS|MINUMAN|MAKANAN|ANGKRINGAN|LAPO|DEPOT|GEROBAK|TAKOYAKI|CROFFLE|CHURROS)\b/i, '', 'food'],
  // shopping
  [/TOKOPEDIA|\bTKPD\b/i, 'Tokopedia', 'shopping'], [/SHOPEE(?! ?PAY)/i, 'Shopee', 'shopping'], [/LAZADA/i, 'Lazada', 'shopping'], [/BLIBLI/i, 'Blibli', 'shopping'], [/BUKALAPAK/i, 'Bukalapak', 'shopping'], [/TIK ?TOK ?SHOP/i, 'TikTok Shop', 'shopping'],
  [/ZALORA/i, 'Zalora', 'shopping'], [/UNIQLO/i, 'Uniqlo', 'shopping'], [/\bH ?& ?M\b/i, 'H&M', 'shopping'], [/DECATHLON/i, 'Decathlon', 'shopping'], [/MINISO/i, 'Miniso', 'shopping'], [/\bMUJI\b/i, 'Muji', 'shopping'],
  [/\bVAPE|VAPOR|VAPING|\bIQOS\b|TOBACCO|\bROKOK\b|CIGAR/i, '', 'shopping'], [/\b(STORE|TOKO|BOUTIQUE|BUTIK|FASHION|DISTRO|FLORIST|STATIONERY|ELEKTRONIK|KOMPUTER|COMPUTER|GADGET)\b/i, '', 'shopping'],
  [/ERAFONE|IBOX|DIGIMAP/i, 'Erajaya', 'shopping'], [/ELECTRONIC CITY|\bHARTONO\b/i, '', 'shopping'], [/GRAMEDIA/i, 'Gramedia', 'shopping'], [/MATAHARI/i, 'Matahari', 'shopping'], [/MR\.? ?D\.?I\.?Y|\bMRDIY\b/i, 'MR.DIY', 'shopping'],
  [/\bACE ?HARDWARE|\bAZKO\b/i, 'AZKO', 'housing'], [/\bIKEA\b/i, 'IKEA', 'housing'], [/INFORMA\b/i, 'Informa', 'housing'], [/MITRA ?10|DEPO BANGUNAN/i, 'Building supplies', 'housing'],
  // phone, utilities, housing
  [/TELKOMSEL|\bTSEL\b|MYTSEL/i, 'Telkomsel', 'phone'], [/INDIHOME|\bTELKOM\b/i, 'IndiHome', 'phone'], [/INDOSAT|\bIM3\b/i, 'Indosat', 'phone'], [/\bXL\b|XL ?AXIATA/i, 'XL', 'phone'], [/SMARTFREN/i, 'Smartfren', 'phone'], [/\bBIZNET\b/i, 'Biznet', 'phone'], [/FIRST ?MEDIA/i, 'First Media', 'phone'], [/MY ?REPUBLIC/i, 'MyRepublic', 'phone'], [/BY\.?U\b/i, 'by.U', 'phone'], [/\bPULSA\b|PAKET DATA/i, 'Phone credit', 'phone'],
  [/\bPLN\b|TOKEN LISTRIK|PLNPREPAID|PLNPOST/i, 'PLN', 'utilities'], [/\bPDAM\b|\bPAM JAYA\b|AETRA|PALYJA/i, 'Water', 'utilities'], [/\bPGN\b|GAS NEGARA/i, 'PGN', 'utilities'],
  [/\bKOST?\b|KONTRAKAN|\bSEWA\b|\bIPL\b|APARTEMEN|APARTMENT|MAMIKOS/i, '', 'housing'],
  // health and care
  [/HALODOC/i, 'Halodoc', 'health'], [/APOTE?K|K-?24|KIMIA FARMA|GUARDIAN|CENTURY HEALTH|PHARMACY|WATSONS?/i, '', 'health'], [/RUMAH SAKIT|\bRS[IUA]?\b|HOSPITAL|KLINIK|CLINIC|\bDOKTER\b|DENTAL|LABORATORIUM|PRODIA|SILOAM|\bOPTIK\b/i, '', 'health'],
  [/BARBER|SALON|\bSPA\b|PANGKAS|LAUNDRY|SOCIOLLA|SKINCARE|\bGYM\b|FITNESS|CELEBRITY FIT/i, '', 'care'],
  // education, entertainment, family, insurance, taxes
  [/SEKOLAH|UNIVERSITAS|\bKURSUS\b|RUANGGURU|UDEMY|COURSERA|\bSPP\b|SCHOOL|DICODING/i, '', 'education'],
  [/CINEMA|\bXXI\b|CGV|CINEPOLIS/i, 'Cinema', 'entertainment'], [/STEAM ?(GAMES|PURCHASE|POWERED|WALLET)/i, 'Steam', 'entertainment'], [/MOBILE ?LEGENDS?|FREE ?FIRE|ROBLOX|VOUCHER GAME/i, 'Games', 'entertainment'], [/PLAYSTATION|NINTENDO|\bGARENA\b|CODASHOP|UNIPIN|MOONTON/i, '', 'entertainment'], [/TIMEZONE|KARAOKE|DUFAN|ANCOL|LOKET\.?COM/i, '', 'entertainment'],
  [/KITABISA|ZAKAT|BAZNAS|DOMPET DHUAFA|INFAQ?|SEDEKAH|SHADAQ|MASJID|MUSHOLL?A|YAYASAN|DONASI|RUMAH ZAKAT|QURBAN/i, '', 'family'],
  [/CREDIT ?(SHIELD|PROTECT|LIFE|GUARD)/i, 'Credit insurance', 'insurance'], [/BPJS/i, 'BPJS', 'insurance'], [/PRUDENTIAL|ALLIANZ|MANULIFE|\bAXA\b|\bAIA\b|ASURANSI|INSURANCE|SEQUIS|SINARMAS MSIG/i, '', 'insurance'],
  [/PAJAK|DJP|\bMPN\b|SAMSAT|\bPBB\b|IMIGRASI|\bPNBP\b/i, 'Taxes & government', 'taxes'],
  // investing and loans
  [/BIBIT/i, 'Bibit', 'investing'], [/BAREKSA/i, 'Bareksa', 'investing'], [/AJAIB/i, 'Ajaib', 'investing'], [/STOCKBIT/i, 'Stockbit', 'investing'], [/\bPLUANG\b/i, 'Pluang', 'investing'], [/INDODAX|TOKOCRYPTO|\bPINTU\b/i, '', 'investing'], [/REKSA ?DANA|SEKURITAS|\bRDN\b|DEPOSITO/i, '', 'investing'], [/PEGADAIAN/i, 'Pegadaian', 'investing'],
  [/PAYMENT TO FACILITY|LOAN REPAYMENT|ANGSURAN|\bKPR\b|\bKTA\b|\bKKB\b|PEMBIAYAAN|\bFIF(GROUP)?\b|ADIRA|\bBAF\b|KREDIVO|AKULAKU|INDODANA|SPAY ?LATER|SHOPEE PAYLATER|GOPAY ?LATER|PAY ?LATER|HOME ?CREDIT|MEGA FINANCE|OTO MULTIARTHA/i, '', 'loan'],
];

const FEES = /BIAYA (ADM|ADMIN|TXN|TRANSAKSI|TRANSFER|LAYANAN|KIRIM|TRX|SMS|KARTU|PROVISI)|\b(ADM|ADMIN|BANK|ATM|CARD|SERVICE|PROCESSING|TRANSACTION|CONVERSION|MONTHLY|MAINTENANCE|STATEMENT|CASH ADVANCE|OVER ?LIMIT|ANNUAL|ACCOUNT|MEMBERSHIP|TRANSFER) FEE\b|\bFEE (ADM|ADMIN|TRANSFER|TRF|BI-?FAST|TRANSAKSI|TRX|ATM|SMS|KARTU|BULANAN|[A-Z]{3}'\d{2,4})\b|^FEE$|ADMIN(ISTRASI)? (BULANAN|FEE)|IURAN TAHUNAN|BEA ?METERAI|MATERAI|METERAI|STAMP DUTY|KAFALAH|SERVICE CHARGE/i;
const CARD_INTEREST = /LATE (CHARGE|FEE)|DENDA|FINANCE CHARGE|TOTAL INTEREST|INTEREST CHARGE|RETAIL INTEREST|BUNGA (KARTU|TUNGGAKAN|PEMBELANJAAN)|TA'?WIDH/i;
const INTEREST_IN = /\bBUNGA\b|CREDIT INTEREST|\bINTEREST\b|BAGI HASIL|JASA GIRO|CASH ?BACK|REWARD/i;
const CARD_PAYMENT = /KARTU KREDIT\/PL|BILL ?PAYMENT TO CC(ARD)?|PEMBAYARAN (TAGIHAN )?(KARTU KREDIT|\bCC\b)|BAYAR (KARTU KREDIT|CC)|CREDIT CARD PAYMENT|CC PAYMENT|PAYMENT TO C(REDIT )?CARD|TAGIHAN KARTU KREDIT/i;
/** A "payment plan" turns a purchase into instalments: the purchase is undone, nobody paid. */
const CARD_CREDIT = /^(PAYMENT|PEMBAYARAN|THANK YOU)\b|PAYMENT[ _-](?!PLAN\b)|PEMBAYARAN (DITERIMA|-? ?TERIMA KASIH)/i;
const CASH_OUT = /TARIK(AN)? (ATM|TUNAI)|TARIKAN|CASH (WITHDRAWAL|ADVANCE)|ATM WITHDRAWAL|PENARIKAN TUNAI|PENGAMBILAN TUNAI/i;
const CASH_IN = /SETORAN|SETOR TUNAI|CASH DEPOSIT/i;
const PURCHASE = /\bQRIS\b|\bQRC?\b|TRANSAKSI DEBIT|KARTU DEBIT|DEBIT CARD|E-COMMERCE|BELI ONLINE|\bPOS\b|PURCHASE/i;
const TRANSFER = /\bTRSF\b|BI-?FAST|\bTRF\b|TRANSFER|REMITTANCE|DANA MASUK|DANA KELUAR|SWITCHING|PINDAH BUKU|OVERBOOK|\bKIRIM\b|\bRTGS\b|\bSKN\b|\bLLG\b|KR OTOMATIS/i;
/** BCA prints payments to a company's virtual account as "12345/COMPANY". */
const VIRTUAL_ACCOUNT = /\/WS\w+ \d{4,6}\/[A-Z]/i;
export const TOPUP = /TOP ?-?UP|ISI ULANG|\bISI SALDO\b/i;

/** blu keeps savings pockets inside the account. A note or a pocket's own name can say anything, so only the bank's opening words count. */
const POCKET = /^(DANA MASUK DARI|TRANSFER DANA KE) BLU ?SAVING\b/i;

const REFUND = /REFUND|REVERSAL|KOREKSI|PENGEMBALIAN/i;

// Bank wording around the part that names the other side. Refund wording goes first: money that
// comes back belongs to the merchant it was paid to.
const NOISE: RegExp[] = [
  /\b(REFUND|REVERSAL|KOREKSI|PENGEMBALIAN( DANA)?)\b/gi, /TRANSAKSI DEBIT DI\b/gi, /TRANSAKSI (DEBIT|KREDIT)/gi, /KARTU (DEBIT|KREDIT\/PL)/gi, /TRSF E-BANKING (DB|CR)/gi, /BI-?FAST (DB|CR)/gi, /SWITCHING (DB|CR)/gi,
  /\b(DB|KR) (INTERCHANGE|OTOMATIS)/gi, /TANGGAL ?:? ?\d\d\/\d\d/gi, /TGL ?:? ?\d\d\/\d\d/gi, /BIF TRANSFER (DR|KE|CR)/gi, /TRANSFER (DR|KE|DANA KE|DARI|DANA)\b/gi, /DANA MASUK DARI/gi, /DANA KELUAR( KE)?\b/gi, /PEMBAYARAN (QRIS|E-COMMERCE|TAGIHAN|VIRTUAL ACCOUNT|VA)/gi,
  /BELI ONLINE( DI)?/gi, /REMITTANCE (CR|DR) ?-? ?BIFAST/gi, /TOP ?-?UP( E-?WALLET)?/gi, /\bTARIK TUNAI\b/gi, /\bQR(IS|C)?\b ?\d{0,3}\b/gi, /\bID \d{5,6}$/gi,
];

function partyText(description: string): string {
  let t = ` ${description} `;
  for (const re of NOISE) t = t.replace(re, ' ');
  const parts = t.split('|').map((p) => p.trim());
  // "title | merchant | reference": take the first part that still has a word in it.
  t = parts.find((p) => /[A-Za-z]{3}/.test(p)) ?? parts.join(' ');
  return t
    .replace(/\b\d{4}\/[A-Z]{2,6}\/\w+/gi, ' ') // BCA e-banking reference
    .replace(/\b\d{3,6}\//g, ' ') // company code of a virtual account
    .replace(/ OM \S+ \S+ [A-Z]{2,3} \d{5,6} *$/, ' ') // CIMB Niaga card: channel, city and post code
    .replace(/\b\d+[.,]\d{2}(?=[A-Za-z])/g, ' ') // amount printed straight before the name
    .replace(/\b\d+([.,]\d+)*\b/g, ' ')
    .replace(/\b(?=\w*\d\w*\d)\w+\b/g, ' ') // terminal, store and reference codes
    .replace(/[_*#|:;"]+/g, ' ')
    .replace(/(^|\s)[-/.,&]+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CITY = /\b(JAKARTA|JAKSEL|JAKBAR|JAKTIM|JAKPUS|JAKUT|KOTA|KAB|KABUPATEN|TANGERANG|BEKASI|DEPOK|BOGOR|BANDUNG|SURABAYA|SEMARANG|YOGYAKARTA|MEDAN|MAKASSAR|DENPASAR|BALI|SELATAN|BARAT|TIMUR|PUSAT|UTARA|INDONESIA|IDN|ID|PT|CV|TBK)\b/gi;

const MONTH = /^(JAN(UARI|UARY)?|FEB(RUARI|RUARY)?|MAR(ET|CH)?|APR(IL)?|MEI|MAY|JUN[IE]?|JUL[IY]?|AGU(STUS)?|AUG(UST)?|SEPT?(EMBER)?|O[KC]T(OBER)?|NOV(EMBER)?|DE[SC](EMBER)?)$/i;

/** Names that are letters, not words. */
const LETTERS = /\b(Kfc|Spbu|Pln|Bca|Bri|Bni|Btn|Rs|Rsud|Rsia|Bpjs|Mrt|Krl|Lrt|Pdam|Ud|Cv|Pt|Atm|Bbq)\b/g;
const title = (s: string) => (s.replace(/^[\s\-/.,&]+|[\s\-/,&]+$/g, '') || s).toLowerCase().replace(/(^|[\s\-/(.])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(LETTERS, (w) => w.toUpperCase());

export function identify(description: string, amount: number, creditCard = false, date?: ISODate): Identity {
  // Some terminals print "IDM_K123_NAME": underscores separate words.
  const d = description.replace(/[_\s]+/g, ' ').trim();
  if (POCKET.test(d)) return { key: 'BLUSAVING', name: 'bluSaving', category: null, hint: 'pocket', instalment: null };
  const inst = /(?:^|\D)(\d{1,2}) ?(?:\/|OF|DARI|KE) ?(\d{1,2})(?!\d|\/)/i.exec(
    /CICILAN|INSTAL|ANGSURAN|CCL\b/i.test(d) || creditCard ? d.replace(/\d{1,2}\/\d{1,2}\/\d{2,4}|(TGL|TANGGAL) ?:? ?\d\d\/\d\d/gi, '') : '');
  const no = Number(inst?.[1]), of = Number(inst?.[2]);
  // "ANGSURAN KPR 05/26" names the month it is for, not payment 5 of 26.
  const month = !creditCard && !!date && !/CICILAN|INSTAL|\bKE\b/i.test(d) && Math.abs(Number(date.slice(2, 4)) * 12 + Number(date.slice(5, 7)) - of * 12 - no) <= 2;
  const instalment = inst && !month && no >= 1 && of >= 2 && of <= 60 && no <= of ? { no, of } : null;
  const done = (key: string, name: string, category: string | null, hint: Hint): Identity => ({ key: key.toUpperCase(), name, category, hint, instalment });

  const refund = REFUND.test(d);
  const back = amount > 0 && refund;
  if (creditCard && amount > 0 && CARD_CREDIT.test(d) && !refund) return done('CARD PAYMENT', 'Card payment', null, 'card-payment');
  if ((amount < 0 || (back && !creditCard)) && CARD_PAYMENT.test(d)) return done('CARD PAYMENT', 'Card payment', null, 'card-payment');
  if (CARD_INTEREST.test(d)) return done('CARD INTEREST', 'Interest & charges', 'card_interest', 'interest');
  if (/PAJAK (BUNGA|JASA GIRO)|INTEREST TAX|TAX ON INTEREST/i.test(d)) return done('INTEREST TAX', 'Tax on interest', 'bank_fees', 'fee');
  if (amount > 0 && INTEREST_IN.test(d) && !refund) return done(/CASH ?BACK|REWARD/i.test(d) ? 'CASHBACK' : 'INTEREST', /CASH ?BACK|REWARD/i.test(d) ? 'Cashback' : 'Bank interest', 'interest', 'interest');
  // Money that comes in with a word such as "fee" in a transfer note is somebody's payment.
  if (FEES.test(d) && (amount < 0 || !TRANSFER.test(d.replace(FEES, ' ')))) return done('BANK FEES', 'Bank fees', 'bank_fees', 'fee');
  if (CASH_OUT.test(d) && (amount < 0 || back)) return done('CASH WITHDRAWAL', 'Cash withdrawal', 'cash', 'cash');
  if (CASH_IN.test(d) && amount > 0) return done('CASH DEPOSIT', 'Cash deposit', 'other_income', 'cash');

  const purchase = PURCHASE.test(d) || VIRTUAL_ACCOUNT.test(d);
  const transfer = !purchase && TRANSFER.test(d);
  const wallet = WALLET.exec(d)?.[1] ?? (WALLET_DANA.test(d) ? 'DANA' : null);
  if (wallet && (amount < 0 || back) && (TOPUP.test(d) || transfer || VIRTUAL_ACCOUNT.test(d))) {
    const w = wallet.toUpperCase().replace(/GO-PAY/, 'GOPAY').replace('SHOPEE PAY', 'SHOPEEPAY');
    return done(`TOP-UP ${w}`, `${title(w)} top-up`, null, 'wallet');
  }
  // Phone credit, power tokens and game credit are topped up too, and that is spending.
  if (TOPUP.test(d) && (amount < 0 || back) && (/E-?WALLET/i.test(d) || (!transfer && !BRANDS.some(([re]) => re.test(d))))) return done('TOP-UP E-WALLET', 'E-wallet top-up', null, 'wallet');

  if (amount > 0 && /\b(GAJI|SALARY|PAYROLL|THR)\b/i.test(d)) return done('SALARY', 'Salary', 'salary', 'transfer');

  // On a card, money from a merchant is a purchase being undone, whatever the bank calls it.
  const kind: Hint = back || (creditCard && amount > 0) ? 'refund' : transfer ? 'transfer' : purchase || creditCard ? 'purchase' : null;
  const party = partyText(d);
  for (const [re, name, category] of BRANDS) {
    if (!re.test(d)) continue;
    // A word like KOPI in a person-to-person transfer note is not a merchant.
    if (!name && transfer && category !== 'loan' && category !== 'investing') break;
    if (category && amount > 0 && transfer && !refund) break;
    const label = name || clean(party) || title(d.slice(0, 40));
    return done(label, name || title(label), category, kind ?? 'purchase');
  }
  const label = clean(party) || (transfer ? 'TRANSFER' : 'UNKNOWN');
  return done(label, title(label), null, kind);
}

/** A short, stable name: no city, no legal form, at most four words. */
function clean(party: string): string {
  const t = party.replace(CITY, ' ').replace(/[^A-Za-z0-9&'+./ -]/g, ' ').replace(/(^|\s)[-/.&]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  let words = (t || party).split(' ').filter((w) => /[A-Za-z]/.test(w));
  // "RENT APRIL" and "RENT MAY" are one payee.
  const plain = words.filter((w) => !MONTH.test(w));
  if (plain.length) words = plain;
  return words.slice(0, 4).join(' ').toUpperCase();
}
