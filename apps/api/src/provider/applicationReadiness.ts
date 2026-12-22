import { applyProviderRegistrationPolicy, isBusinessRegistrationField, effectiveLocationFields, requiresBusinessLocation } from '@anticlock/contracts/provider-registration';
import {
  applyPilotServiceVisibility,
  matchesPilotServiceTerms,
  pilotServiceAction,
  pilotServiceModes,
  PilotServiceDetailsSchema,
  projectPilotServiceDetails,
  PROVIDER_FORM_FIELD_ALIASES,
  ProviderApplicationCommonPayloadSchema,
  type FormFieldDefinition,
  type ProviderApplicationMissingItem,
  type ProviderApplicationReadiness,
  type ProviderServiceWorkflowSnapshot,
  type ResolvedProviderFormSchema,
  type ServiceMode,
} from '@anticlock/contracts';
import { configuredServiceDuration, validWorkingDay } from './businessAvailability.js';

/**
 * Pure completeness check shared by GET (review screen), submit and approve.
 * It never touches the database so it can be unit tested directly.
 */
export type ReadinessInput = {
  schema: ResolvedProviderFormSchema;
  commonPayload: Record<string, unknown>;
  dynamicPayload: Record<string, unknown>;
  categoryIds: string[];
  documentFieldKeys: string[];
  hasAadhaar: boolean;
  referredBusiness?: boolean;
  workflow?: ProviderServiceWorkflowSnapshot | null;
};

const DOCUMENT_TYPES = new Set(['document', 'aadhaar']);
const COMMON_FIELD_PREFIX = /^(basic|location|profile|identity|availability|services|registration)\./;
const PILOT_COMMON_PAYLOAD = ProviderApplicationCommonPayloadSchema.innerType()
  .partial({ availability: true, location: true });

export function flattenPayload(
  payload: Record<string, unknown>,
  prefix = '',
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload ?? {})) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenPayload(value as Record<string, unknown>, fullKey));
    } else {
      out[fullKey] = value;
    }
  }
  return out;
}

function isEmpty(value: unknown) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.replace(/[,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Reads a form field's value from the flattened payload, honouring aliases. */
export function readFieldValue(
  field: Pick<FormFieldDefinition, 'key' | 'type'>,
  flat: Record<string, unknown>,
  dynamicPayload: Record<string, unknown>,
): unknown {
  if (field.type === 'location') {
    const direct = dynamicPayload[field.key] ?? flat[field.key];
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      const loc = direct as Record<string, unknown>;
      return loc;
    }
    const section = field.key.split('.')[0];
    const lat = flat[`${section}.latitude`] ?? flat[`${field.key}.latitude`];
    const lng = flat[`${section}.longitude`] ?? flat[`${field.key}.longitude`];
    return !isEmpty(lat) || !isEmpty(lng) || flat[`${section}.pinConfirmed`] === true
      ? { latitude: lat, longitude: lng, pinConfirmed: flat[`${section}.pinConfirmed`] }
      : undefined;
  }
  const alias = PROVIDER_FORM_FIELD_ALIASES[field.key];
  if (alias && !isEmpty(flat[alias])) return flat[alias];
  if (field.key in dynamicPayload) return dynamicPayload[field.key];
  return flat[field.key];
}

/** Returns an error message when a present value has the wrong shape. */
export function validateFieldValue(
  field: FormFieldDefinition,
  value: unknown,
): string | null {
  if (isEmpty(value)) return null;
  const v = field.validation ?? {};
  switch (field.type) {
    case 'location': {
      const point = value as Record<string, unknown>;
      const lat = finiteNumber(point?.latitude), lng = finiteNumber(point?.longitude);
      return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && point.pinConfirmed === true ? null : 'Confirm a pin for the business entrance before submitting';
    }
    case 'number':
    case 'currency': {
      const n = finiteNumber(value);
      if (n === null) return `${field.label} must be a number`;
      if (n < 0) return `${field.label} cannot be negative`;
      if (v.min !== undefined && n < v.min) return `${field.label} must be at least ${v.min}`;
      if (v.max !== undefined && n > v.max) return `${field.label} must be at most ${v.max}`;
      return null;
    }
    case 'text':
    case 'textarea':
      if (typeof value !== 'string') return `${field.label} must be text`;
      break;
    case 'email':
      return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
        ? null
        : `${field.label} must be a valid email`;
    case 'phone':
      return typeof value === 'string' && value.replace(/\D/g, '').length >= 8
        ? null
        : `${field.label} must be a valid phone number`;
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? null
        : `${field.label} must be a date`;
    case 'time':
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
        ? null
        : `${field.label} must be a time (HH:MM)`;
    default:
      break;
  }
  if (typeof value === 'string') {
    if (v.minLength !== undefined && value.trim().length < v.minLength) {
      return `${field.label} must be at least ${v.minLength} characters`;
    }
    if (v.maxLength !== undefined && value.length > v.maxLength) {
      return `${field.label} must be at most ${v.maxLength} characters`;
    }
    if (v.pattern) {
      try {
        if (!new RegExp(v.pattern).test(value.trim())) return `${field.label} is not valid`;
      } catch {
        /* an invalid admin-authored pattern must not block applicants */
      }
    }
  }
  return null;
}

function humanize(key: string) {
  const last = key.split('.').pop() ?? key;
  return last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, c => c.toUpperCase());
}

export function pilotOfferingTerms(
  workflow: ProviderServiceWorkflowSnapshot,
  commonPayload: Record<string, unknown>,
  dynamicPayload: Record<string, unknown>,
) {
  const services = (commonPayload.services ?? {}) as Record<string, unknown>;
  const modes: ServiceMode[] = [];
  if (services.atLocation === true) modes.push('center');
  if (services.homeVisit === true) modes.push('home');
  if (services.online === true) modes.push('online');
  const price = finiteNumber(services.pricingStartsAt);
  const durationMinutes = pilotServiceAction(workflow.templateId) === 'book'
    ? configuredServiceDuration(services.durationMinutes)
    : null;
  const details = projectPilotServiceDetails(workflow.categoryId, dynamicPayload, { price, modes });
  return { price, durationMinutes, modes, details };
}

export function computeApplicationReadiness(
  input: ReadinessInput,
): ProviderApplicationReadiness {
  const flat = flattenPayload(input.commonPayload);
  const workflow = input.workflow;
  const book = workflow && pilotServiceAction(workflow.templateId) === 'book';
  const schema = workflow
    ? applyPilotServiceVisibility(workflow.schema, flat)
    : applyProviderRegistrationPolicy(input.schema);
  const fields = workflow ? schema.fields : effectiveLocationFields(schema.fields, input.categoryIds, (input.commonPayload.services ?? {}) as Record<string, unknown>);
  const listingFields = input.referredBusiness ? fields.filter(field =>
    !DOCUMENT_TYPES.has(field.type) && field.sectionId !== 'identity' &&
    !field.key.startsWith('identity.') && !isBusinessRegistrationField(field.key),
  ) : fields;
  input = { ...input, schema: { ...schema, fields: listingFields } };
  const missing: ProviderApplicationMissingItem[] = [];
  const seen = new Set<string>();
  const push = (item: ProviderApplicationMissingItem) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    missing.push(item);
  };
  const docs = new Set(input.documentFieldKeys);
  const requiredKeys = new Set(['services.categoryIds']);

  let requiredCount = 1; // at least one service
  if (!input.categoryIds.length) {
    push({
      key: 'services.categoryIds',
      label: 'Primary service',
      sectionId: 'services',
      reason: 'services',
      message: 'Select the service you offer',
    });
  }

  for (const field of input.schema.fields) {
    if (field.required) {
      requiredCount += 1;
      requiredKeys.add(field.key);
    }
    if (DOCUMENT_TYPES.has(field.type)) {
      if (!field.required) continue;
      const present =
        field.type === 'aadhaar' || field.key === 'identity.aadhaarNumber'
          ? input.hasAadhaar
          : docs.has(field.key);
      if (!present) {
        push({
          key: field.key,
          label: field.label,
          sectionId: field.sectionId,
          reason: 'document',
          message:
            field.type === 'aadhaar'
              ? `${field.label} is required`
              : `Upload ${field.label.toLowerCase()}`,
        });
      }
      continue;
    }
    const dynamicValues = workflow && COMMON_FIELD_PREFIX.test(field.key) ? {} : input.dynamicPayload;
    const value = readFieldValue(field, flat, dynamicValues);
    if (field.required && isEmpty(value)) {
      push({
        key: field.key,
        label: field.label,
        sectionId: field.sectionId,
        reason: 'required',
        message: `${field.label} is required`,
      });
      continue;
    }
    const error = workflow && field.key === 'service.publicPhone' && !isEmpty(value)
      && !PilotServiceDetailsSchema.shape.publicPhone.safeParse(value).success
      ? 'Enter a valid public business phone number.'
      : validateFieldValue(field, value);
    if (error) {
      push({
        key: field.key,
        label: field.label,
        sectionId: field.sectionId,
        reason: 'invalid',
        message: error,
      });
    }
    if (workflow && !isEmpty(value) && field.options) {
      const allowed = new Set(field.options.map(option => option.value));
      const valid = field.type === 'dropdown'
        ? typeof value === 'string' && allowed.has(value)
        : field.type !== 'multiselect' || (Array.isArray(value) && value.every(item => typeof item === 'string' && allowed.has(item)));
      if (!valid) {
        push({ key: field.key, label: field.label, sectionId: field.sectionId, reason: 'invalid', message: `Choose a valid value for ${field.label}` });
      }
    }
  }

  if (workflow) {
    const terms = pilotOfferingTerms(workflow, input.commonPayload, input.dynamicPayload);
    const modeFields = {
      center: 'services.atLocation',
      home: 'services.homeVisit',
      online: 'services.online',
    } as const;
    const allowedModes = pilotServiceModes(workflow.templateId);
    const modeKey = modeFields[allowedModes[0]!];
    requiredKeys.add(modeKey);
    if (!terms.modes.length || terms.modes.some(mode => !allowedModes.includes(mode))) {
      push({ key: modeKey, label: 'Service mode', sectionId: 'serviceDetails', reason: terms.modes.length ? 'invalid' : 'required', message: 'Choose how customers can use this service.' });
    }
    if (terms.price !== null && !Number.isInteger(terms.price)) {
      push({ key: 'services.pricingStartsAt', label: 'Fee', sectionId: 'serviceDetails', reason: 'invalid', message: 'Enter the fee in whole rupees.' });
    }
    if (book) {
      if (flat['services.durationMinutes'] != null && terms.durationMinutes === null) {
        push({ key: 'services.durationMinutes', label: 'Duration', sectionId: 'serviceDetails', reason: 'invalid', message: 'Enter a whole number from 5 to 480 minutes.' });
      }
      const workingDays = flat['availability.workingDays'];
      if (Array.isArray(workingDays) && workingDays.some(day => typeof day !== 'string' || !validWorkingDay(day))) {
        push({ key: 'availability.workingDays', label: 'Working days', sectionId: 'availability', reason: 'invalid', message: 'Choose valid days.' });
      }
      const open = flat['availability.openingTime'], close = flat['availability.closingTime'];
      if (typeof open === 'string' && typeof close === 'string' && open && close && close <= open) {
        push({ key: 'availability.closingTime', label: 'Closing time', sectionId: 'availability', reason: 'invalid', message: 'Closing time must be after opening time.' });
      }
    }
    if (!missing.length && (!terms.details || !matchesPilotServiceTerms(terms.details, terms))) {
      push({ key: 'service.details', label: 'Service details', sectionId: 'serviceDetails', reason: 'invalid', message: 'Check the fields required for this service.' });
    }
  }

  if (!workflow && requiresBusinessLocation(input.categoryIds, (input.commonPayload.services ?? {}) as Record<string, unknown>)) {
    const location = (input.commonPayload.location ?? {}) as Record<string, unknown>;
    if (finiteNumber(location.latitude) === null || finiteNumber(location.longitude) === null || location.pinConfirmed !== true) push({ key: 'location.map', label: 'Business location', sectionId: 'location', reason: 'required', message: 'Confirm a pin for the business entrance before submitting' });
    for (const part of ['address', 'city', 'pincode']) if (isEmpty(location[part])) push({ key: `location.${part}`, label: part, sectionId: 'location', reason: 'required', message: `Business ${part} is required` });
  }

  const common: Record<string, unknown> = {
    profile: {},
    services: {},
    ...input.commonPayload,
  };
  const parsed = workflow
    ? PILOT_COMMON_PAYLOAD.safeParse({
      ...common,
      availability: book ? common.availability ?? {} : undefined,
      location: flat['services.atLocation'] === true ? common.location : undefined,
    })
    : ProviderApplicationCommonPayloadSchema.safeParse(common);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.');
      const field =
        key === 'location.latitude' || key === 'location.longitude'
          ? input.schema.fields.find(f => f.type === 'location')
          : input.schema.fields.find(f => f.key === key) ??
            input.schema.fields.find(f => PROVIDER_FORM_FIELD_ALIASES[f.key] === key);
      const fieldKey = field?.key ?? key;
      if (seen.has(fieldKey)) continue;
      const label = field?.label ?? humanize(key);
      const empty = issue.code === 'invalid_type' && issue.received === 'undefined';
      push({
        key: fieldKey,
        label,
        sectionId: field?.sectionId ?? String(issue.path[0] ?? 'basic'),
        reason: empty ? 'required' : 'invalid',
        message:
          issue.code === 'custom' && issue.message
            ? issue.message
            : empty
              ? `${label} is required`
              : `${label} is not valid`,
      });
    }
  }

  const requiredMissing = missing.filter(m => workflow ? requiredKeys.has(m.key) : m.reason !== 'invalid').length;
  if (workflow) requiredCount = requiredKeys.size;
  return {
    complete: missing.length === 0,
    requiredCount,
    completedCount: Math.max(0, requiredCount - requiredMissing),
    missing,
  };
}
