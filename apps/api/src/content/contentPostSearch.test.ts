import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { ContentPostsQuerySchema } from "@anticlock/contracts";
import { contentPostSearchCondition } from "./contentPostSearch.js";

describe("content discovery search", () => {
  it("keeps discovery and older feed requests valid without a search term", () => {
    assert.equal(ContentPostsQuerySchema.parse({ format: "clip" }).search, undefined);
    for (const search of [undefined, "", "   ", "#", "  ###  "]) {
      assert.equal(contentPostSearchCondition(search), undefined);
    }
  });

  it("accepts a trimmed term with a bounded size", () => {
    assert.equal(ContentPostsQuerySchema.parse({ format: "flash", search: "  local café  " }).search, "local café");
    assert.equal(ContentPostsQuerySchema.safeParse({ format: "clip", search: "x".repeat(81) }).success, false);
    assert.equal(ContentPostsQuerySchema.safeParse({ format: "clip", search: ["one", "two"] }).success, false);
  });

  it("matches captions and hashtags case-insensitively without treating wildcard or SQL input as syntax", () => {
    const term = "%_'; drop table content_posts; --";
    const query = new PgDialect().sqlToQuery(contentPostSearchCondition(`  ##${term} `)!);
    assert.deepEqual(query.params, [term, term]);
    assert.equal(query.sql.includes(term), false);
    assert.match(query.sql, /strpos\(lower\("content_posts"\."caption"\), lower\(\$1\)\)/);
    assert.match(query.sql, /jsonb_array_elements_text\("content_posts"\."hashtags"\)/);
    assert.match(query.sql, /strpos\(lower\(tags\.tag\), lower\(\$2\)\)/);
  });
});
