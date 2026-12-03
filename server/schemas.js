import { z } from 'zod';

export const LoginSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').max(160),
  password: z.string().min(1, 'Informe a senha.').max(200),
  turnstileToken: z.string().max(2048).optional()
});

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10, 'A nova senha deve ter no mínimo 10 caracteres.').max(200)
});

export const CategorySchema = z.object({
  name: z.string().trim().min(2, 'Nome muito curto.').max(60, 'Nome muito longo.')
});

export const ReorderSchema = z.object({
  direction: z.enum(['up', 'down'])
});

export const SizeItemSchema = z.object({
  label: z.string().trim().min(1).max(16),
  enabled: z.boolean(),
  inStock: z.boolean()
});

export const ProductSchema = z.object({
  categoryId: z.string().trim().min(1, 'Selecione uma categoria.').max(64),
  name: z.string().trim().min(2, 'Nome da peça obrigatório.').max(120),
  description: z.string().trim().max(1000).default(''),
  priceCents: z.number().int().positive('Preço deve ser maior que zero.').max(100000000),
  weightGrams: z.number().int().min(1).max(30000),
  lengthCm: z.number().int().min(1).max(105),
  widthCm: z.number().int().min(1).max(105),
  heightCm: z.number().int().min(1).max(105),
  maxQty: z.number().int().min(1).max(99).default(10),
  visible: z.boolean().default(true),
  sizes: z.array(SizeItemSchema).min(1, 'Defina ao menos um tamanho.').max(20)
});

export const SettingsSchema = z.object({
  originCep: z.string().trim().regex(/^\d{5}-?\d{3}$/, 'CEP de origem inválido.'),
  shippingEnabled: z.boolean(),
  maxItemQty: z.number().int().min(1).max(99)
});

export const ShippingCalcSchema = z.object({
  cep: z.string().trim().regex(/^\d{5}-?\d{3}$/, 'CEP inválido.'),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(64),
        quantity: z.number().int().min(1).max(99)
      })
    )
    .min(1)
    .max(50)
});

export const BackupRestoreSchema = z.object({
  version: z.literal(1),
  settings: z.array(
    z.object({
      key: z.string().min(1).max(64),
      value: z.string().max(256)
    })
  ),
  categories: z.array(
    z.object({
      id: z.string().min(1).max(64),
      name: z.string().min(1).max(60),
      slug: z.string().min(1).max(80),
      sort_order: z.number().int()
    })
  ),
  products: z.array(
    z.object({
      id: z.string().min(1).max(64),
      category_id: z.string().min(1).max(64),
      name: z.string().min(1).max(120),
      slug: z.string().min(1).max(80),
      description: z.string().max(1000),
      price_cents: z.number().int().positive(),
      weight_grams: z.number().int().min(1).max(30000),
      length_cm: z.number().int().min(1).max(105),
      width_cm: z.number().int().min(1).max(105),
      height_cm: z.number().int().min(1).max(105),
      max_qty: z.number().int().min(1).max(99),
      visible: z.number().int().min(0).max(1),
      sort_order: z.number().int()
    })
  ),
  sizes: z.array(
    z.object({
      id: z.string().min(1).max(64),
      product_id: z.string().min(1).max(64),
      label: z.string().min(1).max(16),
      enabled: z.number().int().min(0).max(1),
      in_stock: z.number().int().min(0).max(1),
      sort_order: z.number().int()
    })
  ),
  photos: z.array(
    z.object({
      id: z.string().min(1).max(64),
      product_id: z.string().min(1).max(64),
      alt_text: z.string().min(1).max(200),
      mime_type: z.literal('image/webp'),
      width: z.number().int().min(1).max(1600),
      height: z.number().int().min(1).max(1600),
      size_bytes: z.number().int().min(1).max(819200),
      data_base64: z.string().min(1),
      sort_order: z.number().int()
    })
  )
});
