import { applyProviderRegistrationPolicy } from '@anticlock/contracts/provider-registration';
import { randomUUID } from 'node:crypto';
import { pilotTemplateIdForCategory, resolvePilotServiceTemplate } from '@anticlock/contracts';
import type {
  FormFieldDefinition,
  FormSection,
  ProviderFormSchemaBody,
  ProviderKind,
  ProviderServiceWorkflowSnapshot,
  ResolvedProviderFormSchema,
} from '@anticlock/contracts';
import { eq, inArray, and } from 'drizzle-orm';
import { db } from '../db/client.js';
import { providerFormSchemas } from '../db/schema.js';
import {
  ALL_CATEGORY_PROVIDER_FORM_SCHEMAS,
  GLOBAL_PROVIDER_FORM_SCHEMA,
  categoryFormSchema,
  providerKindsForCategory,
} from '../seed/providerFormSchemas.js';

type SchemaReader = Pick<typeof db, 'select' | 'insert'>;

export function enabledPilotServiceCategoryIds(): string[] {
  const categories = (process.env.PROVIDER_SERVICE_WORKFLOW_CATEGORIES ?? '')
    .split(',')
    .map(id => id.trim())
    .filter(id => id && pilotTemplateIdForCategory(id));
  return [...new Set(categories)];
}

export async function pinPilotServiceWorkflow(
  categoryId: string,
  optedIn: boolean,
): Promise<ProviderServiceWorkflowSnapshot | null> {
  if (!optedIn || !enabledPilotServiceCategoryIds().includes(categoryId)) return null;
  const templateId = pilotTemplateIdForCategory(categoryId);
  if (!templateId) return null;
  const base = await resolveFormSchema('business', [categoryId]);
  const schema = resolvePilotServiceTemplate(categoryId, base);
  return schema ? { categoryId, templateId, version: 1, revision: randomUUID(), schema } : null;
}

function fieldVisible(field: FormFieldDefinition, providerKind: ProviderKind) {
  if (!field.visibleWhen?.providerKind) return true;
  return field.visibleWhen.providerKind === providerKind;
}

export function mergeFormSchemas(
  globalSchema: ProviderFormSchemaBody,
  categorySchemas: ProviderFormSchemaBody[],
  providerKind: ProviderKind,
  categoryIds: string[],
): ResolvedProviderFormSchema {
  const sectionMap = new Map<string, FormSection>();
  const fieldMap = new Map<string, FormFieldDefinition>();

  for (const section of globalSchema.sections) {
    sectionMap.set(section.id, section);
  }
  for (const field of globalSchema.fields) {
    if (fieldVisible(field, providerKind)) {
      fieldMap.set(field.key, field);
    }
  }

  for (const schema of categorySchemas) {

    for (const section of schema.sections) {
      if (!sectionMap.has(section.id)) {
        sectionMap.set(section.id, section);
      }
    }
    for (const field of schema.fields) {
      if (fieldVisible(field, providerKind)) {
        fieldMap.set(field.key, field);
      }
    }
  }

  const sections = Array.from(sectionMap.values()).sort(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  const fields = Array.from(fieldMap.values());

  return applyProviderRegistrationPolicy({ sections, fields, categoryIds });
}

export async function loadPublishedSchemas(categoryIds: string[], executor: SchemaReader = db) {
  const [globalRow] = await executor
    .select()
    .from(providerFormSchemas)
    .where(
      and(
        eq(providerFormSchemas.scope, 'global'),
        eq(providerFormSchemas.status, 'published'),
      ),
    )
    .limit(1);

  const categoryRows =
    categoryIds.length > 0
      ? await executor
          .select()
          .from(providerFormSchemas)
          .where(
            and(
              eq(providerFormSchemas.scope, 'category'),
              eq(providerFormSchemas.status, 'published'),
              inArray(providerFormSchemas.categoryId, categoryIds),
            ),
          )
      : [];

  return {
    global: globalRow
      ? ({
          scope: 'global' as const,
          providerKinds: globalRow.providerKinds as ProviderKind[],
          version: globalRow.version,
          status: globalRow.status as 'published',
          sections: globalRow.sections as FormSection[],
          fields: globalRow.fields as FormFieldDefinition[],
        } satisfies ProviderFormSchemaBody)
      : null,
    categories: categoryRows.map(row => ({
      scope: 'category' as const,
      categoryId: row.categoryId ?? undefined,
      providerKinds: row.providerKinds as ProviderKind[],
      version: row.version,
      status: row.status as 'published',
      sections: row.sections as FormSection[],
      fields: row.fields as FormFieldDefinition[],
    })) satisfies ProviderFormSchemaBody[],
  };
}

/**
 * A form must always be available for a newly provisioned environment. The
 * seed command normally creates this record, but local and first-run stacks
 * may intentionally start with RUN_SEED=false. Bootstrap only the published
 * global default in that case; admins can still replace it in the CMS.
 */
async function ensureDefaultGlobalSchema(executor: SchemaReader) {
  await executor
    .insert(providerFormSchemas)
    .values({
      scope: GLOBAL_PROVIDER_FORM_SCHEMA.scope,
      categoryId: null,
      providerKinds: GLOBAL_PROVIDER_FORM_SCHEMA.providerKinds,
      version: GLOBAL_PROVIDER_FORM_SCHEMA.version,
      status: GLOBAL_PROVIDER_FORM_SCHEMA.status,
      sections: GLOBAL_PROVIDER_FORM_SCHEMA.sections,
      fields: GLOBAL_PROVIDER_FORM_SCHEMA.fields,
    })
    .onConflictDoNothing();
}

export async function resolveFormSchema(
  providerKind: ProviderKind,
  categoryIds: string[],
  executor: SchemaReader = db,
): Promise<ResolvedProviderFormSchema> {
  let { global, categories } = await loadPublishedSchemas(categoryIds, executor);
  if (!global) {
    await ensureDefaultGlobalSchema(executor);
    ({ global, categories } = await loadPublishedSchemas(categoryIds, executor));
  }
  if (!global) {
    throw Object.assign(new Error('Global provider form schema is not configured'), {
      code: 'schema_missing',
      status: 500,
    });
  }
  if (!global.providerKinds.length) {
    throw Object.assign(new Error('Provider kind is not supported'), {
      code: 'invalid_provider_kind',
      status: 400,
    });
  }
  const present = new Set(categories.map(schema => schema.categoryId));
  const builtins = ALL_CATEGORY_PROVIDER_FORM_SCHEMAS.filter(
    schema => schema.categoryId && categoryIds.includes(schema.categoryId) && !present.has(schema.categoryId),
  );
  const merged = mergeFormSchemas(global, [...categories, ...builtins], providerKind, categoryIds);
  return applyProviderRegistrationPolicy({
    ...merged,
    fields: merged.fields.map(field => applyOnboardingRequirement(field, 'business')),
  });
}

const ALWAYS_REQUIRED = new Set([
  'profile.description',
  'availability.openingTime',
  'availability.closingTime',
]);

function applyOnboardingRequirement(field: FormFieldDefinition, providerKind: ProviderKind) {
  // Logo / cover stay optional even if an older published schema marked them required.
  if (field.key === 'profile.logo' || field.key === 'profile.coverImages') {
    return { ...field, required: false };
  }
  if (field.key === 'profile.description') {
    return {
      ...field,
      required: true,
      validation: { ...field.validation, minLength: field.validation?.minLength ?? 10 },
    };
  }
  if (ALWAYS_REQUIRED.has(field.key)) {
    return { ...field, required: true };
  }

  return field;
}

export function categoryAllowsProviderKind(categoryId: string, providerKind: ProviderKind) {
  return providerKind === 'business' || providerKindsForCategory(categoryId).includes(providerKind);
}

export function publishedCategorySchema(categoryId: string) {
  return categoryFormSchema(categoryId);
}

export function validateDynamicPayload(
  schema: ResolvedProviderFormSchema,
  dynamicPayload: Record<string, unknown>,
  commonPayload: Record<string, unknown>,
) {
  const errors: string[] = [];
  const allValues = { ...flattenPayload(commonPayload), ...dynamicPayload };

  for (const field of schema.fields) {
    if (!field.required) continue;
    const value = allValues[field.key];
    if (value === undefined || value === null || value === '') {
      errors.push(`${field.label} is required`);
    }
  }

  if (errors.length) {
    throw Object.assign(new Error(errors.join('; ')), {
      code: 'validation_error',
      status: 400,
      details: errors,
    });
  }
}

function flattenPayload(payload: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenPayload(value as Record<string, unknown>, fullKey));
    } else {
      out[fullKey] = value;
    }
  }
  return out;
}

export function mapSchemaRow(row: typeof providerFormSchemas.$inferSelect) {
  return {
    id: row.id,
    scope: row.scope as ProviderFormSchemaBody['scope'],
    categoryId: row.categoryId ?? undefined,
    providerKinds: row.providerKinds as ProviderKind[],
    version: row.version,
    status: row.status as ProviderFormSchemaBody['status'],
    sections: row.sections as FormSection[],
    fields: row.fields as FormFieldDefinition[],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
