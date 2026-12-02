/**
 * The fields of an operations log that the AGT History App and the published CSV depend on (docs/PLAN.md §4): the
 * controlled values, the AGT stardate and date helpers. Shared by the server and the browser; pure, no DOM.
 */

/** Significance levels, most significant first. Stored and published in English (they go into the CSV). */
export const SIGNIFICANCES = ['Major', 'Minor', 'Low', 'Event Detail', 'Insignificant'] as const;
export type Significance = (typeof SIGNIFICANCES)[number];

/** Event types, as the AGT History App knows them (the sheet's *AGT Import History format* tab). */
export const EVENT_TYPES = [
  'Political', 'Base', 'AGT Event', 'Anniversary', 'Community Event', 'Expedition', 'Lore', 'Org Notice', 'Knowledge',
  'Exploration', 'Artistic', 'Natural Wonder', 'Heritage', 'Military', 'Embassy',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/**
 * The 256 galaxies of No Man's Sky, in game order (1 = Euclid), with the spellings the AGT History App uses. Supplied by
 * the maintainer from the No Man's Sky wiki's galaxy list.
 */
export const GALAXIES = [
  'Euclid', 'Hilbert Dimension', 'Calypso', 'Hesperius Dimension', 'Hyades', 'Ickjamatew', 'Budullangr', 'Kikolgallr',
  'Eltiensleen', 'Eissentam', 'Elkupalos', 'Aptarkaba', 'Ontiniangp', 'Odiwagiri', 'Ogtialabi', 'Muhacksonto',
  'Hitonskyer', 'Rerasmutul', 'Isdoraijung', 'Doctinawyra', 'Loychazinq', 'Zukasizawa', 'Ekwathore', 'Yeberhahne',
  'Twerbetek', 'Sivarates', 'Eajerandal', 'Aldukesci', 'Wotyarogii', 'Sudzerbal', 'Maupenzhay', 'Sugueziume',
  'Brogoweldian', 'Ehbogdenbu', 'Ijsenufryos', 'Nipikulha', 'Autsurabin', 'Lusontrygiamh', 'Rewmanawa', 'Ethiophodhe',
  'Urastrykle', 'Xobeurindj', 'Oniijialdu', 'Wucetosucc', 'Ebyeloof', 'Odyavanta', 'Milekistri', 'Waferganh',
  'Agnusopwit', 'Teyaypilny', 'Zalienkosm', 'Ladgudiraf', 'Mushonponte', 'Amsentisz', 'Fladiselm', 'Laanawemb',
  'Ilkerloor', 'Davanossi', 'Ploehrliou', 'Corpinyaya', 'Leckandmeram', 'Quulngais', 'Nokokipsechl', 'Rinblodesa',
  'Loydporpen', 'Ibtrevskip', 'Elkowaldb', 'Heholhofsko', 'Yebrilowisod', 'Husalvangewi', 'Ovna\'uesed', 'Bahibusey',
  'Nuybeliaure', 'Doshawchuc', 'Ruckinarkh', 'Thorettac', 'Nuponoparau', 'Moglaschil', 'Uiweupose', 'Nasmilete',
  'Ekdaluskin', 'Hakapanasy', 'Dimonimba', 'Cajaccari', 'Olonerovo', 'Umlanswick', 'Henayliszm', 'Utzenmate',
  'Umirpaiya', 'Paholiang', 'Iaereznika', 'Yudukagath', 'Boealalosnj', 'Yaevarcko', 'Coellosipp', 'Wayndohalou',
  'Smoduraykl', 'Apmaneessu', 'Hicanpaav', 'Akvasanta', 'Tuychelisaor', 'Rivskimbe', 'Daksanquix', 'Kissonlin',
  'Aediabiel', 'Ulosaginyik', 'Roclaytonycar', 'Kichiaroa', 'Irceauffey', 'Nudquathsenfe', 'Getaizakaal',
  'Hansolmien', 'Bloytisagra', 'Ladsenlay', 'Luyugoslasr', 'Ubredhatk', 'Cidoniana', 'Jasinessa', 'Torweierf',
  'Saffneckm', 'Thnistner', 'Dotusingg', 'Luleukous', 'Jelmandan', 'Otimanaso', 'Enjaxusanto', 'Sezviktorew',
  'Zikehpm', 'Bephembah', 'Broomerrai', 'Meximicka', 'Venessika', 'Gaiteseling', 'Zosakasiro', 'Drajayanes',
  'Ooibekuar', 'Urckiansi', 'Dozivadido', 'Emiekereks', 'Meykinunukur', 'Kimycuristh', 'Roansfien', 'Isgarmeso',
  'Daitibeli', 'Gucuttarik', 'Enlaythie', 'Drewweste', 'Akbulkabi', 'Homskiw', 'Zavainlani', 'Jewijkmas',
  'Itlhotagra', 'Podalicess', 'Hiviusauer', 'Halsebenk', 'Puikitoac', 'Gaybakuaria', 'Grbodubhe', 'Rycempler',
  'Indjalala', 'Fontenikk', 'Pasycihelwhee', 'Ikbaksmit', 'Telicianses', 'Oyleyzhan', 'Uagerosat', 'Impoxectin',
  'Twoodmand', 'Hilfsesorbs', 'Ezdaranit', 'Wiensanshe', 'Ewheelonc', 'Litzmantufa', 'Emarmatosi', 'Mufimbomacvi',
  'Wongquarum', 'Hapirajua', 'Igbinduina', 'Wepaitvas', 'Sthatigudi', 'Yekathsebehn', 'Ebedeagurst', 'Nolisonia',
  'Ulexovitab', 'Iodhinxois', 'Irroswitzs', 'Bifredait', 'Beiraghedwe', 'Yeonatlak', 'Cugnatachh', 'Nozoryenki',
  'Ebralduri', 'Evcickcandj', 'Ziybosswin', 'Heperclait', 'Sugiuniam', 'Aaseertush', 'Uglyestemaa', 'Horeroedsh',
  'Drundemiso', 'Ityanianat', 'Purneyrine', 'Dokiessmat', 'Nupiacheh', 'Dihewsonj', 'Rudrailhik', 'Tweretnort',
  'Snatreetze', 'Iwundaracos', 'Digarlewena', 'Erquagsta', 'Logovoloin', 'Boyaghosganh', 'Kuolungau', 'Pehneldept',
  'Yevettiiqidcon', 'Sahliacabru', 'Noggalterpor', 'Chmageaki', 'Veticueca', 'Vittesbursul', 'Nootanore',
  'Innebdjerah', 'Kisvarcini', 'Cuzcogipper', 'Pamanhermonsu', 'Brotoghek', 'Mibittara', 'Huruahili', 'Raldwicarn',
  'Ezdartlic', 'Badesclema', 'Isenkeyan', 'Iadoitesu', 'Yagrovoisi', 'Ewcomechio', 'Inunnunnoda', 'Dischiutun',
  'Yuwarugha', 'Ialmendra', 'Reponudrle', 'Rinjanagrbo', 'Zeziceloh', 'Oeileutasc', 'Zicniijinis', 'Dugnowarilda',
  'Neuxoisan', 'Ilmenhorn', 'Rukwatsuku', 'Nepitzaspru', 'Chcehoemig', 'Haffneyrin', 'Uliciawai', 'Tuhgrespod',
  'Iousongola', 'Odyalutai',
] as const;
export type Galaxy = (typeof GALAXIES)[number];

const GALAXY_BY_NAME = new Map<string, Galaxy>(GALAXIES.map((galaxy) => [galaxy.toLowerCase(), galaxy]));

/** The galaxy's canonical spelling, matched ignoring case and surrounding spaces, or null for an unknown name. */
export const canonicalGalaxy = (value: string): Galaxy | null => GALAXY_BY_NAME.get(value.trim().toLowerCase()) ?? null;

/** The HTF's home galaxy, the default of a new log. */
export const DEFAULT_GALAXY = 'Hyades';

export const isSignificance = (value: string): value is Significance => (SIGNIFICANCES as readonly string[]).includes(value);
export const isEventType = (value: string): value is EventType => (EVENT_TYPES as readonly string[]).includes(value);

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** The AGT stardate year is the calendar year plus this. */
export const STARDATE_OFFSET = 1716;

/**
 * The AGT stardate of a date, as the sheet computes it: the year plus 1716, then the day and the month, each with two
 * digits (`2019-03-09` → `3735.09.03`). Empty for anything that is not a date.
 */
export function agtStardate(isoDate: string): string {
  const match = ISO_DATE.exec(isoDate);
  if (!match || !isIsoDate(isoDate)) return '';
  return `${Number(match[1]) + STARDATE_OFFSET}.${match[3]}.${match[2]}`;
}

/** Galactic coordinates as No Man's Sky shows them: four groups of four hexadecimal digits. */
const COORDINATES = /^[0-9A-F]{4}:[0-9A-F]{4}:[0-9A-F]{4}:[0-9A-F]{4}$/i;
export const isGalacticCoordinates = (value: string): boolean => COORDINATES.test(value);

/** The names in a comma-separated list such as "Mentioned Traveller(s)": trimmed, empty ones dropped. */
export function splitNames(value: string): string[] {
  return value.split(',').map((name) => name.trim()).filter(Boolean);
}

/** A name as matched across logs: trimmed, inner spaces collapsed, lowercased. */
export const normalizeName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** A portal code (UI-14): exactly 12 hexadecimal digits after trimming and uppercasing. */
export const isPortalCode = (value: string): boolean => /^[0-9A-F]{12}$/.test(value.trim().toUpperCase());

/** The largest planet index a portal code can carry (one hexadecimal digit). */
export const MAX_PLANET_INDEX = 15;

/**
 * The portal code of galactic coordinates (#17, UI-14): the planet index (0 when not given), the three-digit system
 * index, then Y, Z and X shifted from the galaxy's corner to its centre, as No Man's Sky's portals count them
 * (`042F:0079:0D55:006D` → `006DFA556C30`). Null when the coordinates are not valid or out of the galaxy's range.
 */
export function portalCode(coordinates: string, planetIndex: number | null = null): string | null {
  if (!isGalacticCoordinates(coordinates.trim())) return null;
  const [x, y, z, system] = coordinates.trim().split(':').map((part) => Number.parseInt(part, 16));
  if (x > 0xfff || y > 0xff || z > 0xfff || system > 0xfff) return null;
  const planet = planetIndex ?? 0;
  if (!Number.isInteger(planet) || planet < 0 || planet > MAX_PLANET_INDEX) return null;
  const hex = (value: number, digits: number) => value.toString(16).toUpperCase().padStart(digits, '0');
  return [
    hex(planet, 1), hex(system, 3), hex((y + 0x81) & 0xff, 2), hex((z + 0x801) & 0xfff, 3), hex((x + 0x801) & 0xfff, 3),
  ].join('');
}
