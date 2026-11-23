import { z } from "zod";

// Validación de formularios del panel (la BD vuelve a validar todo en las RPC).
export const purchaseSchema = z
  .object({
    itemCode: z.string().min(1, "Elija el ítem"),
    qty: z.number().positive("La cantidad debe ser mayor a 0"),
    totalCost: z.number().positive("El costo debe ser mayor a 0"),
    supplier: z.string().trim().min(1, "Indique el proveedor"),
    pounds: z.number().positive().optional(),
  })
  .refine((v) => v.itemCode !== "POLLO-ENTERO" || (v.pounds ?? 0) > 0, {
    message: "Las libras son obligatorias para pollo entero",
    path: ["pounds"],
  });

export const cutSchema = z.object({
  chickens: z.number().int().min(1, "Al menos 1 pollo"),
  pieces: z.object({
    ALA: z.number().int().min(0),
    PIERNA: z.number().int().min(0),
    MUSLO: z.number().int().min(0),
    PECHUGA: z.number().int().min(0),
  }),
});

export const recipeSchema = z.object({
  productCode: z.string().min(1),
  lines: z
    .array(z.object({ itemCode: z.string().min(1), qty: z.number().positive() }))
    .min(1, "La receta necesita al menos una línea"),
});

export const staffSchema = z.object({
  displayName: z.string().trim().min(1, "Indique el nombre"),
  role: z.enum(["cajero", "supervisor", "socio"]),
  pin: z
    .string()
    .regex(/^\d{4}$/, "El PIN debe tener 4 dígitos")
    .optional(),
});

export const productSchema = z.object({
  categoryCode: z.enum(["CF", "CP", "PZ", "CI", "EX", "BE"]),
  name: z.string().trim().min(1, "Indique el nombre"),
  price: z.number().positive("El precio debe ser mayor a 0"),
});

export const settingSchema = z.object({
  key: z.enum(["cash_diff_threshold", "waste_threshold_pieces", "business_hours"]),
  value: z.unknown(),
});

export function primerError(r: {
  success: boolean;
  error?: { issues: Array<{ message: string }> };
}): string | null {
  return r.success ? null : (r.error?.issues[0]?.message ?? "Datos inválidos");
}
