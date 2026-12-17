import { z } from "zod";

/** Discovery ownership is separate from legal provider kind. */
export const BusinessTypeSchema = z.enum([
  "SERVICE_PROVIDER",
  "ECOMMERCE_SELLER",
]);
export type BusinessType = z.infer<typeof BusinessTypeSchema>;
export const businessDiscoveryDomain = (type: BusinessType) =>
  type === "ECOMMERCE_SELLER" ? ("SHOPS" as const) : ("NEEDS" as const);

const text = z.string().trim().max(300);
const optionalEmail = z.union([
  z.literal(""),
  z.string().trim().email().max(254),
]);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Partial inputs are intentional: draft saving must not require submission readiness. */
export const ShopApplicationDraftSchema = z
  .object({
    stage: z
      .enum(["identity", "location", "catalogue", "review"])
      .default("identity"),
    identity: z
      .object({
        name: text.default(""),
        contactPerson: text.default(""),
        mobile: z.string().trim().max(30).default(""),
        email: optionalEmail.default(""),
        description: z.string().trim().max(3000).default(""),
        categoryId: z.string().uuid().optional(),
        contactMethods: z
          .array(z.enum(["chat", "phone", "whatsapp"]))
          .max(3)
          .default(["chat"]),
      })
      .default({}),
    location: z
      .object({
        address: text.default(""),
        city: text.default(""),
        area: text.default(""),
        pincode: z.string().trim().max(12).default(""),
        latitude: z.number().finite().min(-90).max(90).optional(),
        longitude: z.number().finite().min(-180).max(180).optional(),
        pinConfirmed: z.boolean().default(false),
        openingTime: time.default("09:00"),
        closingTime: time.default("18:00"),
        workingDays: z
          .array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]))
          .max(7)
          .default(["mon", "tue", "wed", "thu", "fri", "sat"]),
        fulfilment: z
          .array(z.enum(["pickup", "local_delivery", "shipping"]))
          .max(3)
          .default(["pickup"]),
        deliveryRadiusKm: z.number().positive().max(500).optional(),
        deliveryFeePaise: z
          .number()
          .int()
          .nonnegative()
          .max(2147483647)
          .optional(),
        returnPolicy: z.string().trim().max(3000).default(""),
      })
      .default({}),
    catalogue: z
      .object({
        setup: z.enum(["add_now", "import_later", "skip"]).default("skip"),
        products: z
          .array(
            z
              .object({
                id: z.string().uuid(),
                name: z.string().trim().min(1).max(200),
                pricePaise: z
                  .number()
                  .int()
                  .positive()
                  .max(2147483647)
                  .optional(),
                inventory: z
                  .number()
                  .int()
                  .nonnegative()
                  .max(2147483647)
                  .default(0),
                enquiryOnly: z.boolean().default(false),
              })
              .strict()
          )
          .max(100)
          .default([]),
      })
      .default({}),
  })
  .strict()
  .superRefine((draft, ctx) => {
    const pin = draft.location;
    if (
      (pin.latitude == null) !== (pin.longitude == null) ||
      (pin.pinConfirmed &&
        (pin.latitude == null || pin.longitude == null || !pin.address.trim()))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["location", "pinConfirmed"],
        message: "Confirm a complete address and map pin.",
      });
    }
    if (
      new Set(draft.catalogue.products.map((product) => product.id)).size !==
      draft.catalogue.products.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["catalogue", "products"],
        message: "Each product must have a unique reference.",
      });
    }
  });
export type ShopApplicationDraft = z.infer<typeof ShopApplicationDraftSchema>;
export const SaveShopApplicationDraftRequestSchema = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    draft: ShopApplicationDraftSchema,
  })
  .strict();
