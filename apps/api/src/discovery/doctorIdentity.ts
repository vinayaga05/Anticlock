import { createHash } from 'node:crypto';

export type DoctorIdentityInput = {
  fullName: string;
  registrationNumber?: string | null;
  registrationCouncil?: string | null;
  registrationState?: string | null;
  mobile?: string | null;
  email?: string | null;
  clinicName?: string | null;
  address?: string | null;
  city?: string | null;
  area?: string | null;
  state?: string | null;
  postalCode?: string | null;
  specialty?: string | null;
};

export type DoctorIdentity = {
  nameKey: string;
  compactNameKey: string;
  registrationKey: string | null;
  registrationNumberKey: string | null;
  registrationScope: string | null;
  phoneKey: string | null;
  emailKey: string | null;
  addressKey: string | null;
  clinicKey: string | null;
  cityKey: string | null;
  areaKey: string | null;
  stateKey: string | null;
  postalKey: string | null;
  specialtyKey: string | null;
  strongKeys: string[];
  blockKeys: string[];
};

export type DoctorIdentityMatch = {
  score: number;
  reason: string;
  confidence: 'exact' | 'possible' | 'none';
};

const normalizeText = (value?: string | null) => (value ?? '')
  .normalize('NFKD')
  .toLowerCase()
  .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
  .trim()
  .normalize('NFC');

const compact = (value: string) => value.replace(/ /g, '');

const specialtyAliases: Record<string, string> = {
  'general physician': 'general-physician',
  'general practitioner': 'general-physician',
  'general practice': 'general-physician',
  'general medicine': 'general-physician',
  'family physician': 'family-medicine',
  'ortho': 'orthopedics',
  'orthopaedics': 'orthopedics',
  'orthopedic': 'orthopedics',
  'orthopaedic': 'orthopedics',
  'orthopedist': 'orthopedics',
  'orthopedic surgery': 'orthopedics',
  'orthopaedic surgery': 'orthopedics',
  'psychiatrist': 'psychiatry',
  'cardiologist': 'cardiology',
  'dermatologist': 'dermatology',
  'paediatrics': 'pediatrics',
  'pediatrician': 'pediatrics',
  'paediatrician': 'pediatrics',
  'dentist': 'dentistry',
  'gynaecology': 'gynecology',
  'gynecologist': 'gynecology',
  'gynaecologist': 'gynecology',
  'ent specialist': 'ent',
  'otolaryngology': 'ent',
  'ophthalmologist': 'ophthalmology',
};

export function canonicalDoctorSpecialty(value?: string | null) {
  const key = normalizeText(value);
  return key ? Object.hasOwn(specialtyAliases, key) ? specialtyAliases[key] : key.replace(/ /g, '-') : null;
}

const places: Record<string, string> = {
  pondicherry: 'puducherry',
  'tamil nadu': 'tamilnadu',
};

const councils: Record<string, string> = {
  tnmc: 'tamilnadu',
  'tamil nadu medical council': 'tamilnadu',
  'tamilnadu medical council': 'tamilnadu',
  'puducherry medical council': 'puducherry',
  'pondicherry medical council': 'puducherry',
};

function placeKey(value?: string | null) {
  const key = normalizeText(value);
  return key ? Object.hasOwn(places, key) ? places[key] : key : null;
}

function registrationScope(input: DoctorIdentityInput) {
  const council = normalizeText(input.registrationCouncil);
  const state = placeKey(input.registrationState);
  if (!council) return state;
  if (Object.hasOwn(councils, council)) return councils[council];
  if (council === 'medical council' || council === 'state medical council') return state;
  return placeKey(council);
}

const addressAbbreviations: Record<string, string> = {
  rd: 'road', st: 'street', ave: 'avenue', opp: 'opposite', nr: 'near',
  flr: 'floor', bldg: 'building', extn: 'extension',
};

function normalizedAddress(value?: string | null) {
  const words = normalizeText(value).split(' ').filter(Boolean);
  if (words.length < 2) return null;
  return words.map((word, index) => {
    if (word === 'st' && index === 0) return word;
    return Object.hasOwn(addressAbbreviations, word) ? addressAbbreviations[word] : word;
  }).join(' ');
}

function normalizedPhone(value?: string | null) {
  const cleaned = (value ?? '').normalize('NFKC').trim().replace(/\s*(?:ext\.?|extension|x)\s*\d+$/i, '');
  if (!/^[+\d(). -]+$/.test(cleaned)) return null;
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return null;
  // Do not infer international calling codes for numbers outside India.
  const indianMobile = /^(?:0|91|0091)?([6-9]\d{9})$/.exec(digits);
  if (indianMobile && (!cleaned.startsWith('+') || digits.length === 12)) return indianMobile[1];
  if (cleaned.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  return digits;
}

function normalizedEmail(value?: string | null) {
  const email = (value ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function identityKey(kind: string, ...parts: Array<string | null>) {
  if (parts.some((part) => !part)) return null;
  const hash = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${kind}:${hash}`;
}

const present = <T,>(values: Array<T | null>): T[] => values.filter((value): value is T => value !== null);

export function normalizeDoctorIdentity(input: DoctorIdentityInput): DoctorIdentity {
  const nameKey = normalizeText(input.fullName).replace(/^(?:(?:dr|doctor|prof|professor)(?: |$))+/, '');
  const compactNameKey = compact(nameKey);
  const registrationNumber = compact(normalizeText(input.registrationNumber));
  const registrationNumberKey = /\p{N}/u.test(registrationNumber) ? registrationNumber : null;
  const scope = registrationScope(input);
  const registrationKey = identityKey('registration', scope, registrationNumberKey);
  const phoneKey = normalizedPhone(input.mobile);
  const emailKey = normalizedEmail(input.email);
  const addressKey = normalizedAddress(input.address);
  const clinicKey = normalizeText(input.clinicName) || null;
  const cityKey = placeKey(input.city);
  const areaKey = placeKey(input.area);
  const stateKey = placeKey(input.state);
  const postalKey = compact(normalizeText(input.postalCode)) || null;
  const specialtyKey = canonicalDoctorSpecialty(input.specialty);
  const words = nameKey.split(' ');
  const surname = words.length > 1 ? words[words.length - 1] : null;
  return {
    nameKey, compactNameKey, registrationKey, registrationNumberKey, registrationScope: scope,
    phoneKey, emailKey, addressKey, clinicKey, cityKey, areaKey, stateKey, postalKey, specialtyKey,
    strongKeys: present([
      registrationKey,
      identityKey('name-phone', compactNameKey, phoneKey),
      identityKey('name-email', compactNameKey, emailKey),
      identityKey('name-clinic-address', compactNameKey, clinicKey, addressKey),
      identityKey('name-registration-number', compactNameKey, registrationNumberKey),
    ]),
    blockKeys: present([
      identityKey('name-city', compactNameKey, cityKey),
      identityKey('name-postal', compactNameKey, postalKey),
      identityKey('name-address', compactNameKey, addressKey),
      identityKey('name-clinic', compactNameKey, clinicKey),
      identityKey('clinic-surname', clinicKey, surname),
      identityKey('postal-surname', postalKey, surname),
      identityKey('city-specialty-surname', cityKey, specialtyKey, surname),
      identityKey('city-area-surname', cityKey, areaKey, surname),
    ]),
  };
}

const same = (a: string | null, b: string | null) => Boolean(a && a === b);

function oneEditApart(first: string, second: string) {
  const firstLetters = Array.from(first);
  const secondLetters = Array.from(second);
  const [a, b] = firstLetters.length <= secondLetters.length
    ? [firstLetters, secondLetters] : [secondLetters, firstLetters];
  if (a.length < 4 || b.length - a.length > 1) return false;
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  const left = a.slice(index + (a.length === b.length ? 1 : 0)).join('');
  const right = b.slice(index + 1).join('');
  return left === right;
}

function similarName(a: DoctorIdentity, b: DoctorIdentity) {
  const aWords = a.nameKey.split(' ');
  const bWords = b.nameKey.split(' ');
  if (aWords.length > 1 && aWords.length === bWords.length) {
    const shortened = aWords.some((word, index) => word !== bWords[index]);
    const sharesFullWord = aWords.some((word, index) => word.length > 1 && word === bWords[index]);
    if (shortened && sharesFullWord && aWords.every((word, index) => {
      const other = bWords[index];
      return word === other || (Math.min(word.length, other.length) === 1 && word[0] === other[0]);
    })) return true;
  }
  return oneEditApart(a.compactNameKey, b.compactNameKey);
}

const exact = (score: number, reason: string): DoctorIdentityMatch => ({ score, reason, confidence: 'exact' });
const possible = (score: number, reason: string): DoctorIdentityMatch => ({ score, reason, confidence: 'possible' });

export function scoreDoctorIdentity(a: DoctorIdentity, b: DoctorIdentity): DoctorIdentityMatch {
  if (same(a.registrationKey, b.registrationKey)) return exact(100, 'Same medical registration and council or state');

  const sameName = same(a.compactNameKey, b.compactNameKey);
  const samePhone = same(a.phoneKey, b.phoneKey);
  const sameEmail = same(a.emailKey, b.emailKey);
  const sameClinic = same(a.clinicKey, b.clinicKey);
  const sameAddress = same(a.addressKey, b.addressKey);
  const sameSpecialty = same(a.specialtyKey, b.specialtyKey);
  const sameLocality = same(a.postalKey, b.postalKey) ||
    ((!a.stateKey || !b.stateKey || a.stateKey === b.stateKey) && same(a.cityKey, b.cityKey)) ||
    (same(a.stateKey, b.stateKey) && same(a.areaKey, b.areaKey));
  const sameNumber = same(a.registrationNumberKey, b.registrationNumberKey);
  const sameScope = same(a.registrationScope, b.registrationScope);

  if (sameName && sameScope && a.registrationKey && b.registrationKey && !sameNumber) {
    return possible(90, 'Same name with conflicting medical registration numbers');
  }
  if (sameName && sameNumber && (!a.registrationScope || !b.registrationScope || sameScope)) {
    return exact(96, 'Same name and medical registration number');
  }
  if (sameName && sameEmail) return exact(94, 'Same name and email');
  if (sameName && samePhone) return exact(92, 'Same name and phone');
  if (sameName && sameClinic && sameAddress) return exact(90, 'Same name, clinic and address');
  if (sameName && sameNumber) return possible(85, 'Same name and registration number with different councils');
  if (sameName && sameLocality && sameSpecialty) return possible(82, 'Same name, area and specialty');
  if (sameName && (sameClinic || sameAddress)) return possible(78, 'Same name and clinic or address');

  const similar = similarName(a, b);
  if (similar && (samePhone || sameEmail || sameClinic || sameAddress || (sameLocality && sameSpecialty))) {
    return possible(74, 'Similar name with matching contact, practice or specialty');
  }
  if (samePhone || sameEmail) return possible(65, 'Shared phone or email with a different name');
  if (sameName && sameLocality) return possible(60, 'Same name and area');
  return { score: 0, reason: 'No reliable match', confidence: 'none' };
}
