-- Five more free "kind words" gifts: Purple Heart, Warm Hug, Little Sunflower, Good Vibes and Thinking of You. Like the
-- first four (free.thank-you .. free.proud-of-you, 20261114120300_gift_universe_catalog_seed): price 0, the
-- appreciation tag, rarity STANDARD, sent only by sendFreeGift. No coin price, no marketplace category, tier or
-- featured flag: those columns stay NULL / false, so they are never marketplace gifts (a gift without a tier is revealed
-- like a Common one). Art is drawn in code (src/components/gift-free-art.tsx).
-- Same shape and safety as every earlier catalog seed (all left untouched): fixed ids, upserts only, so re-running
-- updates in place and never duplicates, deletes or renumbers anything; every UPDATE targets one item / product.
-- src/lib/gifts-data.ts is the same rows as data (GIFT_ITEMS / GIFT_PRODUCTS); gifts-data.test.ts checks the two agree.
-- No schema change and no new enum value: every value used here already exists.

-- Items
INSERT INTO "GiftItem" ("id", "slug", "kind", "assetKey", "active", "sortOrder") VALUES
  ('gift_item_purple-heart', 'purple-heart', 'STICKER'::"GiftItemKind", 'purple-heart', true, 340),
  ('gift_item_warm-hug', 'warm-hug', 'STICKER'::"GiftItemKind", 'warm-hug', true, 350),
  ('gift_item_little-sunflower', 'little-sunflower', 'STICKER'::"GiftItemKind", 'little-sunflower', true, 360),
  ('gift_item_good-vibes', 'good-vibes', 'STICKER'::"GiftItemKind", 'good-vibes', true, 370),
  ('gift_item_thinking-of-you', 'thinking-of-you', 'STICKER'::"GiftItemKind", 'thinking-of-you', true, 380)
ON CONFLICT ("slug") DO UPDATE SET "kind" = EXCLUDED."kind", "assetKey" = EXCLUDED."assetKey", "sortOrder" = EXCLUDED."sortOrder";

-- Products (price 0: free)
INSERT INTO "GiftProduct" ("id", "sku", "isBox", "webPriceMinor", "currency", "active", "sortOrder") VALUES
  ('gift_product_free.purple-heart', 'free.purple-heart', false, 0, 'USD', true, 540),
  ('gift_product_free.warm-hug', 'free.warm-hug', false, 0, 'USD', true, 550),
  ('gift_product_free.little-sunflower', 'free.little-sunflower', false, 0, 'USD', true, 560),
  ('gift_product_free.good-vibes', 'free.good-vibes', false, 0, 'USD', true, 570),
  ('gift_product_free.thinking-of-you', 'free.thinking-of-you', false, 0, 'USD', true, 580)
ON CONFLICT ("sku") DO UPDATE SET "isBox" = EXCLUDED."isBox", "webPriceMinor" = EXCLUDED."webPriceMinor", "currency" = EXCLUDED."currency", "sortOrder" = EXCLUDED."sortOrder";

-- What each product contains
INSERT INTO "GiftProductItem" ("id", "productId", "itemId", "quantity") VALUES
  ('gift_pi_free.purple-heart_purple-heart', (SELECT "id" FROM "GiftProduct" WHERE "sku" = 'free.purple-heart'), (SELECT "id" FROM "GiftItem" WHERE "slug" = 'purple-heart'), 1),
  ('gift_pi_free.warm-hug_warm-hug', (SELECT "id" FROM "GiftProduct" WHERE "sku" = 'free.warm-hug'), (SELECT "id" FROM "GiftItem" WHERE "slug" = 'warm-hug'), 1),
  ('gift_pi_free.little-sunflower_little-sunflower', (SELECT "id" FROM "GiftProduct" WHERE "sku" = 'free.little-sunflower'), (SELECT "id" FROM "GiftItem" WHERE "slug" = 'little-sunflower'), 1),
  ('gift_pi_free.good-vibes_good-vibes', (SELECT "id" FROM "GiftProduct" WHERE "sku" = 'free.good-vibes'), (SELECT "id" FROM "GiftItem" WHERE "slug" = 'good-vibes'), 1),
  ('gift_pi_free.thinking-of-you_thinking-of-you', (SELECT "id" FROM "GiftProduct" WHERE "sku" = 'free.thinking-of-you'), (SELECT "id" FROM "GiftItem" WHERE "slug" = 'thinking-of-you'), 1)
ON CONFLICT ("productId", "itemId") DO UPDATE SET "quantity" = EXCLUDED."quantity";

-- Phase A metadata: items
UPDATE "GiftItem" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "editionSize" = NULL, "availableFrom" = NULL, "availableUntil" = NULL WHERE "slug" = 'purple-heart';
UPDATE "GiftItem" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "editionSize" = NULL, "availableFrom" = NULL, "availableUntil" = NULL WHERE "slug" = 'warm-hug';
UPDATE "GiftItem" SET "universe" = 'CELEBRATE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "editionSize" = NULL, "availableFrom" = NULL, "availableUntil" = NULL WHERE "slug" = 'little-sunflower';
UPDATE "GiftItem" SET "universe" = 'CELEBRATE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "editionSize" = NULL, "availableFrom" = NULL, "availableUntil" = NULL WHERE "slug" = 'good-vibes';
UPDATE "GiftItem" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "editionSize" = NULL, "availableFrom" = NULL, "availableUntil" = NULL WHERE "slug" = 'thinking-of-you';

-- Phase A metadata: products
UPDATE "GiftProduct" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "availableFrom" = NULL, "availableUntil" = NULL WHERE "sku" = 'free.purple-heart';
UPDATE "GiftProduct" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "availableFrom" = NULL, "availableUntil" = NULL WHERE "sku" = 'free.warm-hug';
UPDATE "GiftProduct" SET "universe" = 'CELEBRATE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "availableFrom" = NULL, "availableUntil" = NULL WHERE "sku" = 'free.little-sunflower';
UPDATE "GiftProduct" SET "universe" = 'CELEBRATE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "availableFrom" = NULL, "availableUntil" = NULL WHERE "sku" = 'free.good-vibes';
UPDATE "GiftProduct" SET "universe" = 'LOVE'::"GiftUniverse", "collection" = 'kind-words', "occasionTags" = ARRAY['appreciation']::TEXT[], "rarity" = 'STANDARD'::"GiftRarity", "availableFrom" = NULL, "availableUntil" = NULL WHERE "sku" = 'free.thinking-of-you';
