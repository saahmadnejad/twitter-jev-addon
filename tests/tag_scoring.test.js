const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyVoteToTagStats,
  computeTagAffinity,
  blendScores,
  summarizeTagStats,
} = require("../extension/tag_scoring.js");

test("applyVoteToTagStats increments, switches, and removes votes without double-counting", () => {
  let stats = {};

  stats = applyVoteToTagStats(stats, null, { label: "like", tags: ["ai_ml", "opensource"] });
  assert.deepEqual(stats, {
    ai_ml: { likes: 1, dislikes: 0 },
    opensource: { likes: 1, dislikes: 0 },
  });

  // Switching like -> dislike decrements likes and increments dislikes
  stats = applyVoteToTagStats(
    stats,
    { label: "like", tags: ["ai_ml", "opensource"] },
    { label: "dislike", tags: ["ai_ml", "opensource"] }
  );
  assert.deepEqual(stats, {
    ai_ml: { likes: 0, dislikes: 1 },
    opensource: { likes: 0, dislikes: 1 },
  });

  // Removing vote cleans up zero entries
  stats = applyVoteToTagStats(stats, { label: "dislike", tags: ["ai_ml", "opensource"] }, null);
  assert.deepEqual(stats, {});
});

test("computeTagAffinity requires >= 3 votes per tag and blends 70% Jev + 30% tag affinity", () => {
  const stats = {
    ai_ml: { likes: 8, dislikes: 0 }, // 9/10 = 0.9
    promo_ad: { likes: 0, dislikes: 8 }, // 1/10 = 0.1
    rare_tag: { likes: 2, dislikes: 0 }, // < 3 votes -> ignored
  };

  assert.equal(computeTagAffinity(stats, ["rare_tag"]), null);
  assert.equal(blendScores(0.6, null), 0.6);

  const aiAff = computeTagAffinity(stats, ["ai_ml", "rare_tag"]);
  assert.ok(Math.abs(aiAff - 0.9) < 1e-6);

  const mixedAff = computeTagAffinity(stats, ["ai_ml", "promo_ad"]);
  assert.ok(Math.abs(mixedAff - 0.5) < 1e-6);

  const blended = blendScores(0.6, 0.9);
  assert.ok(Math.abs(blended - 0.69) < 1e-6);
});

test("summarizeTagStats ranks top liked and disliked tags and formats Jev state summary", () => {
  const stats = {
    ai_ml: { likes: 9, dislikes: 1 },
    opensource: { likes: 5, dislikes: 0 },
    promo_ad: { likes: 0, dislikes: 7 },
    spam_scam: { likes: 1, dislikes: 4 },
  };

  const summary = summarizeTagStats(stats, 2);
  assert.deepEqual(
    summary.topLiked.map((x) => x.tag),
    ["ai_ml", "opensource"]
  );
  assert.deepEqual(
    summary.topDisliked.map((x) => x.tag),
    ["promo_ad", "spam_scam"]
  );
  assert.match(summary.stateText, /#ai_ml \(9👍\/1👎\)/);
  assert.match(summary.stateText, /#promo_ad \(0👍\/7👎\)/);

  const empty = summarizeTagStats({}, 5);
  assert.equal(empty.stateText, "");
});
