import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeDoctorIdentity, scoreDoctorIdentity } from '../discovery/doctorIdentity.js';

test('registration council aliases preserve identity when contact and practice change', () => {
  const original = normalizeDoctorIdentity({
    fullName: 'Dr. A. Raj Kumar', registrationNumber: 'TN/1234', registrationCouncil: 'TNMC',
    mobile: '98765 11111', city: 'Chennai',
  });
  const imported = normalizeDoctorIdentity({
    fullName: 'A Rajkumar', registrationNumber: 'tn-1234', registrationState: 'Tamil Nadu',
    mobile: '98765 22222', city: 'Madurai',
  });
  assert.equal(original.registrationKey, imported.registrationKey);
  assert.equal(scoreDoctorIdentity(original, imported).confidence, 'exact');
});

test('shared clinic contacts cannot automatically merge different doctors', () => {
  const original = normalizeDoctorIdentity({ fullName: 'Dr. Raj Kumar', mobile: '+91 98765 43210' });
  const different = normalizeDoctorIdentity({ fullName: 'Priya Kumar', mobile: '09876543210' });
  assert.equal(original.phoneKey, different.phoneKey);
  assert.equal(scoreDoctorIdentity(original, different).confidence, 'possible');
});

test('initials and specialty aliases retrieve a review candidate without merging it', () => {
  const original = normalizeDoctorIdentity({ fullName: 'Dr R. Kumar', city: 'Pondicherry', specialty: 'Ortho' });
  const imported = normalizeDoctorIdentity({ fullName: 'Raj Kumar', city: 'Puducherry', specialty: 'Orthopaedics' });
  assert.ok(original.blockKeys.some((key) => imported.blockKeys.includes(key)));
  assert.equal(scoreDoctorIdentity(original, imported).confidence, 'possible');
});

test('addresses normalize abbreviations and Tamil names preserve vowel marks', () => {
  const original = normalizeDoctorIdentity({ fullName: 'Dr. குமார்', clinicName: 'Local Clinic', address: '12 Clinic Rd.' });
  const imported = normalizeDoctorIdentity({ fullName: 'குமார்', clinicName: 'Local Clinic', address: '12 Clinic Road' });
  assert.equal(original.nameKey, 'குமார்');
  assert.equal(scoreDoctorIdentity(original, imported).confidence, 'exact');
});
