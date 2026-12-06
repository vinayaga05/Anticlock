import { sql } from "drizzle-orm";
import { contentPosts } from "../db/schema.js";

/** Literal substring matching keeps %, _ and SQL-like input ordinary search text. */
export function contentPostSearchCondition(search?: string) {
  const term = search?.trim().replace(/^#+/, "").trim();
  if (!term) return undefined;
  return sql`(
    strpos(lower(${contentPosts.caption}), lower(${term})) > 0
    or exists (
      select 1 from jsonb_array_elements_text(${contentPosts.hashtags}) as tags(tag)
      where strpos(lower(tags.tag), lower(${term})) > 0
    )
  )`;
}
