import { database } from "../lib/db.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../lib/embeddings.ts";

try {
  const sql = database();
  const [result] = await sql`
    SELECT count(*)::integer AS recipes,
           count(*) FILTER (WHERE embedding_model = ${EMBEDDING_MODEL})::integer AS compatible,
           count(*) FILTER (WHERE vector_dims(embedding) IS DISTINCT FROM ${EMBEDDING_DIMENSIONS})::integer AS invalid_dimensions,
           has_table_privilege('public.recipes', 'SELECT') AS can_select,
           has_table_privilege('public.recipes', 'INSERT') OR
             has_table_privilege('public.recipes', 'UPDATE') OR
             has_table_privilege('public.recipes', 'DELETE') OR
             has_table_privilege('public.recipes', 'TRUNCATE') AS can_write
    FROM public.recipes
  `;
  console.log(JSON.stringify(result));
  if (result.invalid_dimensions > 0 || !result.can_select) process.exitCode = 1;
} catch {
  console.error("Neon read-only check failed. Verify connectivity, role grants and pgvector schema.");
  process.exitCode = 1;
}
