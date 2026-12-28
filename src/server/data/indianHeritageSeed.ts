export interface StartingHub {
  name: string;
  city: string;
  lat: number;
  lng: number;
  area: string;
}

export const STARTING_HUBS: StartingHub[] = [
  { name: 'Connaught Place, New Delhi', city: 'Delhi', lat: 28.6315, lng: 77.2167, area: 'Central Delhi' },
  { name: 'New Delhi Railway Station', city: 'Delhi', lat: 28.6429, lng: 77.2191, area: 'Paharganj' },
  { name: 'India Gate Circle, New Delhi', city: 'Delhi', lat: 28.6129, lng: 77.2295, area: 'Lutyens Delhi' },
  { name: 'Indira Gandhi International Airport (T3)', city: 'Delhi', lat: 28.5562, lng: 77.1000, area: 'Aerocity' },
  { name: 'Hauz Khas Metro Station', city: 'Delhi', lat: 28.5433, lng: 77.2066, area: 'South Delhi' },
  { name: 'Agra Cantt Railway Station', city: 'Agra', lat: 27.1578, lng: 77.9904, area: 'Cantonment' },
  { name: 'Taj East Gate Metro Station', city: 'Agra', lat: 27.1636, lng: 78.0558, area: 'Tajganj' },
  { name: 'Sadar Bazaar, Agra', city: 'Agra', lat: 27.1610, lng: 78.0085, area: 'Central Agra' },
  { name: 'Shilpgram Heritage Parking, Agra', city: 'Agra', lat: 27.1691, lng: 78.0531, area: 'East Gate' },
];

export interface SeedPlace {
  slug: string;
  name: string;
  city: string;
  state: string;
  category: string;
  tags: string[];
  description: string;
  historicalContext: string;
  latitude: number;
  longitude: number;
  entryFeeInr: number;
  foreignEntryFeeInr: number;
  estimatedVisitMins: number;
  popularityScore: number;
  verifiedRating: number;
  ratingSource: string;
  imageUrl: string | null;
  accentTheme: string;
  unescoSite: boolean;
  address: string;
  bestTimeToVisit: string;
  closedDays: number[]; // 0=Sun..6=Sat
  openMinutes: number;
  closeMinutes: number;
  hoursNote: string;
  demoReviews: Array<{
    authorLabel: string;
    rating: number;
    visitSeason: string;
    reviewText: string;
  }>;
}

export const INDIAN_HERITAGE_SEED: SeedPlace[] = [
  {
    slug: 'red-fort-delhi',
    name: 'Red Fort (Lal Qila)',
    city: 'Delhi',
    state: 'Delhi',
    category: 'Mughal Fortress & Museum',
    tags: ['history', 'architecture', 'mughal', 'unesco', 'museum', 'culture', 'photography'],
    description:
      'Built in 1648 by Emperor Shah Jahan as the palace fort of Shahjahanabad, the Red Fort features monumental red sandstone ramparts, the Lahori Gate, Diwan-i-Aam, Diwan-i-Khas, and multi-gallery heritage museums.',
    historicalContext:
      'Constructed between 1639 and 1648 under chief architect Ustad Ahmad Lahori, Lal Qila served as the ceremonial and political seat of the Mughal Empire for nearly two centuries and hosts India’s Independence Day address.',
    latitude: 28.6562,
    longitude: 77.2410,
    entryFeeInr: 50,
    foreignEntryFeeInr: 600,
    estimatedVisitMins: 95,
    popularityScore: 0.94,
    verifiedRating: 4.5,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: '/images/monument_red_fort_1797396456901.jpg',
    accentTheme: 'sandstone',
    unescoSite: true,
    address: 'Netaji Subhash Marg, Lal Qila, Chandni Chowk, New Delhi 110006',
    bestTimeToVisit: '09:30–11:15 on weekday mornings before tour buses peak',
    closedDays: [1], // Closed Mondays
    openMinutes: 9 * 60 + 30,
    closeMinutes: 16 * 60 + 30,
    hoursNote: 'Closed on Mondays. Last entry typically 16:00.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #101 (Architecture Student)',
        rating: 5,
        visitSeason: 'Winter Morning',
        reviewText:
          'The red sandstone proportions at Lahori Gate and the marble inlay work in Rang Mahal are extraordinary. The 1857 museum inside adds deep historical significance, though ticket queues grew long after 11 AM.',
      },
      {
        authorLabel: 'Demo Visitor #102 (Family Traveler)',
        rating: 4,
        visitSeason: 'Weekend Afternoon',
        reviewText:
          'Rich Mughal cultural heritage and impressive courtyards, but the security line took nearly 35 minutes on Saturday afternoon and crowds packed around Diwan-i-Khas.',
      },
      {
        authorLabel: 'Demo Visitor #103 (Solo Heritage Enthusiast)',
        rating: 5,
        visitSeason: 'Weekday Opening Hour',
        reviewText:
          'Arriving at 9:30 AM made the atmosphere calm and contemplative. Clean pathways, well-curated galleries, and evocative imperial stonework.',
      },
    ],
  },
  {
    slug: 'qutub-minar-delhi',
    name: 'Qutub Minar',
    city: 'Delhi',
    state: 'Delhi',
    category: 'Indo-Islamic Minaret & Archaeological Complex',
    tags: ['history', 'architecture', 'unesco', 'photography', 'archaeology', 'culture'],
    description:
      'A 72.5-meter tapering brick and fluted red sandstone victory tower begun in 1193 CE, surrounded by the Quwwat-ul-Islam Mosque, Alai Darwaza, and the rust-resistant 4th-century Iron Pillar.',
    historicalContext:
      'Initiated by Qutb ud-Din Aibak and completed by Iltutmish with later restorations by Firoz Shah Tughlaq, Qutub Minar marks the dawn of Indo-Islamic architecture in northern India.',
    latitude: 28.5245,
    longitude: 77.1855,
    entryFeeInr: 40,
    foreignEntryFeeInr: 600,
    estimatedVisitMins: 80,
    popularityScore: 0.92,
    verifiedRating: 4.6,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: '/images/monument_qutub_minar_1797396458024.jpg',
    accentTheme: 'ochre',
    unescoSite: true,
    address: 'Seth Sarai, Mehrauli, New Delhi 110030',
    bestTimeToVisit: '07:30–09:30 for crisp carvings and low wait times, or post-17:30 illumination',
    closedDays: [],
    openMinutes: 7 * 60,
    closeMinutes: 21 * 60,
    hoursNote: 'Open daily 07:00 to 21:00 with evening illumination.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #104 (Photography Enthusiast)',
        rating: 5,
        visitSeason: 'Early Morning',
        reviewText:
          'Stunning calligraphy bands on the sandstone balconies and the ancient Iron Pillar are unforgettable. Early morning gardens feel serene with almost zero waiting at the gate.',
      },
      {
        authorLabel: 'Demo Visitor #105 (International Tourist)',
        rating: 5,
        visitSeason: 'Autumn Afternoon',
        reviewText:
          'Incredible architectural layers across dynasties. Pathways are shaded and well maintained; moderate crowd near the central lawn around 3 PM.',
      },
      {
        authorLabel: 'Demo Visitor #106 (History Buff)',
        rating: 4,
        visitSeason: 'Sunday Midday',
        reviewText:
          'Deep cultural and archaeological value, though parking and security bottlenecks add 20-25 minutes on Sundays.',
      },
    ],
  },
  {
    slug: 'humayuns-tomb-delhi',
    name: "Humayun's Tomb",
    city: 'Delhi',
    state: 'Delhi',
    category: 'Mughal Garden Tomb',
    tags: ['history', 'architecture', 'mughal', 'unesco', 'gardens', 'peaceful', 'photography', 'culture'],
    description:
      'The first garden-tomb on the Indian subcontinent (1570 CE), uniting Persian charbagh water-channel geometry with red sandstone and white marble craftsmanship that inspired the Taj Mahal.',
    historicalContext:
      'Commissioned by Empress Bega Begum for Mughal Emperor Humayun and designed by Mirak Mirza Ghiyas, the complex also encompasses Isa Khan’s octagonal tomb and manicured historic lawns.',
    latitude: 28.5933,
    longitude: 77.2507,
    entryFeeInr: 40,
    foreignEntryFeeInr: 600,
    estimatedVisitMins: 85,
    popularityScore: 0.87,
    verifiedRating: 4.7,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: '/images/monument_humayun_tomb_1797396458330.jpg',
    accentTheme: 'emerald',
    unescoSite: true,
    address: 'Hazrat Nizamuddin Aulia Dargah, Mathura Road, New Delhi 110013',
    bestTimeToVisit: '07:00–10:00 or 16:00–17:45 for soft light and relaxed charbagh strolls',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60,
    hoursNote: 'Open daily sunrise to sunset (approx. 06:00–18:00).',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #107 (Landscape Architect)',
        rating: 5,
        visitSeason: 'Spring Morning',
        reviewText:
          'Arguably Delhi’s most peaceful UNESCO monument. The symmetrical charbagh water channels and double marble dome create an extraordinary atmosphere with minimal waiting.',
      },
      {
        authorLabel: 'Demo Visitor #108 (Couple Traveler)',
        rating: 5,
        visitSeason: 'Late Afternoon',
        reviewText:
          'Far less crowded than Red Fort, spacious lawns, sublime Mughal stonework, and informative plaques at the interpretation center.',
      },
      {
        authorLabel: 'Demo Visitor #109 (Cultural Researcher)',
        rating: 5,
        visitSeason: 'Weekday Mid-Morning',
        reviewText:
          'The historical bridge between Persian Timurid tombs and the later Taj Mahal is immediately visible. Smooth QR entry with under 5 minutes wait.',
      },
    ],
  },
  {
    slug: 'india-gate-delhi',
    name: 'India Gate & Kartavya Path',
    city: 'Delhi',
    state: 'Delhi',
    category: 'National War Memorial & Boulevard',
    tags: ['history', 'monument', 'culture', 'walking', 'photography', 'family', 'free'],
    description:
      'A 42-meter sandstone triumphal arch designed by Sir Edwin Lutyens honoring soldiers of the British Indian Army, paired with the adjacent National War Memorial and landscaped Kartavya Path.',
    historicalContext:
      'Inaugurated in 1931 as the All-India War Memorial Arch, the monument forms the ceremonial focal axis of Lutyens’ New Delhi.',
    latitude: 28.6129,
    longitude: 77.2295,
    entryFeeInr: 0,
    foreignEntryFeeInr: 0,
    estimatedVisitMins: 45,
    popularityScore: 0.91,
    verifiedRating: 4.6,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'cobalt',
    unescoSite: false,
    address: 'Kartavya Path, India Gate, New Delhi 110001',
    bestTimeToVisit: '07:00–09:30 for open vistas or 18:30–20:30 for evening illumination',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 22 * 60,
    hoursNote: 'Open public plaza; recommended sightseeing hours 06:00–22:00.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #110 (Morning Walker)',
        rating: 5,
        visitSeason: 'Winter Morning',
        reviewText:
          'Wide granite walkways along Kartavya Path, zero entry queue, and deeply moving inscriptions at the National War Memorial.',
      },
      {
        authorLabel: 'Demo Visitor #111 (Friends Group)',
        rating: 4,
        visitSeason: 'Saturday Evening',
        reviewText:
          'Vibrant civic atmosphere and beautiful lighting after dusk, though weekend evenings get very busy around parking drop-offs.',
      },
      {
        authorLabel: 'Demo Visitor #112 (Solo Traveler)',
        rating: 5,
        visitSeason: 'Weekday Afternoon',
        reviewText:
          'Clean open lawns, striking monumental scale, and effortless integration into a central Delhi heritage loop.',
      },
    ],
  },
  {
    slug: 'lotus-temple-delhi',
    name: 'Lotus Temple',
    city: 'Delhi',
    state: 'Delhi',
    category: 'Contemporary Sacred Architecture',
    tags: ['architecture', 'peaceful', 'spiritual', 'gardens', 'photography', 'free', 'culture'],
    description:
      'The Bahá’í House of Worship completed in 1986, renowned for its 27 free-standing white marble-clad petals arranged in clusters of three to form nine tranquil doorways and nine reflecting pools.',
    historicalContext:
      'Designed by Iranian-Canadian architect Fariborz Sahba, the temple has received numerous international architectural awards and welcomes visitors of all backgrounds for silent contemplation.',
    latitude: 28.5535,
    longitude: 77.2588,
    entryFeeInr: 0,
    foreignEntryFeeInr: 0,
    estimatedVisitMins: 60,
    popularityScore: 0.86,
    verifiedRating: 4.5,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'slate',
    unescoSite: false,
    address: 'Lotus Temple Rd, Bahapur, Kalkaji, New Delhi 110019',
    bestTimeToVisit: '08:45–10:30 on Tuesday–Friday to avoid midday shoe-deposit queues',
    closedDays: [1], // Closed Mondays
    openMinutes: 8 * 60 + 30,
    closeMinutes: 17 * 60,
    hoursNote: 'Closed on Mondays. Silent meditation hall.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #113 (Design Researcher)',
        rating: 5,
        visitSeason: 'Weekday Morning',
        reviewText:
          'Breathtaking structural geometry and immaculate landscaped gardens. The interior silence creates a restorative atmosphere unlike anywhere else in the city.',
      },
      {
        authorLabel: 'Demo Visitor #114 (Family Group)',
        rating: 4,
        visitSeason: 'Sunday Midday',
        reviewText:
          'Gorgeous white marble architecture, but the entry walkway and shoe counter queue took 35 minutes on Sunday noon.',
      },
      {
        authorLabel: 'Demo Visitor #115 (Solo Visitor)',
        rating: 5,
        visitSeason: 'Thursday Morning',
        reviewText:
          'Entered in under 10 minutes at 9 AM. Inspiring contemporary architectural landmark and serene pools.',
      },
    ],
  },
  {
    slug: 'jama-masjid-delhi',
    name: 'Jama Masjid',
    city: 'Delhi',
    state: 'Delhi',
    category: 'Historic Mughal Mosque',
    tags: ['history', 'architecture', 'mughal', 'culture', 'spiritual', 'old-delhi', 'photography'],
    description:
      'India’s grandest Mughal congregational mosque, completed in 1656 by Shah Jahan with a vast red-sandstone courtyard accommodating 25,000 worshippers, three bulbous marble domes, and twin 40-meter minarets.',
    historicalContext:
      'Originally named Masjid-i-Jahan-Numa ("World-Reflecting Mosque"), it anchors the historic urban spine of Old Delhi facing the Red Fort.',
    latitude: 28.6507,
    longitude: 77.2334,
    entryFeeInr: 0,
    foreignEntryFeeInr: 0,
    estimatedVisitMins: 55,
    popularityScore: 0.84,
    verifiedRating: 4.5,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'amber',
    unescoSite: false,
    address: 'Meena Bazaar, Jama Masjid, Chandni Chowk, New Delhi 110006',
    bestTimeToVisit: '07:30–10:30 before Old Delhi street traffic intensifies (avoid prayer intervals 12:00–13:30)',
    closedDays: [],
    openMinutes: 7 * 60,
    closeMinutes: 18 * 60 + 30,
    hoursNote: 'Non-worshippers paused during midday prayer (12:00–13:30). Modest attire required.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #116 (Cultural Historian)',
        rating: 5,
        visitSeason: 'Morning Visit',
        reviewText:
          'Immense sandstone courtyard and sweeping views across Old Delhi. Strong living heritage and dramatic Shah Jahan-era striped domes.',
      },
      {
        authorLabel: 'Demo Visitor #117 (Backpacker)',
        rating: 4,
        visitSeason: 'Afternoon',
        reviewText:
          'Magnificent historic mosque and fast courtyard entry, though surrounding Chandni Chowk lanes are congested after noon.',
      },
      {
        authorLabel: 'Demo Visitor #118 (Architecture Buff)',
        rating: 5,
        visitSeason: 'Early Morning',
        reviewText:
          'Visiting right after 8 AM pairs naturally with Red Fort next door and offers crisp light across the marble arches.',
      },
    ],
  },
  {
    slug: 'akshardham-temple-delhi',
    name: 'Swaminarayan Akshardham',
    city: 'Delhi',
    state: 'Delhi',
    category: 'Traditional Hindu Temple & Cultural Complex',
    tags: ['architecture', 'culture', 'spiritual', 'museum', 'family', 'gardens'],
    description:
      'A vast pink-sandstone and Italian Carrara marble temple complex featuring 234 intricately carved pillars, cultural heritage boat-ride exhibitions, and landscaped gardens along the Yamuna bank.',
    historicalContext:
      'Inaugurated in 2005 using traditional Shilpa Shastra stone-carving methods without structural steel, showcasing millennia of Indian art, philosophy, and craftsmanship.',
    latitude: 28.6127,
    longitude: 77.2773,
    entryFeeInr: 0,
    foreignEntryFeeInr: 0,
    estimatedVisitMins: 120,
    popularityScore: 0.90,
    verifiedRating: 4.7,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'rose',
    unescoSite: false,
    address: 'Noida Mor, Pandav Nagar, New Delhi 110092',
    bestTimeToVisit: '10:00–12:00 on Tuesday–Thursday (note strict phone/bag cloakroom security)',
    closedDays: [1], // Closed Mondays
    openMinutes: 10 * 60,
    closeMinutes: 18 * 60 + 30,
    hoursNote: 'Closed on Mondays. Electronic devices/cameras must be deposited at free cloakroom.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #119 (Family Traveler)',
        rating: 5,
        visitSeason: 'Weekday Morning',
        reviewText:
          'Astonishing hand-carved sandstone artistry and immaculate grounds. Cloakroom and security checks are very organized on weekday mornings.',
      },
      {
        authorLabel: 'Demo Visitor #120 (Weekend Visitor)',
        rating: 4,
        visitSeason: 'Sunday Afternoon',
        reviewText:
          'Deep cultural immersion and unforgettable marble interiors, but cloakroom and security waiting lines exceeded 40 minutes on Sunday afternoon.',
      },
      {
        authorLabel: 'Demo Visitor #121 (Architecture Lover)',
        rating: 5,
        visitSeason: 'Wednesday Morning',
        reviewText:
          'The Gajendra Pith elephant plinth and carved domes are masterpieces of craftsmanship. Allow at least two full hours.',
      },
    ],
  },
  {
    slug: 'taj-mahal-agra',
    name: 'Taj Mahal',
    city: 'Agra',
    state: 'Uttar Pradesh',
    category: 'UNESCO Ivory-White Marble Mausoleum',
    tags: ['history', 'architecture', 'mughal', 'unesco', 'photography', 'culture', 'romantic'],
    description:
      'The crown jewel of Indo-Islamic architecture, built in Makrana white marble with semi-precious pietra dura floral inlays, four symmetrical minarets, flanking red sandstone mosques, and Yamuna riverfront charbagh gardens.',
    historicalContext:
      'Commissioned in 1632 by Mughal Emperor Shah Jahan for Empress Mumtaz Mahal, the complex represents the zenith of Mughal architectural proportion and marble inlay craftsmanship.',
    latitude: 27.1751,
    longitude: 78.0421,
    entryFeeInr: 250, // ₹50 entry + ₹200 main mausoleum
    foreignEntryFeeInr: 1300,
    estimatedVisitMins: 120,
    popularityScore: 0.99,
    verifiedRating: 4.9,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: '/images/monument_taj_mahal_1797396459646.jpg',
    accentTheme: 'cobalt',
    unescoSite: true,
    address: 'Dharmapuri, Forest Colony, Tajganj, Agra 282001',
    bestTimeToVisit: '06:00–08:30 sunrise slot via East Gate for minimal wait times and soft light',
    closedDays: [5], // Closed Fridays!
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60 + 30,
    hoursNote: 'Closed on Fridays for prayers. Open sunrise to sunset Sat–Thu.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #201 (Sunrise Traveler)',
        rating: 5,
        visitSeason: 'Early Morning',
        reviewText:
          'Entering at 6:15 AM via East Gate was magical. The pietra dura marble craftsmanship and dawn reflections are unmatched, with under 15 minutes security wait.',
      },
      {
        authorLabel: 'Demo Visitor #202 (Midday Tourist)',
        rating: 4,
        visitSeason: 'Weekend Noon',
        reviewText:
          'Breathtaking monument and extraordinary cultural resonance, though midday queues for the main mausoleum chamber stretched past 45 minutes with heavy crowds.',
      },
      {
        authorLabel: 'Demo Visitor #203 (Architectural Historian)',
        rating: 5,
        visitSeason: 'Weekday Morning',
        reviewText:
          'Optical tapering of the minarets, calligraphic scaling, and symmetrical garden framing make this the finest surviving Mughal ensemble.',
      },
    ],
  },
  {
    slug: 'agra-fort-agra',
    name: 'Agra Fort',
    city: 'Agra',
    state: 'Uttar Pradesh',
    category: 'UNESCO Imperial Red Sandstone Fort',
    tags: ['history', 'architecture', 'mughal', 'unesco', 'museum', 'culture', 'photography'],
    description:
      'A 94-acre crescent-shaped imperial fortress enclosing the Jahangiri Mahal, Khas Mahal, Sheesh Mahal, Diwan-i-Khas, and the octagonal Musamman Burj overlooking the Taj Mahal across the Yamuna bend.',
    historicalContext:
      'Rebuilt in red sandstone by Emperor Akbar in 1565 and embellished in white marble by Shah Jahan, Agra Fort served as the principal seat of the Mughal dynasty until 1638.',
    latitude: 27.1795,
    longitude: 78.0211,
    entryFeeInr: 50,
    foreignEntryFeeInr: 650,
    estimatedVisitMins: 95,
    popularityScore: 0.91,
    verifiedRating: 4.6,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: '/images/monument_agra_fort_1797396459177.jpg',
    accentTheme: 'sandstone',
    unescoSite: true,
    address: 'Agra Fort, Rakabganj, Agra 282003',
    bestTimeToVisit: '08:30–10:45 or 15:30–17:30 for cool courtyards and clear river views of the Taj',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60,
    hoursNote: 'Open daily 06:00 to 18:00 via Amar Singh Gate.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #204 (Heritage Explorer)',
        rating: 5,
        visitSeason: 'Morning',
        reviewText:
          'The transition from Akbar’s robust red sandstone palaces to Shah Jahan’s delicate marble pavilions is extraordinary. Stunning distant view of the Taj from Musamman Burj.',
      },
      {
        authorLabel: 'Demo Visitor #205 (Friends Group)',
        rating: 4,
        visitSeason: 'Afternoon',
        reviewText:
          'Spacious fort complex so it never feels as congested as the Taj chamber; moderate 15-minute ticket queue in the afternoon.',
      },
      {
        authorLabel: 'Demo Visitor #206 (Solo Traveler)',
        rating: 5,
        visitSeason: 'Late Afternoon',
        reviewText:
          'Well-preserved courtyards, deep Mughal political history, and dramatic golden-hour sandstone shadows.',
      },
    ],
  },
  {
    slug: 'mehtab-bagh-agra',
    name: 'Mehtab Bagh',
    city: 'Agra',
    state: 'Uttar Pradesh',
    category: 'Mughal Riverfront Charbagh Garden',
    tags: ['gardens', 'photography', 'peaceful', 'architecture', 'mughal', 'romantic'],
    description:
      'The "Moonlight Garden" aligned directly north of the Taj Mahal across the Yamuna River, offering unobstructed symmetrical riverfront perspectives in a quiet 25-acre heritage botanical setting.',
    historicalContext:
      'Originally laid out by Emperor Babur as the last of eleven Mughal riverside gardens and later integrated by Shah Jahan as the ideal moonlit viewing terrace for the Taj Mahal.',
    latitude: 27.1799,
    longitude: 78.0421,
    entryFeeInr: 30,
    foreignEntryFeeInr: 300,
    estimatedVisitMins: 55,
    popularityScore: 0.79,
    verifiedRating: 4.5,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'emerald',
    unescoSite: false,
    address: 'Nagla Devjit, Dharmapuri, Agra 282001',
    bestTimeToVisit: '16:00–17:50 for sunset glow on the Taj Mahal with low crowds',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60,
    hoursNote: 'Open daily 06:00 to 18:00.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #207 (Photographer)',
        rating: 5,
        visitSeason: 'Sunset Hour',
        reviewText:
          'Tranquil, unhurried atmosphere with zero long queues and the cleanest panoramic angle of the Taj Mahal across the river.',
      },
      {
        authorLabel: 'Demo Visitor #208 (Couple)',
        rating: 5,
        visitSeason: 'Late Afternoon',
        reviewText:
          'Peaceful shaded pathways and authentic Mughal garden layout. A wonderful low-crowd counterpoint after the main Taj complex.',
      },
      {
        authorLabel: 'Demo Visitor #209 (Senior Traveler)',
        rating: 4,
        visitSeason: 'Morning',
        reviewText:
          'Flat walking paths, calm greenery, and quick entry; minimal wait time even on weekends.',
      },
    ],
  },
  {
    slug: 'itmad-ud-daulah-agra',
    name: "Itmad-ud-Daulah (Baby Taj)",
    city: 'Agra',
    state: 'Uttar Pradesh',
    category: 'Mughal Marble Jewel-Box Mausoleum',
    tags: ['history', 'architecture', 'mughal', 'peaceful', 'photography', 'culture'],
    description:
      'Commissioned by Empress Nur Jahan between 1622 and 1628, this delicate white marble mausoleum pioneered large-scale pietra dura gemstone inlay and lattice jali screens in Mughal India.',
    historicalContext:
      'Built for Mirza Ghiyas Beg, grandfather of Mumtaz Mahal, the monument marks the pivotal stylistic shift from red sandstone Akbar-era structures to white marble Shah Jahan-era monuments.',
    latitude: 27.1927,
    longitude: 78.0310,
    entryFeeInr: 30,
    foreignEntryFeeInr: 310,
    estimatedVisitMins: 60,
    popularityScore: 0.77,
    verifiedRating: 4.6,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'amber',
    unescoSite: false,
    address: 'Moti Bagh, Yamuna Bridge, Agra 282006',
    bestTimeToVisit: '08:00–11:30 or 15:00–17:30 — consistently low waiting times',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60,
    hoursNote: 'Open daily 06:00 to 18:00.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #210 (Art Historian)',
        rating: 5,
        visitSeason: 'Weekday Morning',
        reviewText:
          'Intimate, jewel-like marble inlay craftsmanship that rivals the Taj up close, with almost no crowd pressure or queue delays.',
      },
      {
        authorLabel: 'Demo Visitor #211 (Solo Explorer)',
        rating: 5,
        visitSeason: 'Midday',
        reviewText:
          'Peaceful riverside courtyard, intricate jali stone screens, and only a 2-minute wait at the ticket counter.',
      },
      {
        authorLabel: 'Demo Visitor #212 (Family)',
        rating: 4,
        visitSeason: 'Afternoon',
        reviewText:
          'Compact, accessible, and deeply atmospheric. Easily combined with Mehtab Bagh on the east bank.',
      },
    ],
  },
  {
    slug: 'fatehpur-sikri-agra',
    name: 'Fatehpur Sikri',
    city: 'Agra',
    state: 'Uttar Pradesh',
    category: 'UNESCO Mughal Imperial Capital City',
    tags: ['history', 'architecture', 'mughal', 'unesco', 'culture', 'archaeology'],
    description:
      'Emperor Akbar’s meticulously planned red sandstone capital (1571–1585 CE), featuring the towering 54-meter Buland Darwaza, Panch Mahal, Diwan-i-Khas carved pillar, Jodha Bai Palace, and Salim Chishti’s white marble dargah.',
    historicalContext:
      'Constructed atop a rocky ridge 37 km west of Agra, Fatehpur Sikri fuses Gujarati, Rajasthani, and Timurid architectural traditions into an extraordinary abandoned imperial city.',
    latitude: 27.0945,
    longitude: 77.6679,
    entryFeeInr: 50,
    foreignEntryFeeInr: 610,
    estimatedVisitMins: 130,
    popularityScore: 0.85,
    verifiedRating: 4.6,
    ratingSource: 'Curated ASI / Academic Reference Dataset',
    imageUrl: null,
    accentTheme: 'sandstone',
    unescoSite: true,
    address: 'Fatehpur Sikri, District Agra, Uttar Pradesh 283110',
    bestTimeToVisit: '08:00–11:30 when the ridge is cool and long-distance travel from Agra is smooth',
    closedDays: [],
    openMinutes: 6 * 60,
    closeMinutes: 18 * 60,
    hoursNote: 'Open daily 06:00 to 18:00. Approx. 55–65 min drive from central Agra.',
    demoReviews: [
      {
        authorLabel: 'Demo Visitor #213 (Architecture Professor)',
        rating: 5,
        visitSeason: 'Winter Morning',
        reviewText:
          'An entire imperial city frozen in red sandstone. Buland Darwaza and Panch Mahal showcase remarkable syncretic Mughal craftsmanship and expansive calm courtyards.',
      },
      {
        authorLabel: 'Demo Visitor #214 (Day-Tripper)',
        rating: 4,
        visitSeason: 'Midday',
        reviewText:
          'Incredible historical depth and moderate crowds, though factor in the 1-hour drive each way plus the shuttle bus up to the ridge.',
      },
      {
        authorLabel: 'Demo Visitor #215 (Heritage Photographer)',
        rating: 5,
        visitSeason: 'Morning',
        reviewText:
          'Rich cultural heritage and dramatic architectural vistas across the courtyards. Best suited for longer 7+ hour Agra itineraries.',
      },
    ],
  },
];

export const INTEREST_OPTIONS = [
  'history',
  'architecture',
  'mughal',
  'unesco',
  'culture',
  'gardens',
  'peaceful',
  'photography',
  'museum',
  'spiritual',
  'family',
];
