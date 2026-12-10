const ZEN_SYSTEMONE_URL = "https://opencode.ai/zen/v1/systemone";
const DEFAULT_MODEL = "jev-1.13-free";
const MAX_EXAMPLES_PER_LABEL = 10;
const MAX_CACHED_DECISIONS = 100;
const MAX_COUNTED_VOTES = 200;
const MAX_TAGS_PER_TWEET = 3;
const MIN_TAG_PROBABILITY = 0.08;

const {
  applyVoteToTagStats,
  computeTagAffinity,
  blendScores,
  summarizeTagStats,
} = globalThis.TagScoring;

const TOPIC_CRITERIA = {
  ai_ml: "Artificial intelligence, machine learning, LLMs, or neural networks",
  software_dev: "Software engineering, coding, architecture, or debugging",
  opensource: "Open-source projects, repositories, or community tools",
  web_dev: "Frontend, backend, browsers, or web frameworks",
  mobile_dev: "iOS, Android, or mobile app development",
  devops_cloud: "Cloud infrastructure, Docker, Kubernetes, CI/CD, or servers",
  cybersecurity: "Security, hacking, vulnerabilities, or privacy",
  data_science: "Databases, analytics, SQL, or data engineering",
  hardware_chips: "CPUs, GPUs, semiconductors, or electronics",
  robotics: "Robotics, drones, or autonomous systems",
  crypto_web3: "Cryptocurrency, Bitcoin, blockchain, DeFi, or Web3",
  fintech: "Digital payments, banking tech, or fintech",
  stocks_markets: "Stock market, trading, equities, or macroeconomics",
  startups: "Startups, founders, fundraising, or VC",
  business_strategy: "Business operations, management, or corporate news",
  marketing_growth: "Marketing, SEO, branding, or audience growth",
  ecommerce: "Online retail, marketplaces, or consumer products",
  productivity: "Workflows, tools, habits, or time management",
  career_jobs: "Hiring, layoffs, interviews, or career advice",
  remote_work: "Remote work, freelancing, or workplace culture",
  breaking_news: "Breaking news or urgent developing events",
  politics: "Government, elections, policy, or geopolitics",
  world_affairs: "International relations, diplomacy, or global conflicts",
  law_regulation: "Legal cases, courts, or tech regulation",
  science: "Physics, biology, chemistry, or scientific research",
  space: "Spaceflight, astronomy, rockets, or satellites",
  climate_energy: "Climate change, renewables, or energy",
  health_medicine: "Medicine, healthcare, biotech, or public health",
  fitness: "Exercise, nutrition, or physical wellness",
  psychology: "Mental health, cognition, or human behavior",
  education: "Learning, universities, courses, or tutorials",
  history: "Historical events, archaeology, or heritage",
  philosophy: "Philosophy, ethics, or deep thinking",
  design_ui: "UI/UX, graphic design, typography, or product design",
  art_illustration: "Visual art, illustration, or photography",
  music: "Music, artists, albums, or audio production",
  movies_tv: "Films, TV shows, streaming, or cinema",
  gaming: "Video games, esports, or game development",
  books_writing: "Books, literature, journalism, or writing",
  sports: "Sports, matches, athletes, or tournaments",
  food_cooking: "Food, recipes, restaurants, or cooking",
  travel: "Travel, destinations, aviation, or tourism",
  cars_ev: "Automobiles, electric vehicles, or transit",
  humor_memes: "Jokes, memes, satire, or funny posts",
  personal_story: "Personal updates, reflections, or life stories",
  opinion_rant: "Hot takes, debates, or strong opinions",
  thread_guide: "Educational threads, guides, or how-to breakdowns",
  announcement: "Product launches, releases, or official announcements",
  promo_ad: "Sponsored ads, promotions, or affiliate links",
  spam_scam: "Spam, clickbait, giveaways, or scams",
};

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, resolve);
  });
}

function storageSet(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, resolve);
  });
}

function scoreToVerdict(score) {
  if (score >= 0.65) return "like";
  if (score <= 0.35) return "dislike";
  return "neutral";
}

function pruneFeedback(feedbackMap) {
  const sorted = Object.values(feedbackMap).sort((a, b) =>
    (b.updated_at || "").localeCompare(a.updated_at || "")
  );
  const kept = {};
  let likeCount = 0;
  let dislikeCount = 0;

  for (const item of sorted) {
    if (item.label === "like" && likeCount < MAX_EXAMPLES_PER_LABEL) {
      kept[item.tweet_id] = item;
      likeCount += 1;
    } else if (item.label === "dislike" && dislikeCount < MAX_EXAMPLES_PER_LABEL) {
      kept[item.tweet_id] = item;
      dislikeCount += 1;
    }
  }
  return kept;
}

function pruneByUpdatedAt(map, maxEntries) {
  const entries = Object.entries(map);
  if (entries.length <= maxEntries) return map;

  entries.sort((a, b) =>
    (b[1].updated_at || "").localeCompare(a[1].updated_at || "")
  );
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function extractTagsFromTopicAnswer(topicAns) {
  const probs =
    topicAns?.probabilities && typeof topicAns.probabilities === "object"
      ? Object.entries(topicAns.probabilities)
          .filter(([, p]) => Number(p) >= MIN_TAG_PROBABILITY)
          .sort((a, b) => Number(b[1]) - Number(a[1]))
          .slice(0, MAX_TAGS_PER_TWEET)
          .map(([k]) => k)
      : [];
  const topChoice = String(topicAns?.choice || "").trim();
  return probs.length > 0 ? probs : topChoice ? [topChoice] : [];
}

function formatTweetLine(item) {
  const snippet = (item.text || "").replace(/\s+/g, " ").trim().slice(0, 280);
  const metaParts = [];
  if (item.displayName) metaParts.push(item.displayName);
  if (item.lang) metaParts.push(`lang:${item.lang}`);
  if (item.isVerified) metaParts.push("verified");
  if (item.isAd) metaParts.push("AD");
  if (item.media) metaParts.push(`media:${item.media}`);
  const itemTags = Array.isArray(item.tags) ? item.tags : item.tag ? [item.tag] : [];
  if (itemTags.length) metaParts.push(`tags:${itemTags.map((t) => `#${t}`).join(",")}`);
  if (item.metrics) metaParts.push(`metrics:(${item.metrics})`);

  const metaStr = metaParts.length ? ` [${metaParts.join(", ")}]` : "";
  return `- @${item.author || "unknown"}${metaStr}: ${snippet}`;
}

function buildJevState(candidate, likedItems, dislikedItems, tagStats) {
  const parts = [];

  const tagSummaryText = summarizeTagStats(tagStats, 6).stateText;
  if (tagSummaryText) {
    parts.push("User's Historical Tag Preferences:");
    parts.push(tagSummaryText);
    parts.push("");
  }

  if (likedItems.length > 0) {
    parts.push("Recent tweets the user LIKED:");
    for (const item of likedItems) {
      parts.push(formatTweetLine(item));
    }
  } else {
    parts.push("Recent tweets the user LIKED: (none yet)");
  }

  parts.push("");
  if (dislikedItems.length > 0) {
    parts.push("Recent tweets the user DISLIKED:");
    for (const item of dislikedItems) {
      parts.push(formatTweetLine(item));
    }
  } else {
    parts.push("Recent tweets the user DISLIKED: (none yet)");
  }

  parts.push("");
  parts.push("Candidate Tweet to evaluate:");
  parts.push(formatTweetLine(candidate));
  return parts.join("\n");
}

function getCounts(feedbackMap, decisionsMap) {
  let likes = 0;
  let dislikes = 0;
  for (const item of Object.values(feedbackMap)) {
    if (item.label === "like") likes += 1;
    else if (item.label === "dislike") dislikes += 1;
  }
  return {
    likes,
    dislikes,
    decisions: Object.keys(decisionsMap).length,
  };
}

async function callJevSystemOne(apiKey, model, state, questions) {
  const resp = await fetch(ZEN_SYSTEMONE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: model || DEFAULT_MODEL,
      state,
      questions,
    }),
  });

  const data = await resp.json();
  if (!resp.ok) {
    const detailMsg = Array.isArray(data?.detail) ? data.detail[0]?.msg : "";
    throw new Error(data?.error?.message || data?.error || detailMsg || `HTTP ${resp.status}`);
  }
  return data;
}

async function inferTagsInBackground(tweetId, payload) {
  try {
    const { apiKey, jevModel } = await storageGet({
      apiKey: "",
      jevModel: DEFAULT_MODEL,
    });
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) return;

    const state = `Tweet to classify:\n${formatTweetLine(payload)}`;
    const data = await callJevSystemOne(cleanKey, jevModel, state, {
      topic: {
        type: "choice",
        criteria: TOPIC_CRITERIA,
      },
    });
    const tags = extractTagsFromTopicAnswer(data?.answers?.topic);
    if (tags.length === 0) return;

    const { feedback, countedVotes, tagStats } = await storageGet({
      feedback: {},
      countedVotes: {},
      tagStats: {},
    });

    const currentVote = countedVotes[tweetId];
    if (!currentVote) return;

    const nextVote = {
      label: currentVote.label,
      tags,
      updated_at: new Date().toISOString(),
    };
    const nextTagStats = applyVoteToTagStats(tagStats, currentVote, nextVote);
    countedVotes[tweetId] = nextVote;
    if (feedback[tweetId]) {
      feedback[tweetId].tags = tags;
    }

    await storageSet({
      feedback,
      countedVotes: pruneByUpdatedAt(countedVotes, MAX_COUNTED_VOTES),
      tagStats: nextTagStats,
    });
  } catch (err) {
    console.warn("[Twitter Jev Addon] Background tag inference skipped:", err.message);
  }
}

async function handleGetState(limit = 15) {
  const { apiKey, feedback, decisions, tagStats } = await storageGet({
    apiKey: "",
    feedback: {},
    decisions: {},
    tagStats: {},
  });

  const sorted = Object.values(feedback).sort((a, b) =>
    (b.updated_at || "").localeCompare(a.updated_at || "")
  );

  return {
    hasApiKey: Boolean(apiKey && apiKey.trim()),
    counts: getCounts(feedback, decisions),
    recentFeedback: sorted.slice(0, limit),
    tagSummary: summarizeTagStats(tagStats, 6),
  };
}

async function handleResetTagStats() {
  await storageSet({ tagStats: {}, countedVotes: {}, decisions: {} });
  return { reset: true };
}

async function handleSaveApiKey(apiKey) {
  await storageSet({ apiKey: String(apiKey || "").trim() });
  return { saved: true };
}

async function handleSaveFeedback(payload) {
  const tweetId = String(payload?.tweet_id || "").trim();
  const label = String(payload?.label || "").trim();
  const author = String(payload?.author || "").trim();
  const text = String(payload?.text || "").trim();
  const url = String(payload?.url || "").trim();

  if (!tweetId) throw new Error("tweet_id is required");
  if (!["like", "dislike", "remove"].includes(label)) {
    throw new Error("label must be like, dislike, or remove");
  }

  const { feedback, decisions, countedVotes, tagStats } = await storageGet({
    feedback: {},
    decisions: {},
    countedVotes: {},
    tagStats: {},
  });

  const prevVote = countedVotes[tweetId] || null;
  let nextTagStats = tagStats;
  let shouldInferTags = false;

  if (label === "remove") {
    delete feedback[tweetId];
    delete countedVotes[tweetId];
    nextTagStats = applyVoteToTagStats(tagStats, prevVote, null);
  } else {
    if (!text) throw new Error("text is required");
    const existingTags =
      (Array.isArray(decisions[tweetId]?.tags) && decisions[tweetId].tags.length
        ? decisions[tweetId].tags
        : null) ||
      (Array.isArray(feedback[tweetId]?.tags) && feedback[tweetId].tags.length
        ? feedback[tweetId].tags
        : null) ||
      (Array.isArray(prevVote?.tags) && prevVote.tags.length ? prevVote.tags : []);

    const now = new Date().toISOString();
    feedback[tweetId] = {
      tweet_id: tweetId,
      author,
      displayName: String(payload?.displayName || "").trim(),
      lang: String(payload?.lang || "").trim(),
      isVerified: Boolean(payload?.isVerified),
      isAd: Boolean(payload?.isAd),
      media: String(payload?.media || "").trim(),
      metrics: String(payload?.metrics || "").trim(),
      tags: existingTags,
      text,
      url,
      label,
      updated_at: now,
    };

    const nextVote = { label, tags: existingTags, updated_at: now };
    nextTagStats = applyVoteToTagStats(tagStats, prevVote, nextVote);
    countedVotes[tweetId] = nextVote;
    shouldInferTags = existingTags.length === 0;
  }

  delete decisions[tweetId];
  const prunedFeedback = pruneFeedback(feedback);
  await storageSet({
    feedback: prunedFeedback,
    decisions,
    countedVotes: pruneByUpdatedAt(countedVotes, MAX_COUNTED_VOTES),
    tagStats: nextTagStats,
  });

  if (shouldInferTags) {
    void inferTagsInBackground(tweetId, payload);
  }

  return {
    tweet_id: tweetId,
    label,
    counts: getCounts(prunedFeedback, decisions),
  };
}

async function handleLookupTweets(tweetIds) {
  if (!Array.isArray(tweetIds)) throw new Error("tweetIds must be an array");
  const { feedback, decisions } = await storageGet({ feedback: {}, decisions: {} });
  const totalFeedback = Object.keys(feedback).length;

  const fbResult = {};
  const decResult = {};

  for (const id of tweetIds) {
    if (feedback[id]) {
      const fbTags = Array.isArray(feedback[id].tags)
        ? feedback[id].tags
        : feedback[id].tag
          ? [feedback[id].tag]
          : [];
      fbResult[id] = {
        label: feedback[id].label,
        tags: fbTags,
      };
    } else if (decisions[id] && decisions[id].feedbackCount === totalFeedback) {
      const decTags = Array.isArray(decisions[id].tags)
        ? decisions[id].tags
        : decisions[id].tag
          ? [decisions[id].tag]
          : [];
      decResult[id] = {
        noul: decisions[id].noul,
        jevNoul: decisions[id].jevNoul,
        tagAffinity: decisions[id].tagAffinity,
        verdict: decisions[id].verdict,
        tags: decTags,
      };
    }
  }

  return { feedback: fbResult, decisions: decResult };
}

async function handleDecideTweet(payload) {
  const tweetId = String(payload?.tweet_id || "").trim();
  const text = String(payload?.text || "").trim();
  const force = Boolean(payload?.force);

  if (!tweetId || !text) throw new Error("tweet_id and text are required");

  const { apiKey, jevModel, feedback, decisions, tagStats } = await storageGet({
    apiKey: "",
    jevModel: DEFAULT_MODEL,
    feedback: {},
    decisions: {},
    tagStats: {},
  });

  if (feedback[tweetId]) {
    const label = feedback[tweetId].label;
    const fbTags = Array.isArray(feedback[tweetId].tags)
      ? feedback[tweetId].tags
      : feedback[tweetId].tag
        ? [feedback[tweetId].tag]
        : [];
    return {
      tweet_id: tweetId,
      source: "user_feedback",
      verdict: label,
      noul: label === "like" ? 1.0 : 0.0,
      tags: fbTags,
    };
  }

  const totalFeedback = Object.keys(feedback).length;
  if (!force && decisions[tweetId] && decisions[tweetId].feedbackCount === totalFeedback) {
    const decTags = Array.isArray(decisions[tweetId].tags)
      ? decisions[tweetId].tags
      : decisions[tweetId].tag
        ? [decisions[tweetId].tag]
        : [];
    return {
      tweet_id: tweetId,
      source: "cache",
      verdict: decisions[tweetId].verdict,
      noul: decisions[tweetId].noul,
      jevNoul: decisions[tweetId].jevNoul,
      tagAffinity: decisions[tweetId].tagAffinity,
      tags: decTags,
    };
  }

  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) {
    throw new Error("OpenCode Zen API key not set. Open the add-on popup to add it.");
  }

  const allFeedback = Object.values(feedback).sort((a, b) =>
    (b.updated_at || "").localeCompare(a.updated_at || "")
  );
  const likedItems = allFeedback
    .filter((item) => item.label === "like")
    .slice(0, MAX_EXAMPLES_PER_LABEL);
  const dislikedItems = allFeedback
    .filter((item) => item.label === "dislike")
    .slice(0, MAX_EXAMPLES_PER_LABEL);

  const state = buildJevState(payload, likedItems, dislikedItems, tagStats);
  const data = await callJevSystemOne(cleanKey, jevModel, state, {
    should_like: {
      type: "noul",
      instructions:
        "Based on the user's historical tag preferences, recent liked/disliked tweets, and metadata, would the user like this candidate tweet?",
    },
    topic: {
      type: "choice",
      criteria: TOPIC_CRITERIA,
    },
  });

  const jevNoul = Number(data?.answers?.should_like?.noul);
  if (!Number.isFinite(jevNoul)) {
    throw new Error("Unexpected Jev response format");
  }

  const tags = extractTagsFromTopicAnswer(data?.answers?.topic);
  const tagAffinity = computeTagAffinity(tagStats, tags);
  const finalNoul = blendScores(jevNoul, tagAffinity);
  const verdict = scoreToVerdict(finalNoul);

  decisions[tweetId] = {
    noul: finalNoul,
    jevNoul,
    tagAffinity,
    verdict,
    tags,
    feedbackCount: totalFeedback,
    updated_at: new Date().toISOString(),
  };

  await storageSet({ decisions: pruneByUpdatedAt(decisions, MAX_CACHED_DECISIONS) });

  return {
    tweet_id: tweetId,
    source: data.model || jevModel || DEFAULT_MODEL,
    verdict,
    noul: finalNoul,
    jevNoul,
    tagAffinity,
    tags,
    usage: data.usage,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case "GET_STATE":
        return await handleGetState(message.limit || 15);
      case "RESET_TAG_STATS":
        return await handleResetTagStats();
      case "SAVE_API_KEY":
        return await handleSaveApiKey(message.apiKey);
      case "SAVE_FEEDBACK":
        return await handleSaveFeedback(message.payload);
      case "LOOKUP_POSTS":
      case "LOOKUP_TWEETS":
        return await handleLookupTweets(message.tweetIds);
      case "DECIDE_TWEET":
        return await handleDecideTweet(message.payload);
      default:
        throw new Error(`Unknown message type: ${message.type}`);
    }
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true;
});
