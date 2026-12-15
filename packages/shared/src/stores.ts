import { z } from 'zod';

export const StoreSchema = z.enum(['biedronka', 'lidl']);
export type Store = z.infer<typeof StoreSchema>;
