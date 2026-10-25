import { z } from 'zod';

export const healthRequestSchema = z.object({
  body: z.object({}).passthrough(),
  params: z.object({}).strict(),
  query: z.object({}).strict(),
});
