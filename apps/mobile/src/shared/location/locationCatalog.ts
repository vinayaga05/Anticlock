// Administrative names from the Tamil Nadu district directory and the
// district/municipal sources cited with each branch below. Bilingual names
// and common spellings are search aliases for the same administrative node.
export const DISTRICT_NAMES = [
  ['Ariyalur', 'அரியலூர்'],
  ['Chengalpattu', 'செங்கல்பட்டு', 'Chingleput'],
  ['Chennai', 'சென்னை', 'Madras'],
  ['Coimbatore', 'கோயம்புத்தூர்', 'கோவை', 'Kovai'],
  ['Cuddalore', 'கடலூர்'],
  ['Dharmapuri', 'தருமபுரி', 'தர்மபுரி'],
  ['Dindigul', 'திண்டுக்கல்'],
  ['Erode', 'ஈரோடு'],
  ['Kallakurichi', 'கள்ளக்குறிச்சி'],
  ['Kanchipuram', 'காஞ்சிபுரம்', 'Kancheepuram', 'Kanchi'],
  ['Kanniyakumari', 'கன்னியாகுமரி', 'Kanyakumari'],
  ['Karur', 'கரூர்'],
  ['Krishnagiri', 'கிருஷ்ணகிரி'],
  ['Madurai', 'மதுரை'],
  ['Mayiladuthurai', 'மயிலாடுதுறை'],
  ['Nagapattinam', 'நாகப்பட்டினம்'],
  ['Namakkal', 'நாமக்கல்'],
  ['Nilgiris', 'நீலகிரி', 'The Nilgiris'],
  ['Perambalur', 'பெரம்பலூர்'],
  ['Pudukkottai', 'புதுக்கோட்டை', 'Pudukottai'],
  ['Ramanathapuram', 'இராமநாதபுரம்', 'ராமநாதபுரம்', 'Ramnad'],
  ['Ranipet', 'இராணிப்பேட்டை', 'ராணிப்பேட்டை'],
  ['Salem', 'சேலம்'],
  ['Sivaganga', 'சிவகங்கை'],
  ['Tenkasi', 'தென்காசி'],
  ['Thanjavur', 'தஞ்சாவூர்', 'Tanjore'],
  ['Theni', 'தேனி'],
  ['Thoothukudi', 'தூத்துக்குடி', 'Tuticorin'],
  ['Tiruchirappalli', 'திருச்சிராப்பள்ளி', 'Trichy', 'Tiruchi'],
  ['Tirunelveli', 'திருநெல்வேலி'],
  ['Tirupathur', 'திருப்பத்தூர்', 'Tirupattur'],
  ['Tiruppur', 'திருப்பூர்', 'Tirupur'],
  ['Tiruvallur', 'திருவள்ளூர்', 'Thiruvallur'],
  ['Tiruvannamalai', 'திருவண்ணாமலை'],
  ['Tiruvarur', 'திருவாரூர்', 'Thiruvarur'],
  ['Vellore', 'வேலூர்'],
  ['Viluppuram', 'விழுப்புரம்', 'Villupuram'],
  ['Virudhunagar', 'விருதுநகர்'],
] as const;

// The directory API uses the four regions as separate browse scopes.
export const PUDUCHERRY_REGION_NAMES = [
  ['Puducherry', 'புதுச்சேரி', 'Pondicherry', 'Pondichery', 'Pondy', 'பாண்டிச்சேரி'],
  ['Karaikal', 'காரைக்கால்'],
  ['Mahe', 'மாகே', 'Mahé'],
  ['Yanam', 'ஏனாம்', 'Yanam'],
] as const;

type PlaceKind = 'municipality' | 'town' | 'panchayat' | 'village' | 'locality';
type CivicPlace = {
  name: string;
  kind: PlaceKind;
  aliases?: readonly string[];
  pincode?: string;
  children?: readonly CivicPlace[];
};

export const CIVIC_PLACES: Readonly<Record<string, readonly CivicPlace[]>> = {
  // https://ariyalur.nic.in/about-district/district-profile/
  Ariyalur: [
    { name: 'Ariyalur', kind: 'municipality' },
    { name: 'Jayankondam', kind: 'municipality', aliases: ['Jayamkondacholapuram', 'ஜெயங்கொண்டம்'] },
    { name: 'Udayarpalayam', kind: 'panchayat', aliases: ['உடையார்பாளையம்'] },
    { name: 'Varadarajanpettai', kind: 'panchayat', aliases: ['Varadharajanpettai'] },
    { name: 'Sendurai', kind: 'town', aliases: ['செந்துறை'] },
    { name: 'Andimadam', kind: 'town' },
  ],
  // https://chengalpattu.nic.in/administrative-setup/local-bodies/
  Chengalpattu: [
    { name: 'Chengalpattu', kind: 'municipality' },
    { name: 'Tambaram', kind: 'municipality', aliases: ['தாம்பரம்'] },
    { name: 'Madurantakam', kind: 'municipality', aliases: ['Maduranthakam'] },
    { name: 'Maraimalai Nagar', kind: 'municipality', aliases: ['Maraimalainagar'] },
    { name: 'Nandivaram-Guduvancheri', kind: 'municipality', aliases: ['Guduvancheri', 'Guduvanchery'] },
    { name: 'Mamallapuram', kind: 'municipality', aliases: ['Mahabalipuram', 'மாமல்லபுரம்'] },
    { name: 'Acharapakkam', kind: 'panchayat' },
    { name: 'Thirukazhukundram', kind: 'panchayat', aliases: ['Tirukalukundram'] },
    { name: 'Thiruporur', kind: 'panchayat', aliases: ['Tiruporur'] },
  ],
  // https://chennaicorporation.gov.in/gcc/pdf/cdmp.pdf
  // https://www.indiapost.gov.in/VAS/Pages/News/ListofPO.pdf#page=16
  // https://www.stationeryprinting.tn.gov.in/extraordinary/2021/192_Ex_II_2.pdf#page=13
  Chennai: [
    { name: 'Chennai', kind: 'municipality', aliases: ['Greater Chennai Corporation'], children: [
      { name: 'Adyar', kind: 'locality', aliases: ['அடையாறு'] },
      { name: 'Anna Nagar', kind: 'locality', aliases: ['அண்ணா நகர்'] },
      { name: 'Egmore', kind: 'locality', aliases: ['எழும்பூர்'] },
      { name: 'T. Nagar', kind: 'locality', aliases: ['T Nagar', 'Thyagaraya Nagar', 'தியாகராய நகர்'], pincode: '600017' },
      { name: 'Mylapore', kind: 'locality', aliases: ['Mayilapur', 'மயிலாப்பூர்'], pincode: '600004', children: [
        { name: 'CIT Colony', kind: 'locality', aliases: ['C.I.T. Colony'], pincode: '600004' },
      ] },
      { name: 'Saidapet', kind: 'locality', aliases: ['சைதாப்பேட்டை'] },
      { name: 'Triplicane', kind: 'locality', aliases: ['Thiruvallikeni', 'திருவல்லிக்கேணி'] },
      { name: 'Velachery', kind: 'locality', aliases: ['வேளச்சேரி'] },
    ] },
  ],
  // https://coimbatore.nic.in/local-bodies/
  Coimbatore: [
    { name: 'Coimbatore', kind: 'municipality', aliases: ['Coimbatore Corporation'] },
    { name: 'Mettupalayam', kind: 'municipality', aliases: ['Mettuppalayam', 'மேட்டுப்பாளையம்'] },
    { name: 'Pollachi', kind: 'municipality', aliases: ['பொள்ளாச்சி'] },
    { name: 'Madukkarai', kind: 'municipality' },
    { name: 'Valparai', kind: 'municipality' },
    { name: 'Annur', kind: 'panchayat' },
    { name: 'Periyanaickenpalayam', kind: 'panchayat', aliases: ['Perianaicken Palayam'] },
    { name: 'Sulur', kind: 'panchayat', aliases: ['சூலூர்'] },
  ],
  // https://stationeryprinting.tn.gov.in/extraordinary/2022/69_Ex_VI_2.pdf
  Cuddalore: [
    { name: 'Cuddalore', kind: 'municipality' },
    { name: 'Chidambaram', kind: 'municipality', aliases: ['சிதம்பரம்'] },
    { name: 'Nellikuppam', kind: 'municipality' },
    { name: 'Panruti', kind: 'municipality', aliases: ['பண்ருட்டி'] },
    { name: 'Virudhachalam', kind: 'municipality', aliases: ['Vriddhachalam', 'விருத்தாசலம்'] },
    { name: 'Bhuvanagiri', kind: 'panchayat' },
    { name: 'Kurinjipadi', kind: 'panchayat' },
    { name: 'Parangipettai', kind: 'panchayat', aliases: ['Porto Novo'] },
  ],
  // https://dharmapuri.nic.in/revenue-administration/
  // https://www.tnurbantree.tn.gov.in/dharmapuri/
  Dharmapuri: [
    { name: 'Dharmapuri', kind: 'municipality' },
    { name: 'Harur', kind: 'town', aliases: ['அரூர்'] },
    { name: 'Pennagaram', kind: 'town', aliases: ['பென்னாகரம்'] },
    { name: 'Pappireddipatti', kind: 'town' },
    { name: 'Palacode', kind: 'town', aliases: ['Palakkodu'] },
  ],
  // https://kanniyakumari.nic.in/localbodies/
  Kanniyakumari: [
    { name: 'Nagercoil', kind: 'municipality', aliases: ['Nagerkovil', 'நாகர்கோவில்'] },
    { name: 'Kanniyakumari', kind: 'municipality', aliases: ['Kanyakumari', 'Cape Comorin'] },
    { name: 'Colachel', kind: 'municipality', aliases: ['Kulachal', 'குளச்சல்'] },
    { name: 'Kuzhithurai', kind: 'municipality' },
    { name: 'Padmanabhapuram', kind: 'municipality' },
    { name: 'Agasteeswaram', kind: 'panchayat' },
    { name: 'Suchindram', kind: 'panchayat', aliases: ['Suchindrum', 'சுசீந்திரம்'] },
  ],
  // https://stationeryprinting.tn.gov.in/extraordinary/2022/69_Ex_VI_2.pdf
  Madurai: [
    { name: 'Madurai', kind: 'municipality' },
    { name: 'Melur', kind: 'municipality', aliases: ['மேலூர்'] },
    { name: 'Thirumangalam', kind: 'municipality', aliases: ['Tirumangalam'] },
    { name: 'Usilampatti', kind: 'municipality' },
    { name: 'Alanganallur', kind: 'panchayat', aliases: ['அலங்காநல்லூர்'] },
    { name: 'Palamedu', kind: 'panchayat' },
    { name: 'Vadipatti', kind: 'panchayat' },
  ],
  // https://ppa.py.gov.in/comprehensive-development-plan
  // https://lad.py.gov.in/node/1501
  // https://tcpd.py.gov.in/puducherry-existing-land-use-2015
  Puducherry: [
    { name: 'Puducherry', kind: 'municipality', aliases: ['Pondicherry Municipality'], children: [
      { name: 'Murungapakkam', kind: 'locality' },
      { name: 'Thengathittu', kind: 'locality', aliases: ['Thengaithittu'] },
    ] },
    { name: 'Oulgaret', kind: 'municipality', aliases: ['Uzhavarkarai', 'உழவர்கரை'], children: [
      { name: 'Lawspet', kind: 'locality', aliases: ['லாஸ்பேட்டை'] },
      { name: 'Kalapet', kind: 'village', aliases: ['காலாப்பட்டு'] },
      { name: 'Saram', kind: 'village' },
      { name: 'Reddiarpalayam', kind: 'village', aliases: ['Reddiyarpalayam'] },
    ] },
    { name: 'Ariyankuppam', kind: 'panchayat', aliases: ['Ariankuppam', 'அரியாங்குப்பம்'], children: [
      { name: 'Manavely', kind: 'village' },
      { name: 'Poornankuppam', kind: 'village' },
    ] },
    { name: 'Bahour', kind: 'panchayat', aliases: ['பாகூர்'], children: [
      { name: 'Pillayarkuppam', kind: 'village' },
      { name: 'Seliamedu', kind: 'village', aliases: ['Selimedu'] },
    ] },
    { name: 'Villianur', kind: 'panchayat', aliases: ['Villiyanur', 'வில்லியனூர்'], children: [
      { name: 'Pillayarkuppam', kind: 'village' },
      { name: 'Ariyur', kind: 'village' },
      { name: 'Koodapakkam', kind: 'village' },
    ] },
    { name: 'Nettapakkam', kind: 'panchayat' },
    { name: 'Mannadipet', kind: 'panchayat', aliases: ['Mannadipattu'] },
  ],
};
