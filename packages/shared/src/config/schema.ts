import { z } from 'zod';

export type ConfigSchema<TOutput> = z.ZodType<TOutput>;

export type InferConfig<TSchema extends z.ZodTypeAny> = z.infer<TSchema>;

export const parseConfig = <TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown
): InferConfig<TSchema> => schema.parse(input);

export const safeParseConfig = <TSchema extends z.ZodTypeAny>(schema: TSchema, input: unknown) =>
  schema.safeParse(input);
