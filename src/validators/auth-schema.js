import { z } from 'zod';

const emptyObject = z.object({}).strict();

const email = z.string().trim().email('A valid email address is required').toLowerCase();
const password = z.string().min(8, 'Password must contain at least 8 characters').max(128);

export const registerRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must contain at least 2 characters').max(100),
      email,
      password,
      phone: z.string().trim().min(7).max(20).optional(),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const loginRequestSchema = z.object({
  body: z.object({ email, password }).strict(),
  params: emptyObject,
  query: emptyObject,
});

export const emptyAuthRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});
