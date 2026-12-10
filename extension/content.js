(() => {
  const PROCESSED_ATTR = "data-tjev-processed";
  const DEFAULT_SETTINGS = {
    autoEvaluate: true,
    dimDislikes: false,
  };

  let settings = { ...DEFAULT_SETTINGS };
  const tweetNodes = new Map(); // tweet_id -> { article, bar, likeBtn, dislikeBtn, badge, meta }
  const decideQueue = [];
  const queuedIds = new Set();
  let activeRequests = 0;
  const MAX_CONCURRENT_DECISIONS = 2;

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error(response?.error || "Unknown extension error"));
          return;
        }
        resolve(response.data);
      });
    });
  }

  function extractTweetMeta(article) {
    const wrapperHref = article.closest("[data-href*='/status/']")?.getAttribute("data-href") || "";
    const statusLink = article.querySelector('a[href*="/status/"]');
    const href = statusLink?.getAttribute("href") || wrapperHref;
    if (!href) return null;

    const match = href.match(/\/([^/]+)\/status\/(\d+)/);
    if (!match) return null;

    const author = match[1];
    const tweetId = match[2];
    const url = `https://x.com/${author}/status/${tweetId}`;

    const textEl =
      article.querySelector('[data-testid="tweetText"]') ||
      article.querySelector('.letterforms-chirp') ||
      article.querySelector('div[dir="auto"][lang]');
    const text = (textEl ? textEl.innerText : article.innerText || "").trim();
    if (!text) return null;

    const lang = textEl?.getAttribute("lang") || "";
    const displayNameEl = article.querySelector("div.font-semibold span, [data-testid='User-Name'] span");
    const displayName = (displayNameEl?.innerText || "").trim();
    const isVerified = Boolean(article.querySelector('[aria-label="Verified account"]'));
    const isAd = Array.from(article.querySelectorAll("a")).some(
      (a) => a.textContent.trim() === "Ad"
    );

    const mediaParts = [];
    if (article.querySelector('a[href*="/photo/"], img[src*="pbs.twimg.com/media/"]')) {
      mediaParts.push("image");
    }
    if (article.querySelector('img[src*="pbs.twimg.com/card_img/"]')) {
      mediaParts.push("link_card");
    }
    if (article.querySelector('[aria-label="Cashtag attachments"]')) {
      mediaParts.push("cashtag");
    }
    const media = mediaParts.join("+");

    const groups = article.querySelectorAll('div[role="group"]');
    const lastGroup = groups.length > 0 ? groups[groups.length - 1] : null;
    const metrics = lastGroup?.getAttribute("aria-label") || "";

    return {
      tweet_id: tweetId,
      author,
      displayName,
      lang,
      isVerified,
      isAd,
      media,
      metrics,
      text,
      url,
    };
  }

  function applyFeedbackUI(entry, label) {
    entry.likeBtn.classList.toggle("tjev-active", label === "like");
    entry.dislikeBtn.classList.toggle("tjev-active", label === "dislike");
    entry.currentLabel = label || null;
  }

  function tagColorStyle(tag) {
    let hash = 0;
    for (let i = 0; i < tag.length; i += 1) {
      hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
    }
    const hue = hash % 360;
    return {
      borderColor: `hsla(${hue}, 82%, 62%, 0.55)`,
      backgroundColor: `hsla(${hue}, 82%, 62%, 0.14)`,
      color: `hsl(${hue}, 88%, 68%)`,
    };
  }

  function renderTags(tagsEl, tags) {
    tagsEl.innerHTML = "";
    const list = Array.isArray(tags) ? tags.filter(Boolean) : [];
    if (list.length === 0) {
      tagsEl.style.display = "none";
      return;
    }
    for (const tag of list) {
      const pill = document.createElement("span");
      pill.className = "tjev-tag";
      pill.textContent = `#${tag}`;
      Object.assign(pill.style, tagColorStyle(tag));
      tagsEl.appendChild(pill);
    }
    tagsEl.style.display = "inline-flex";
  }

  function applyDecisionUI(entry, decision) {
    const { badge, tagsEl, article } = entry;
    badge.classList.remove("tjev-badge-like", "tjev-badge-dislike", "tjev-badge-neutral");
    article.classList.remove("tjev-dimmed", "tjev-card-like");

    if (!decision) {
      badge.textContent = "Jev: Check";
      badge.title = "Click to evaluate this tweet with Jev";
      renderTags(tagsEl, []);
      entry.hasDecision = false;
      return;
    }

    entry.hasDecision = true;
    const tags = Array.isArray(decision.tags)
      ? decision.tags
      : decision.tag
        ? [decision.tag]
        : [];
    entry.currentTags = tags;
    renderTags(tagsEl, tags);

    const pct = Math.round((decision.noul ?? 0.5) * 100);
    if (
      decision.jevNoul !== undefined &&
      decision.tagAffinity !== null &&
      decision.tagAffinity !== undefined
    ) {
      const jevPct = Math.round(decision.jevNoul * 100);
      const tagPct = Math.round(decision.tagAffinity * 100);
      badge.title = `Jev: ${jevPct}% • Tags: ${tagPct}% → Final: ${pct}%`;
    } else {
      badge.title = "Click to re-evaluate this tweet with Jev";
    }
    if (decision.verdict === "like") {
      badge.textContent = `Jev: 👍 Like (${pct}%)`;
      badge.classList.add("tjev-badge-like");
      if (!entry.currentLabel) {
        article.classList.add("tjev-card-like");
      }
    } else if (decision.verdict === "dislike") {
      badge.textContent = `Jev: 👎 Skip (${pct}%)`;
      badge.classList.add("tjev-badge-dislike");
      if (settings.dimDislikes && !entry.currentLabel) {
        article.classList.add("tjev-dimmed");
      }
    } else {
      badge.textContent = `Jev: 🤷 Maybe (${pct}%)`;
      badge.classList.add("tjev-badge-neutral");
    }
  }

  async function onVoteClick(entry, targetLabel) {
    const nextLabel = entry.currentLabel === targetLabel ? "remove" : targetLabel;
    applyFeedbackUI(entry, nextLabel === "remove" ? null : nextLabel);

    try {
      await sendMessage({
        type: "SAVE_FEEDBACK",
        payload: {
          ...entry.meta,
          label: nextLabel,
        },
      });
      if (nextLabel === "like" || nextLabel === "dislike") {
        applyDecisionUI(entry, {
          verdict: nextLabel,
          noul: nextLabel === "like" ? 1.0 : 0.0,
          tags: entry.currentTags || [],
        });
      } else {
        applyDecisionUI(entry, null);
      }
    } catch (err) {
      entry.badge.textContent = "Jev: Error";
      entry.badge.title = err.message;
      console.warn("[Twitter Jev Addon] Failed to save feedback:", err.message);
    }
  }

  function enqueueDecision(entry, force = false) {
    const id = entry.meta.tweet_id;
    if (!force && (queuedIds.has(id) || entry.currentLabel)) return;
    queuedIds.add(id);
    decideQueue.push({ entry, force });
    pumpDecisionQueue();
  }

  function pumpDecisionQueue() {
    while (activeRequests < MAX_CONCURRENT_DECISIONS && decideQueue.length > 0) {
      const { entry, force } = decideQueue.shift();
      activeRequests += 1;
      entry.badge.textContent = "Jev: ...";

      sendMessage({
        type: "DECIDE_TWEET",
        payload: {
          ...entry.meta,
          force,
        },
      })
        .then((decision) => {
          applyDecisionUI(entry, decision);
        })
        .catch((err) => {
          const msg = err.message || "";
          if (msg.includes("API key not set")) {
            entry.badge.textContent = "Jev: No Key";
          } else if (msg.includes("Free usage limit") || msg.includes("429")) {
            entry.badge.textContent = "Jev: Rate Limit";
          } else {
            entry.badge.textContent = "Jev: Error";
          }
          entry.badge.title = msg;
        })
        .finally(() => {
          activeRequests -= 1;
          queuedIds.delete(entry.meta.tweet_id);
          pumpDecisionQueue();
        });
    }
  }

  function injectBar(article) {
    if (article.getAttribute(PROCESSED_ATTR) === "1") return null;
    const meta = extractTweetMeta(article);
    if (!meta) return null;

    const groups = article.querySelectorAll('div[role="group"]');
    const actionGroup = groups.length > 0 ? groups[groups.length - 1] : null;

    article.setAttribute(PROCESSED_ATTR, "1");

    const bar = document.createElement("div");
    bar.className = "tjev-bar";

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = "tjev-btn tjev-btn-like";
    likeBtn.textContent = "👍";
    likeBtn.title = "Save as Liked tweet in browser storage";

    const dislikeBtn = document.createElement("button");
    dislikeBtn.type = "button";
    dislikeBtn.className = "tjev-btn tjev-btn-dislike";
    dislikeBtn.textContent = "👎";
    dislikeBtn.title = "Save as Disliked tweet in browser storage";

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "tjev-badge";
    badge.textContent = "Jev: Check";
    badge.title = "Click to evaluate this tweet with Jev";

    const tagsEl = document.createElement("span");
    tagsEl.className = "tjev-tags";
    tagsEl.style.display = "none";

    bar.append(likeBtn, dislikeBtn, badge, tagsEl);
    if (actionGroup) {
      actionGroup.insertAdjacentElement("afterend", bar);
    } else {
      article.appendChild(bar);
    }

    const entry = {
      article,
      bar,
      likeBtn,
      dislikeBtn,
      badge,
      tagsEl,
      meta,
      currentLabel: null,
      hasDecision: false,
    };

    for (const btn of [likeBtn, dislikeBtn, badge]) {
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("mousedown", (e) => e.stopPropagation());
    }

    likeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onVoteClick(entry, "like");
    });

    dislikeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onVoteClick(entry, "dislike");
    });

    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      enqueueDecision(entry, true);
    });

    tweetNodes.set(meta.tweet_id, entry);
    if (intersectionObserver) {
      intersectionObserver.observe(article);
    }
    return meta.tweet_id;
  }

  function evaluateNextTwoTweets() {
    if (!settings.autoEvaluate) return;

    const candidates = [];
    const maxBottom = window.innerHeight + 900;

    for (const entry of tweetNodes.values()) {
      if (!entry.article.isConnected) continue;
      if (entry.currentLabel || entry.hasDecision || queuedIds.has(entry.meta.tweet_id)) {
        continue;
      }
      const rect = entry.article.getBoundingClientRect();
      if (rect.height === 0) continue;
      if (rect.bottom > 0 && rect.top < maxBottom) {
        candidates.push({ entry, top: rect.top });
      }
    }

    candidates.sort((a, b) => a.top - b.top);
    for (const { entry } of candidates.slice(0, 2)) {
      enqueueDecision(entry, false);
    }
  }

  async function scanTweets() {
    const articles = document.querySelectorAll(
      'article[data-testid="tweet"], div[data-href*="/status/"] > article, article'
    );
    const newIds = [];
    for (const article of articles) {
      const id = injectBar(article);
      if (id) newIds.push(id);
    }

    if (newIds.length === 0) {
      evaluateNextTwoTweets();
      return;
    }

    try {
      const lookup = await sendMessage({
        type: "LOOKUP_TWEETS",
        tweetIds: newIds,
      });

      for (const id of newIds) {
        const entry = tweetNodes.get(id);
        if (!entry) continue;

        const fbEntry = lookup.feedback?.[id] || null;
        const cachedDecision = lookup.decisions?.[id] || null;

        if (fbEntry) {
          applyFeedbackUI(entry, fbEntry.label);
          applyDecisionUI(entry, {
            verdict: fbEntry.label,
            noul: fbEntry.label === "like" ? 1.0 : 0.0,
            tags: fbEntry.tags || (fbEntry.tag ? [fbEntry.tag] : []),
          });
        } else if (cachedDecision) {
          applyDecisionUI(entry, cachedDecision);
        }
      }
    } catch (err) {
      console.warn("[Twitter Jev Addon] Lookup failed:", err.message);
    }

    evaluateNextTwoTweets();
  }

  let scrollTimer = null;
  function scheduleEvaluateNextTwo() {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(evaluateNextTwoTweets, 200);
  }

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        scheduleEvaluateNextTwo();
      }
    },
    { rootMargin: "0px 0px 900px 0px" }
  );

  window.addEventListener("scroll", scheduleEvaluateNextTwo, { passive: true });

  function loadSettings() {
    chrome.storage.local.get(DEFAULT_SETTINGS, (stored) => {
      settings = { ...DEFAULT_SETTINGS, ...stored };
      scanTweets();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.autoEvaluate) settings.autoEvaluate = Boolean(changes.autoEvaluate.newValue);
      if (changes.dimDislikes) {
        settings.dimDislikes = Boolean(changes.dimDislikes.newValue);
        for (const entry of tweetNodes.values()) {
          const isDislike = entry.badge.classList.contains("tjev-badge-dislike");
          entry.article.classList.toggle(
            "tjev-dimmed",
            settings.dimDislikes && isDislike && !entry.currentLabel
          );
        }
      }
    });
  }

  let scanTimer = null;
  const observer = new MutationObserver(() => {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(scanTweets, 250);
  });

  loadSettings();
  observer.observe(document.body, { childList: true, subtree: true });
})();
