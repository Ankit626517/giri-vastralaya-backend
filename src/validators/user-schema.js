import { z } from 'zod';

const emptyObject = z.object({}).strict();
const password = z.string().min(8, 'Password must contain at least 8 characters').max(128);

const bodyMeasurements = z
  .object({
    height: z.number().positive().max(300).optional(),
    weight: z.number().positive().max(500).optional(),
    bodyType: z.string().trim().min(1).max(50).optional(),
    fitPreference: z.string().trim().min(1).max(50).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one measurement is required');

export const profileUpdateRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must contain at least 2 characters').max(100).optional(),
      phone: z.string().trim().min(7).max(20).optional(),
      avatarKey: z.string().trim().min(1).max(500).nullable().optional(),
      bodyMeasurements: bodyMeasurements.optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, 'At least one profile field is required'),
  params: emptyObject,
  query: emptyObject,
});

export const changePasswordRequestSchema = z.object({
  body: z
    .object({
      currentPassword: z.string().min(1, 'Current password is required').max(128),
      newPassword: password,
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const deleteSessionRequestSchema = z.object({
  body: emptyObject,
  params: z.object({ id: z.string().trim().min(1, 'Session ID is required') }).strict(),
  query: emptyObject,
});

export const emptyUserRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

