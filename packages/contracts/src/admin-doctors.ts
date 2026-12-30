/** Read-only view of the practice records used by the mobile local directory. */
export type AdminDoctor = {
  id: string;
  externalKey: string;
  name: string;
  category: string;
  subcategory: string | null;
  registrationNumber: string | null;
  registrationCouncil: string | null;
  district: string;
  districtCode: string | null;
  localBody: string | null;
  ward: string | null;
  wardCode: string | null;
  searchArea: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  latitude: number | null;
  longitude: number | null;
  sourceUrl: string;
  sourceName: string;
  sourceLinks: string[];
  license: string | null;
  locationEvidence: string | null;
  observedAt: string | null;
  updatedAt: string;
  publishable: boolean;
  rating: number | null;
  reviewCount: number | null;
  ratingSourceUrl: string | null;
  ratingSourceName: string | null;
  ratingLicense: string | null;
};
export type AdminDoctorPage = {
  data: AdminDoctor[];
  total: number;
  nextOffset: number | null;
};
export type AdminDoctorOptions = {
  districts: string[];
  sources: string[];
  counts: { total: number; published: number; located: number; wardCoded: number };
};
