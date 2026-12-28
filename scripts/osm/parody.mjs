/**
 * The game must not ship real shop names. Well-known brands get a made-up sound-alike with its own
 * colours and plain lettering (never the real logo). Every other business gets an invented name for
 * its trade, so that no small shop is named or mocked.
 */

/** [pattern on the real name or brand, invented name, background, letters] */
const BRANDS = [
  // Books, post and stationery
  [/^(сиела|ciela)/i, 'КНИГЕЛА', '#7a1626', '#fff4e6'],
  [/^хеликон/i, 'ХЕЛИКНИГ', '#1b4f8a', '#ffffff'],
  [/^office ?1/i, 'OFFICE 1½', '#c8202a', '#ffffff'],
  [/^книгомания/i, 'КНИГОФОБИЯ', '#3b2a5a', '#ffe08a'],
  [/^barnes/i, 'BARNS & NOVEL', '#23483a', '#f3ead2'],
  [/^(fedex)/i, 'FED UP PRINT', '#3b2f77', '#ff9a3c'],
  [/^(the )?ups store/i, 'OOPS STORE', '#4a2d18', '#ffc02e'],
  // Coffee and fast food
  [/^starbucks/i, 'STARBUCKLES', '#1f5a44', '#ffffff'],
  [/^dunkin/i, "DUNKED IN'", '#f2ebe2', '#d8492a'],
  [/^costa\b/i, 'COASTA', '#5b1530', '#ffffff'],
  [/^pret a/i, 'PRÊT-À-PORTION', '#6b1a2c', '#ffffff'],
  [/^mcdonald/i, "MCDOODLE'S", '#9c1c1c', '#ffc93c'],
  [/^burger king/i, 'BURGER VISCOUNT', '#7a2a14', '#ffd9a0'],
  [/^kfc|kentucky/i, 'KLUCK', '#a31f2b', '#ffffff'],
  [/^subway/i, 'SUBWEIGH', '#1d6b3a', '#ffd64a'],
  [/^chipotle/i, 'CHIPOTTLE', '#4b2618', '#f2e2cf'],
  [/^shake shack/i, 'SHAKE SHED', '#1d1d1d', '#8fd05a'],
  [/^five guys/i, 'SIX GUYS', '#b5232d', '#ffffff'],
  [/^chick.?fil/i, 'CHICK-FULL', '#c22740', '#ffffff'],
  [/^wendy/i, "WINDY'S", '#a82a2a', '#ffffff'],
  [/^popeyes/i, 'POP-ICE', '#d9641e', '#ffffff'],
  [/^taco bell/i, 'TACO GONG', '#57298a', '#ffffff'],
  [/^domino/i, 'DOMINANT PIZZA', '#1b5c93', '#ffffff'],
  [/^sweetgreen/i, 'SWEETLEAF', '#2f6b46', '#eaf7d8'],
  [/^panera/i, 'PAN ERROR', '#5a6b2c', '#ffffff'],
  [/^le pain quot/i, 'LE PAIN SOMETIMES', '#e8dcc6', '#40302a'],
  [/^joe &? ?the juice/i, 'JOHN & THE JUICE', '#e6a5b4', '#2a1a1c'],
  [/^blue bottle/i, 'BLUE THROTTLE', '#eef2f4', '#1f6fae'],
  [/^gregorys/i, "GREG'S COFFEE", '#222222', '#ffffff'],
  [/^happy( bar|$)/i, 'ХЕПИ-ГО-ЛЪКИ', '#c62034', '#ffffff'],
  [/^hesburger/i, 'ХАЙДЕ БУРГЕР', '#b3261e', '#ffffff'],
  [/^chatime/i, 'CHAT TIME', '#5b2d82', '#ffffff'],
  // Banks and phones
  [/^chase/i, 'CHASED', '#14508f', '#ffffff'],
  [/^citi ?bank|^citi$/i, 'PITY BANK', '#123f7d', '#ffffff'],
  [/^bank of america/i, 'BANK OF A MIRACLE', '#1d2f6b', '#ffffff'],
  [/^td bank/i, 'TEDIOUS BANK', '#2b7a3a', '#ffffff'],
  [/^wells fargo/i, 'WELLS FARGONE', '#a51f24', '#ffcf3f'],
  [/^capital one/i, 'CAPITAL TWO', '#16426b', '#ffffff'],
  [/^(hsbc|santander|pnc|truist|m&t|city national)/i, 'FIRST ROUNDABOUT', '#6b2020', '#ffffff'],
  [/^(банка )?дск|^dsk/i, 'БАНКА ДЪСКА', '#176b3c', '#ffffff'],
  [/^обб|^ubb/i, 'ОПА БАНК', '#12609c', '#ffffff'],
  [/^postbank|пощенска банка/i, 'ПОСТЕЛБАНК', '#b9202c', '#ffffff'],
  [/^unicredit/i, 'УНИКРЕДО', '#a4161a', '#ffffff'],
  [/^fibank|първа инвестиционна/i, 'ФИБРИЛ БАНК', '#0f4c81', '#ffd23f'],
  [/^централна кооп/i, 'КООПЕРАТИВКА', '#1b6a57', '#ffffff'],
  [/^(общинска банка|инвестбанк|бакб|tbi|dbank|texim|токуда|procredit|international asset|allianz)/i, 'БАНКА БУРКАН', '#30475e', '#ffffff'],
  [/^at&t/i, 'A&TEA', '#1c6aa8', '#ffffff'],
  [/^verizon/i, 'HORIZONED', '#1a1a1a', '#ff5a4d'],
  [/^t-mobile/i, 'TEA-MOBILE', '#a81263', '#ffffff'],
  [/^a1$/i, 'Б2', '#1b1b1d', '#ff4d3d'],
  [/^yettel/i, 'ЙЕТИ-ТЕЛ', '#1c3b2e', '#c9f24d'],
  [/^vivacom/i, 'ЖИВАКОМ', '#1a2c5b', '#ff8a2a'],
  [/^apple/i, 'PEAR', '#e9eaec', '#2b2c30'],
  // Pharmacies and chemists
  [/^cvs/i, 'CVEE YES', '#a81e26', '#ffffff'],
  [/^duane reade/i, 'DRAIN READ', '#1c3f7c', '#ffffff'],
  [/^walgreens/i, 'WALLFLOWERS', '#b0202e', '#ffffff'],
  [/^sopharmacy/i, 'СОФАРМАСИЯ', '#1c7a4c', '#ffffff'],
  [/^марешки/i, 'НАРЕШКИ', '#1f7a35', '#ffffff'],
  [/^фрамар/i, 'ФРАМБОАЗ', '#1b6c8c', '#ffffff'],
  [/^(ремедиум|медея|субра|subra|санита)/i, 'АПТЕКА ХАПЧЕ', '#1e7d52', '#ffffff'],
  [/^lilly/i, 'ЛЮЛИ', '#b51f6a', '#ffffff'],
  [/^dm\b/i, 'ДЪМ', '#f1efe9', '#8c1f49'],
  [/^sephora/i, 'SEMAPHORA', '#111113', '#ffffff'],
  // Supermarkets and shops
  [/^7-?eleven/i, '8-TWELVE', '#1d6b43', '#ff9238'],
  [/^whole foods/i, 'HALF FOODS', '#1f5138', '#ffffff'],
  [/^trader joe/i, "TRADE-IN JOE'S", '#8c1f22', '#fff0d8'],
  [/^publix/i, 'PUBLICK', '#2f6d2e', '#ffffff'],
  [/^target/i, 'TARGHETTO', '#b0202a', '#ffffff'],
  [/^best buy/i, 'BEST BYE', '#17469a', '#ffe14a'],
  [/^billa/i, 'БИЛО', '#ffd43a', '#a31c1c'],
  [/^lidl/i, 'ЛИДЕЛ', '#17498f', '#ffe04a'],
  [/^kaufland/i, 'КУФЛАНД', '#f2f0ec', '#b3202a'],
  [/^(стармаркет|starmarket|булмаг|bulmag)/i, 'СТАРТМАРКЕТ', '#a8252c', '#ffffff'],
  [/^бурлекс/i, 'БУРКАНЕКС', '#1b5f95', '#ffffff'],
  [/^minimart/i, 'МИНИМАЛ', '#c9561c', '#ffffff'],
  [/^(my ?market|promarket|cba|carrefour)/i, 'ТВОЯ МАРКЕТ', '#2c6e49', '#ffffff'],
  [/^начев/i, 'ЯДКОВ', '#6a3d1c', '#ffe2ad'],
  [/^спорт.?тото/i, 'СПОРТ ЛОТО', '#17783f', '#ffe14a'],
  [/^pepco/i, 'ПЕПЕКО', '#1d4f9a', '#ffffff'],
  [/^macy/i, "MACEY'S", '#8f1820', '#ffffff'],
  [/^saks/i, 'SACKS FIFTH', '#111111', '#ffffff'],
  [/^bloomingdale/i, "BLOOMINGDELL'S", '#1a1a1a', '#f3e7c8'],
  [/^(h&m)/i, 'HMM', '#f0eeea', '#b81c24'],
  [/^zara$/i, 'ZZARA', '#111111', '#f2f2f2'],
  [/^uniqlo/i, 'UNICLOAK', '#b51d23', '#ffffff'],
  [/^nike/i, 'MIKEY', '#141414', '#ffffff'],
  [/^adidas/i, 'ADDENDAS', '#15171c', '#ffffff'],
  [/^(gap)$/i, 'THE GASP', '#152a52', '#ffffff'],
  [/^(old navy)/i, 'NEW NAVY', '#16305e', '#ffffff'],
  [/^decathlon/i, 'ДЕКАТЛЪН', '#1764a6', '#ffffff'],
  [/^tiffany/i, "TIPHANY'S", '#8ecfc9', '#14302e'],
  [/^rolex/i, 'ROLLECKS', '#14432f', '#e6c875'],
  [/^gucci/i, 'GUSHI', '#1c1a17', '#d9bf82'],
  [/^louis vuitton/i, 'LEWIS BUTTON', '#33211a', '#d8b46c'],
  [/^lego/i, 'LEGGO', '#c8a51c', '#8c1717'],
  // Hotels
  [/^(jw )?marriott|courtyard by|residence inn|springhill|fairfield/i, 'MERRYLOTT', '#5c1a26', '#f2dfc2'],
  [/hilton|hampton inn|doubletree|embassy suites|homewood|tru by/i, 'HILLTONE', '#143a6b', '#ffffff'],
  [/hyatt|andaz/i, 'HIGH-HAT', '#26262c', '#e8d9b8'],
  [/holiday inn/i, 'HOLIDAY OUT', '#1f6b45', '#ffffff'],
  [/^(four seasons)/i, 'FIVE SEASONS', '#1d2b26', '#e8d9b8'],
  [/^w (miami|new york|south)/i, 'DOUBLE U', '#141414', '#ffffff'],
  [/intercontinental/i, 'INTER-CORNERAL', '#4a2a1a', '#f0dcb8'],
];

const GENERIC = {
  en: {
    book: ['PAGE ZERO BOOKS', 'DOG-EAR BOOKS'], cafe: ['GRIND HOUSE', 'THIRD CUP', 'BEAN COUNTER', 'SLOW DRIP', 'CORNER COFFEE'], bar: ['THE LAST ROUND', 'LOW GEAR', 'THE BRASS TAP', 'NIGHTCAP', 'THE CROOKED PINT'],
    food: ['NOODLE BAR', 'TRATTORIA', 'BLUE PLATE', 'THE GRILL', 'SUSHI', 'TAQUERIA', 'BISTRO', 'RAMEN', 'STEAKHOUSE', 'OYSTER BAR', 'THAI KITCHEN'], fast: ['PIZZA', 'BAGELS', 'DELI', 'BURGERS', 'HOT CHICKEN', 'TACOS', 'SALAD DAYS'],
    pharmacy: ['PHARMACY', 'DRUGSTORE'], bank: ['CORNER SAVINGS', 'CREDIT UNION'], hotel: ['HOTEL ROTUNDA', 'THE GULLWING', 'PALM & TIDE', 'HOTEL ALMANAC', 'THE LANGFIELD'], show: ['THEATRE', 'CINEMA'], museum: ['MUSEUM', 'GALLERY'],
    clothes: ['THREADBARE', 'LOOSE FIT', 'HEM & HAW', 'BUTTON UP', 'WARDROBE', 'STITCH'], beauty: ['SALON', 'BARBER', 'NAILS', 'THE FRINGE'], grocery: ['MARKET', 'GROCERY', 'DELI & MARKET', 'FRESH CORNER'], bakery: ['BAKERY', 'CRUMBS', 'SWEET TOOTH'],
    jewelry: ['CARAT', 'JEWELER', 'TIMEPIECE'], phone: ['PHONE REPAIR', 'ELECTRONICS'], wine: ['WINE & LIQUOR', 'CORKED'], flowers: ['FLOWERS'], optician: ['EYE LEVEL'], home: ['HARDWARE', 'HOME GOODS', 'FURNITURE'], other: ['GIFTS', 'SOUVENIRS', 'NEWS', 'SMOKE SHOP', 'DRY CLEANING', 'TAILOR', 'PRINT SHOP'],
  },
  bg: {
    book: ['КНИЖАРНИЦА', 'ЧЕТИВО'], cafe: ['КАФЕ', 'КАФЕ УТРО', 'ДВОЙНО КАФЕ', 'КАФЕНЕ', 'ПЕНА'], bar: ['БАР', 'БАР ФАР', 'НА КЕЙ', 'ПИВНИЦА'],
    food: ['РЕСТОРАНТ', 'МЕХАНА', 'СКАРА БИРА', 'ПИЦАРИЯ', 'СОФРАТА', 'ГРАДИНАТА', 'РИБАРНИК'], fast: ['ДЮНЕР', 'ПИЦА', 'БАНИЦА', 'СКАРА', 'СЕНДВИЧИ', 'ПАЛАЧИНКИ'],
    pharmacy: ['АПТЕКА'], bank: ['БАНКА'], hotel: ['ХОТЕЛ', 'ХОТЕЛ ЗОРА', 'ХОТЕЛ БРИЗ', 'ХОТЕЛ ПАРК'], show: ['ТЕАТЪР', 'КИНО'], museum: ['МУЗЕЙ', 'ГАЛЕРИЯ'],
    clothes: ['МОДА', 'ОБУВКИ', 'БУТИК', 'ДЪНКИ', 'КОПЧЕ', 'ГАРДЕРОБ'], beauty: ['ФРИЗЬОР', 'САЛОН', 'БРЪСНАР', 'МАНИКЮР'], grocery: ['ХРАНИ', 'МАГАЗИН', 'МИНИМАРКЕТ', 'ДЕНОНОЩЕН', 'ПЛОД И ЗЕЛЕНЧУК'], bakery: ['ПЕКАРНА', 'СЛАДКАРНИЦА', 'ХЛЯБ', 'МЕКИЦИ'],
    jewelry: ['БИЖУТА', 'ЗЛАТО', 'ЧАСОВНИЦИ'], phone: ['ТЕЛЕФОНИ', 'GSM СЕРВИЗ'], wine: ['ВИНО', 'НАПИТКИ'], flowers: ['ЦВЕТЯ'], optician: ['ОПТИКА'], home: ['ЖЕЛЕЗАРИЯ', 'ЗА ДОМА', 'МЕБЕЛИ'], other: ['ПОДАРЪЦИ', 'ВЕСТНИЦИ', 'КОПИРЕН ЦЕНТЪР', 'ШИВАЧ', 'ЗАЛОЖНА КЪЩА', 'ИГРАЧКИ'],
  },
};
const KIND = {
  books: 'book', stationery: 'book', cafe: 'cafe', coffee: 'cafe', tea: 'cafe', bar: 'bar', pub: 'bar', restaurant: 'food', fast_food: 'fast', ice_cream: 'bakery', pharmacy: 'pharmacy', chemist: 'pharmacy', medical_supply: 'pharmacy',
  bank: 'bank', money_lender: 'bank', hotel: 'hotel', hostel: 'hotel', theatre: 'show', cinema: 'show', museum: 'museum', art: 'museum', clothes: 'clothes', shoes: 'clothes', boutique: 'clothes', department_store: 'clothes', bag: 'clothes', leather: 'clothes', fashion_accessories: 'clothes',
  hairdresser: 'beauty', beauty: 'beauty', cosmetics: 'beauty', perfumery: 'beauty', massage: 'beauty', supermarket: 'grocery', convenience: 'grocery', greengrocer: 'grocery', deli: 'grocery', butcher: 'grocery', dairy: 'grocery', food: 'grocery', kiosk: 'grocery',
  bakery: 'bakery', pastry: 'bakery', confectionery: 'bakery', chocolate: 'bakery', jewelry: 'jewelry', watches: 'jewelry', mobile_phone: 'phone', telecommunication: 'phone', electronics: 'phone', computer: 'phone', mobile_phone_accessories: 'phone',
  alcohol: 'wine', wine: 'wine', beverages: 'wine', florist: 'flowers', optician: 'optician', hardware: 'home', furniture: 'home', houseware: 'home', interior_decoration: 'home', household_linen: 'home', paint: 'home',
};
/** Plain shop-sign colours for the invented names: background, letters. */
const PALETTE = [['#1f2a36', '#ffffff'], ['#6b1f24', '#fff1dd'], ['#1f5138', '#f4f0df'], ['#efe8da', '#33251c'], ['#173f63', '#ffffff'], ['#2a2a2c', '#ffd27a'], ['#8a4b1f', '#fff3df'], ['#dfe6e4', '#1d4a4a'], ['#472a5c', '#ffffff'], ['#b98a2a', '#221a10']];

const hashText = (s) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return h;
};

/** Sign for one business: { n: name, b: background, f: letters, k: trade }. The same real name always gives the same sign. */
export function signFor(tags, language) {
  const real = [tags.brand, tags['brand:en'], tags.name, tags['name:en']].filter(Boolean).map((s) => s.trim());
  const kind = KIND[tags.shop ?? tags.amenity ?? tags.tourism] ?? 'other';
  for (const [pattern, n, b, f] of BRANDS) if (real.some((r) => pattern.test(r))) return { n, b, f, k: kind, known: true };
  const h = hashText(real[0] ?? '');
  const list = GENERIC[language][kind];
  const [b, f] = PALETTE[(h >>> 8) % PALETTE.length];
  return { n: list[h % list.length], b, f, k: kind, known: false };
}
