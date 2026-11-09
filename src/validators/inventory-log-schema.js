import { z } from 'zod';

import { INVENTORY_LOG_REASONS } from '../models/inventory-log-model.js';

export const inventoryLogQuerySchema = z.object({
  query: z
    .object({
      sku: z.string().trim().toUpperCase().optional(),
      product: z
        .string()
        .regex(/^[0-9a-fA-F]{24}$/, 'Invalid product ID')
        .optional(),
      reason: z.enum(INVENTORY_LOG_REASONS).optional(),
      startDate: z
        .string()
        .datetime({ offset: true })
        .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
        .optional(),
      endDate: z
        .string()
        .datetime({ offset: true })
        .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
        .optional(),
      page: z
        .string()
        .regex(/^\d+$/)
        .transform(Number)
        .refine((n) => n > 0, 'Page must be greater than 0')
        .default('1'),
      limit: z
        .string()
        .regex(/^\d+$/)
        .transform(Number)
        .refine((n) => n > 0 && n <= 100, 'Limit must be between 1 and 100')
        .default('20'),
    })
    .refine(
      (data) => {
        if (data.startDate && data.endDate) {
          return new Date(data.startDate) <= new Date(data.endDate);
        }
        return true;
      },
      {
        message: 'startDate cannot be after endDate',
        path: ['startDate'],
      },
    ),
});
