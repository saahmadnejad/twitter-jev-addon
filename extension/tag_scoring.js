(function (root) {
  function cloneStats(tagStats) {
    const out = {};
    if (!tagStats || typeof tagStats !== "object") return out;
    for (const [tag, entry] of Object.entries(tagStats)) {
      if (!entry || typeof entry !== "object") continue;
      out[tag] = {
        likes: Math.max(0, Number(entry.likes) || 0),
        dislikes: Math.max(0, Number(entry.dislikes) || 0),
      };
    }
    return out;
  }

  function applyDelta(stats, vote, delta) {
    if (!vote || !["like", "dislike"].includes(vote.label)) return;
    const tags = Array.isArray(vote.tags) ? [...new Set(vote.tags.filter(Boolean))] : [];
    const field = vote.label === "like" ? "likes" : "dislikes";
    for (const tag of tags) {
      if (!stats[tag]) stats[tag] = { likes: 0, dislikes: 0 };
      stats[tag][field] = Math.max(0, stats[tag][field] + delta);
      if (stats[tag].likes === 0 && stats[tag].dislikes === 0) {
        delete stats[tag];
      }
    }
  }

  function applyVoteToTagStats(tagStats, prevVote, nextVote) {
    const stats = cloneStats(tagStats);
    applyDelta(stats, prevVote, -1);
    applyDelta(stats, nextVote, 1);
    return stats;
  }

  function computeTagAffinity(tagStats, tags, minVotes = 3) {
    if (!tagStats || !Array.isArray(tags) || tags.length === 0) return null;
    const scores = [];
    for (const tag of tags) {
      const entry = tagStats[tag];
      if (!entry) continue;
      const likes = Number(entry.likes) || 0;
      const dislikes = Number(entry.dislikes) || 0;
      if (likes + dislikes < minVotes) continue;
      scores.push((likes + 1) / (likes + dislikes + 2));
    }
    if (scores.length === 0) return null;
    return scores.reduce((sum, val) => sum + val, 0) / scores.length;
  }

  function blendScores(jevNoul, tagAffinity) {
    if (tagAffinity === null || tagAffinity === undefined || !Number.isFinite(tagAffinity)) {
      return jevNoul;
    }
    return Number((0.7 * jevNoul + 0.3 * tagAffinity).toFixed(4));
  }

  function summarizeTagStats(tagStats, limit = 5) {
    if (!tagStats || typeof tagStats !== "object") {
      return { topLiked: [], topDisliked: [], stateText: "" };
    }

    const entries = Object.entries(tagStats).map(([tag, counts]) => ({
      tag,
      likes: Number(counts?.likes) || 0,
      dislikes: Number(counts?.dislikes) || 0,
    }));

    const topLiked = entries
      .filter((e) => e.likes > e.dislikes)
      .sort((a, b) => b.likes - b.dislikes - (a.likes - a.dislikes) || b.likes - a.likes)
      .slice(0, limit);

    const topDisliked = entries
      .filter((e) => e.dislikes > e.likes)
      .sort((a, b) => b.dislikes - b.likes - (a.dislikes - a.likes) || b.dislikes - a.dislikes)
      .slice(0, limit);

    const lines = [];
    if (topLiked.length > 0) {
      lines.push(
        `Top Liked Tags: ${topLiked.map((e) => `#${e.tag} (${e.likes}👍/${e.dislikes}👎)`).join(", ")}`
      );
    }
    if (topDisliked.length > 0) {
      lines.push(
        `Top Disliked Tags: ${topDisliked.map((e) => `#${e.tag} (${e.likes}👍/${e.dislikes}👎)`).join(", ")}`
      );
    }

    return {
      topLiked,
      topDisliked,
      stateText: lines.join("\n"),
    };
  }

  const api = {
    applyVoteToTagStats,
    computeTagAffinity,
    blendScores,
    summarizeTagStats,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.TagScoring = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
