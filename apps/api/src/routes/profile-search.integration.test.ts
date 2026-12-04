import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;
process.env.STREAM_API_KEY = "";
process.env.STREAM_API_SECRET = "";
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = "";
process.env.REDIS_URL = "";

describe(
  "profile search privacy and current cards (database)",
  { skip: !database },
  () => {
    const [A, B, C, D, BUSINESS] = Array.from({ length: 5 }, () =>
      randomUUID()
    );
    const users = [A, B, C, D];
    const term = `qa_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    let app: any, db: any, schema: any, connection: any;
    const tokens: Record<string, string> = {};
    async function search(who: string, q = term, viewer = "") {
      const res = await app.request(
        `/v1/profiles/search?q=${encodeURIComponent(q)}${viewer}`,
        {
          headers: { authorization: `Bearer ${tokens[who]}` },
        }
      );
      return { status: res.status, data: (await res.json()) as any };
    }
    before(async () => {
      const { Hono } = await import("hono");
      const { profilesRoutes } = await import("./profiles.js");
      ({ db, sql: connection } = await import("../db/client.js"));
      schema = await import("../db/schema.js");
      app = new Hono();
      app.route("/v1/profiles", profilesRoutes);
      await db.insert(schema.mobileUsers).values([
        {
          id: A,
          phone: `qa-${A}`,
          displayName: `Search ${term}`,
          handle: `${term}_viewer`,
        },
        {
          id: B,
          phone: `qa-${B}`,
          displayName: "Private search profile",
          handle: term,
          isPrivate: true,
          bio: "private bio",
          avatarUrl: "https://cdn.example.com/first.jpg",
        },
        {
          id: C,
          phone: `qa-${C}`,
          displayName: `Another ${term}`,
          handle: `${term}_other`,
        },
        { id: D, phone: `qa-${D}`, displayName: term, isActive: false },
      ]);
      await db
        .insert(schema.providers)
        .values({
          id: BUSINESS,
          mobileUserId: B,
          providerKind: "business",
          name: `Business ${term}`,
          status: "active",
          publicProfile: {
            avatarUrl: "https://cdn.example.com/business.jpg",
            handle: `${term}_business`,
          },
        });
      await db
        .insert(schema.providerMemberships)
        .values({ providerId: BUSINESS, mobileUserId: B, role: "owner" });
      const { signToken } = await import("../lib/auth.js");
      for (const id of users)
        tokens[id] = await signToken({
          sub: id,
          kind: "mobile",
          email: "",
          name: "QA",
          roles: [],
        });
    });
    after(async () => {
      if (!db) return;
      await db
        .delete(schema.profileFollows)
        .where(inArray(schema.profileFollows.followerProfileId, users));
      await db
        .delete(schema.profileBlocks)
        .where(inArray(schema.profileBlocks.blockerProfileId, users));
      await db
        .delete(schema.providers)
        .where(eq(schema.providers.id, BUSINESS));
      await db
        .delete(schema.mobileUsers)
        .where(inArray(schema.mobileUsers.id, users));
      await connection.end({ timeout: 5 });
    });
    it("filters matches and an empty provider directory by profile type", async () => {
      const business = await search(A, term, "&profileType=business");
      assert.equal(business.status, 200);
      assert.deepEqual(business.data.items.map(({ id }: { id: string }) => id), [BUSINESS]);
      const personal = await search(A, term, "&profileType=personal");
      assert.equal(personal.status, 200);
      assert.ok(personal.data.items.length > 0);
      assert.ok(personal.data.items.every(({ type }: { type: string }) => type === "personal"));
      const directory = await search(A, "", "&profileType=business");
      assert.equal(directory.status, 200);
      assert.ok(directory.data.items.some(({ id }: { id: string }) => id === BUSINESS));
      assert.equal((await search(A, term, "&profileType=invalid")).status, 400);
    });
    it("requires sign-in and rejects acting as someone else’s profile", async () => {
      assert.equal(
        (await app.request("/v1/profiles/search?q=someone")).status,
        401
      );
      assert.equal(
        (
          await search(
            A,
            term,
            `&viewerProfileId=${B}&viewerProfileType=personal`
          )
        ).status,
        403
      );
    });
    it("ranks exact usernames first with or without @ and exposes only basic private profile details", async () => {
      const plain = await search(A);
      assert.equal(plain.status, 200, JSON.stringify(plain.data));
      assert.equal(plain.data.items[0].id, B);
      assert.deepEqual(
        (await search(A, `@${term.toUpperCase()}`)).data,
        plain.data
      );
      const privateCard = plain.data.items[0];
      assert.deepEqual(
        Object.keys(privateCard).sort(),
        ["id", "type", "displayName", "handle", "avatarUrl", "verified"].sort()
      );
      assert.ok(!plain.data.items.some((item: any) => item.id === D));
      assert.ok(
        plain.data.items.some(
          (item: any) => item.id === BUSINESS && item.type === "business"
        )
      );
      assert.equal((await search(A, "%")).data.items.length, 0);
    });
    it("returns changed avatar URLs on subsequent searches", async () => {
      await db
        .update(schema.mobileUsers)
        .set({ avatarUrl: "https://cdn.example.com/updated.jpg" })
        .where(eq(schema.mobileUsers.id, B));
      assert.equal(
        (await search(A)).data.items[0].avatarUrl,
        "https://cdn.example.com/updated.jpg"
      );
    });
    it("lists eligible direct contacts and group invitees from real records before limiting results", async () => {
      const matchingProfiles = [A, B, C, D, BUSINESS].map(id =>
        `&profile=${id === BUSINESS ? 'business' : 'personal'}:${id}`
      ).join('');
      const directory = async (purpose: string, q = '') => {
        const result = await search(A, q, `&purpose=${purpose}${matchingProfiles}`);
        assert.equal(result.status, 200, JSON.stringify(result.data));
        return result.data.items.map((item: { id: string }) => item.id).sort();
      };
      await db.insert(schema.profileFollows).values({
        followerProfileId: B,
        followerProfileType: 'personal',
        followedProfileId: A,
        followedProfileType: 'personal',
        status: 'accepted',
        acceptedAt: new Date(),
      });
      assert.deepEqual(await directory('direct'), [B]);
      assert.deepEqual(await directory('direct', `@${term}`), [B]);
      assert.deepEqual(await directory('group'), [B, C, BUSINESS].sort());
      await db.update(schema.mobileUsers).set({ allowFollowRequests: false }).where(eq(schema.mobileUsers.id, C));
      assert.deepEqual(await directory('group'), [B, BUSINESS].sort());
      await db.update(schema.mobileUsers).set({ allowMessages: false }).where(eq(schema.mobileUsers.id, B));
      assert.deepEqual(await directory('direct'), []);
      assert.deepEqual(await directory('group'), [BUSINESS]);
      await db.update(schema.mobileUsers).set({ allowMessages: true }).where(eq(schema.mobileUsers.id, B));
      await db.update(schema.mobileUsers).set({ allowFollowRequests: true }).where(eq(schema.mobileUsers.id, C));
      assert.equal((await search(A, '', '&purpose=direct&profile=personal:bad-id')).status, 400);
    });
    it("applies profile blocks in either direction and account blocks across the account’s business profiles", async () => {
      await db
        .insert(schema.profileBlocks)
        .values({
          blockerProfileId: C,
          blockerProfileType: "personal",
          blockedProfileId: A,
          blockedProfileType: "personal",
        });
      assert.ok(
        !(await search(A)).data.items.some((item: any) => item.id === C)
      );
      await db
        .insert(schema.mobileUserBlocks)
        .values({ blockerMobileUserId: B, blockedMobileUserId: A });
      const cards = (await search(A)).data.items;
      assert.ok(
        !cards.some((item: any) => item.id === B || item.id === BUSINESS)
      );
      const direct = (await search(A, term, '&purpose=direct')).data.items;
      const group = (await search(A, term, '&purpose=group')).data.items;
      assert.deepEqual(direct, []);
      assert.deepEqual(group, []);
    });
  }
);
