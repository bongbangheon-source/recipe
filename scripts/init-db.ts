import { readFile } from "node:fs/promises";
import { database } from "../lib/db.ts";

const expectedColumns = {
  id: "integer", name: "text", description: "text", minutes: "integer",
  ingredients: "text[]", normalized_ingredients: "text[]", steps: "text[]", tags: "text[]",
  n_ingredients: "integer", n_steps: "integer", difficulty_estimate: "text",
  embedding_text: "text", source_url: "text", source_dataset: "text",
  embedding_model: "text", embedding_hash: "text", embedding: "vector(1536)",
};

async function initialize() {
  let stage = "connection";
  try {
    const sql = database();
    await sql`SELECT 1 AS connected`;
    console.log("Neon connection verified.");

    stage = "schema creation";
    const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
    const statements = schema.split(";").map(statement => statement.trim()).filter(Boolean);
    await sql.transaction(statements.map(statement => sql.query(statement)));

    stage = "schema verification";
    const [extensions, columns, counts] = await sql.transaction([
      sql`SELECT extversion FROM pg_extension WHERE extname = 'vector'`,
      sql`SELECT attname, format_type(atttypid, atttypmod) AS type
          FROM pg_attribute
          WHERE attrelid = 'public.recipes'::regclass AND attnum > 0 AND NOT attisdropped`,
      sql`SELECT count(*) AS count FROM public.recipes`,
    ]);
    const actual = new Map(columns.map(column => [column.attname, column.type]));
    const mismatches = Object.entries(expectedColumns).filter(([name, type]) => actual.get(name) !== type);
    if (!extensions.length || mismatches.length) {
      console.error("Schema mismatch:", mismatches.map(([name]) => name).join(", "));
      throw new Error("Unexpected recipe schema");
    }
    console.log(`pgvector ${extensions[0].extversion} enabled.`);
    console.log(`public.recipes verified (17 expected columns, embedding vector(1536), ${counts[0].count} rows).`);
  } catch {
    console.error(`Database initialization failed during ${stage}. Check connectivity and schema permissions.`);
    process.exitCode = 1;
  }
}

void initialize();
