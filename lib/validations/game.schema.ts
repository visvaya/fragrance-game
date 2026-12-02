import { z } from "zod";

export const autocompleteSchema = z.object({
  // Trimmed here, so the cache key and the database query come from one string.
  query: z.string().trim().min(1).max(100),
  sessionId: z.uuid().optional(),
});
