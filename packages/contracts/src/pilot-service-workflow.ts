import { z } from "zod";
import type { ServiceMode } from "./booking.js";
import type {
  FormFieldDefinition,
  ResolvedProviderFormSchema,
} from "./provider.js";

export const PilotServiceTemplateIdSchema = z.enum([
  "doctor",
  "physiotherapy",
  "electrician",
  "tuition",
]);
export type PilotServiceTemplateId = z.infer<
  typeof PilotServiceTemplateIdSchema
>;

const publicPhonePattern = /^\+?[0-9][0-9 ()-]{6,18}[0-9]$/;
const publicPhoneSchema = z
  .string()
  .trim()
  .regex(publicPhonePattern)
  .refine(
    (value) =>
      value.replace(/\D/g, "").length >= 8 &&
      value.replace(/\D/g, "").length <= 15
  );
export const PilotServiceDetailsSchema = z
  .object({
    templateId: PilotServiceTemplateIdSchema,
    version: z.literal(1),
    pricingType: z.enum(["fixed", "from", "on_request"]),
    action: z.enum(["book", "contact"]),
    facts: z.record(z.string().trim().min(1).max(500)),
    publicPhone: publicPhoneSchema.optional(),
  })
  .strict();
export type PilotServiceDetails = z.infer<typeof PilotServiceDetailsSchema>;

const categoryTemplates: Record<string, PilotServiceTemplateId> = {
  "health.doctors": "doctor",
  "health.doctors.general_physician": "doctor",
  "health.doctors.dentist": "doctor",
  "health.doctors.dermatologist": "doctor",
  "health.doctors.pediatrician": "doctor",
  "health.physiotherapist": "physiotherapy",
  "home.electrician": "electrician",
  "course.school_tuition": "tuition",
};

export function pilotTemplateIdForCategory(
  categoryId: string
): PilotServiceTemplateId | null {
  return Object.prototype.hasOwnProperty.call(categoryTemplates, categoryId)
    ? categoryTemplates[categoryId]!
    : null;
}

const modeFields: Record<ServiceMode, string> = {
  center: "atLocation",
  home: "homeVisit",
  online: "online",
};
const modes: Record<PilotServiceTemplateId, ServiceMode[]> = {
  doctor: ["center", "home", "online"],
  physiotherapy: ["center", "home"],
  electrician: ["home"],
  tuition: ["center", "online"],
};

export const pilotServiceModes = (templateId: PilotServiceTemplateId) =>
  modes[templateId];

const fact = (
  key: string,
  label: string,
  required = false
): FormFieldDefinition => ({
  key: `service.${key}`,
  label,
  required,
  type: "text",
  sectionId: "serviceDetails",
  validation: { maxLength: 500 },
});

const coverage = {
  ...fact("coverage", "Service areas", true),
  visibleWhen: { field: "services.homeVisit", equals: true },
};

const facts: Record<PilotServiceTemplateId, FormFieldDefinition[]> = {
  doctor: [
    fact("speciality", "Speciality", true),
    fact("qualification", "Qualifications", true),
    coverage,
  ],
  physiotherapy: [
    fact("focusAreas", "Physiotherapy focus areas", true),
    fact("qualification", "Qualifications", true),
    coverage,
  ],
  electrician: [
    fact("workTypes", "Electrical work offered", true),
    coverage,
    fact("visitIncludes", "What the visit includes", true),
    fact("partsExcluded", "Parts or work charged separately"),
    fact("inquiryHours", "Contact hours"),
  ],
  tuition: [
    fact("grades", "Grades or levels", true),
    fact("subjects", "Subjects taught", true),
    {
      ...fact("lessonFormat", "Lesson format", true),
      type: "dropdown",
      options: [
        { value: "individual", label: "Individual" },
        { value: "group", label: "Group" },
        { value: "both", label: "Individual and group" },
      ],
    },
    fact("feeBasis", "Fee basis (for example, per class or per month)", true),
    fact("inquiryHours", "Contact hours"),
  ],
};

export const pilotServiceFactFields = (templateId: PilotServiceTemplateId) =>
  facts[templateId];
export const pilotServiceAction = (templateId: PilotServiceTemplateId) =>
  templateId === "doctor" || templateId === "physiotherapy"
    ? "book"
    : "contact";

const priceLabels: Record<PilotServiceTemplateId, string> = {
  doctor: "Consultation fee (₹)",
  physiotherapy: "Session fee (₹)",
  electrician: "Visit charge (₹, optional)",
  tuition: "Starting fee (₹, optional)",
};
export const pilotServicePriceFieldLabel = (
  templateId: PilotServiceTemplateId
) => priceLabels[templateId];

export function parsePilotServiceDetails(
  categoryId: string,
  raw: unknown
): PilotServiceDetails | null {
  const result = PilotServiceDetailsSchema.safeParse(raw);
  if (!result.success) return null;
  const detail = result.data;
  if (
    detail.templateId !== pilotTemplateIdForCategory(categoryId) ||
    detail.action !== pilotServiceAction(detail.templateId)
  )
    return null;
  if (
    detail.action === "contact"
      ? !detail.publicPhone || detail.pricingType === "fixed"
      : detail.publicPhone || detail.pricingType !== "fixed"
  )
    return null;

  const fields = pilotServiceFactFields(detail.templateId);
  for (const [key, value] of Object.entries(detail.facts)) {
    const field = fields.find((item) => item.key === `service.${key}`);
    if (
      !field ||
      (field.options && !field.options.some((option) => option.value === value))
    )
      return null;
  }
  for (const field of fields) {
    if (
      field.required &&
      !field.visibleWhen &&
      !detail.facts[field.key.slice("service.".length)]
    )
      return null;
  }
  return detail;
}

export function matchesPilotServiceTerms(
  details: PilotServiceDetails,
  terms: {
    price: number | null;
    durationMinutes: number | null;
    modes: ServiceMode[];
  }
) {
  const { price, durationMinutes, modes: selected } = terms;
  if (
    !selected.length ||
    new Set(selected).size !== selected.length ||
    selected.some(
      (mode) => !pilotServiceModes(details.templateId).includes(mode)
    )
  )
    return false;
  if (selected.includes("home") && !details.facts.coverage) return false;
  if (
    price !== null &&
    (!Number.isInteger(price) || price < 0 || price > 2147483647)
  )
    return false;
  if (details.action === "book")
    return (
      price !== null &&
      durationMinutes !== null &&
      Number.isInteger(durationMinutes) &&
      durationMinutes >= 5 &&
      durationMinutes <= 480
    );
  return (
    durationMinutes === null &&
    details.pricingType === (price === null ? "on_request" : "from")
  );
}

export function projectPilotServiceDetails(
  categoryId: string,
  dynamicPayload: Record<string, unknown>,
  options: {
    price?: number | null;
    allowIncomplete?: boolean;
    modes?: ServiceMode[];
  } = {}
): PilotServiceDetails | null {
  const templateId = pilotTemplateIdForCategory(categoryId);
  if (!templateId) return null;
  const action = pilotServiceAction(templateId);
  const read = (key: string) => {
    const value = dynamicPayload[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const publicPhone = publicPhoneSchema.safeParse(read("service.publicPhone"));
  const detail: PilotServiceDetails = {
    templateId,
    version: 1,
    action,
    pricingType:
      action === "book"
        ? "fixed"
        : options.price == null
        ? "on_request"
        : "from",
    facts: Object.fromEntries(
      pilotServiceFactFields(templateId).flatMap((field) => {
        if (
          field.key === "service.coverage" &&
          options.modes &&
          !options.modes.includes("home")
        )
          return [];
        const value = read(field.key);
        return value ? [[field.key.slice("service.".length), value]] : [];
      })
    ),
    ...(action === "contact" && publicPhone.success
      ? { publicPhone: publicPhone.data }
      : {}),
  };
  return options.allowIncomplete
    ? detail
    : parsePilotServiceDetails(categoryId, detail);
}

export function resolvePilotServiceTemplate(
  categoryId: string,
  base: ResolvedProviderFormSchema
): ResolvedProviderFormSchema | null {
  const templateId = pilotTemplateIdForCategory(categoryId);
  if (!templateId) return null;
  const book = pilotServiceAction(templateId) === "book";
  const sectionNames = {
    doctor: "Consultation details",
    physiotherapy: "Physiotherapy sessions",
    electrician: "Electrical services",
    tuition: "Tuition details",
  };
  const venue = { field: "services.atLocation", equals: true };
  const fields = base.fields.flatMap<FormFieldDefinition>((field) => {
    if (
      ["basic", "profile", "identity", "registration"].includes(field.sectionId)
    )
      return [field];
    if (
      field.sectionId === "location" &&
      modes[templateId].includes("center") &&
      field.key !== "location.serviceRadiusKm"
    ) {
      return [
        {
          ...field,
          visibleWhen: venue,
          required: [
            "location.map",
            "location.address",
            "location.city",
            "location.pincode",
          ].includes(field.key),
        },
      ];
    }
    if (
      field.sectionId === "availability" &&
      book &&
      [
        "availability.workingDays",
        "availability.openingTime",
        "availability.closingTime",
      ].includes(field.key)
    ) {
      return [{ ...field, required: true }];
    }
    return [];
  });
  fields.unshift(
    ...modes[templateId].map(
      (mode): FormFieldDefinition => ({
        key: `services.${modeFields[mode]}`,
        type: "boolean",
        sectionId: "serviceDetails",
        label:
          mode === "center"
            ? "At my location"
            : mode === "home"
            ? "Home visits"
            : "Online",
        required: modes[templateId].length === 1,
      })
    ),
    ...facts[templateId],
    {
      key: "services.pricingStartsAt",
      type: "currency",
      sectionId: "serviceDetails",
      required: book,
      label: pilotServicePriceFieldLabel(templateId),
      validation: { min: 0, max: 2147483647 },
    }
  );
  if (book) {
    fields.push({
      key: "services.durationMinutes",
      type: "number",
      sectionId: "serviceDetails",
      label: "Duration (minutes)",
      required: true,
      validation: { min: 5, max: 480 },
    });
  }
  if (templateId === "doctor") {
    fields.push({
      key: "service.registrationNumber",
      type: "text",
      label: "Medical registration number",
      required: true,
      sectionId: "identity",
      helpText: "Private, for review.",
      validation: { maxLength: 120 },
    });
  }
  if (!book) {
    fields.push({
      key: "service.publicPhone",
      type: "phone",
      label: "Public business phone",
      required: true,
      sectionId: "serviceDetails",
      helpText: "This number will be shown to customers.",
      validation: { pattern: publicPhonePattern.source },
    });
  }
  const order = [
    "location",
    "availability",
    "basic",
    "profile",
    "identity",
    "registration",
  ];
  const sections = [
    { id: "serviceDetails", title: sectionNames[templateId], sortOrder: 0 },
    ...base.sections
      .filter((section) =>
        fields.some((field) => field.sectionId === section.id)
      )
      .map((section) => ({
        ...section,
        sortOrder: order.indexOf(section.id) + 1,
      })),
  ].sort((a, b) => a.sortOrder - b.sortOrder);
  return { categoryIds: [categoryId], sections, fields };
}

export function applyPilotServiceVisibility(
  schema: ResolvedProviderFormSchema,
  flatValues: Record<string, unknown>
): ResolvedProviderFormSchema {
  const fields = schema.fields.filter(
    (field) =>
      !field.visibleWhen?.field ||
      flatValues[field.visibleWhen.field] === field.visibleWhen.equals
  );
  const sections = schema.sections.filter((section) =>
    fields.some((field) => field.sectionId === section.id)
  );
  return { ...schema, fields, sections };
}
