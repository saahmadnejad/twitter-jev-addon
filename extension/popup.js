const statusPill = document.getElementById("status-pill");
const apiKeyInput = document.getElementById("api-key-input");
const saveKeyBtn = document.getElementById("save-key-btn");
const clearKeyBtn = document.getElementById("clear-key-btn");
const keyHint = document.getElementById("key-hint");
const likesCount = document.getElementById("likes-count");
const dislikesCount = document.getElementById("dislikes-count");
const decisionsCount = document.getElementById("decisions-count");
const autoEvalEl = document.getElementById("auto-eval");
const dimDislikesEl = document.getElementById("dim-dislikes");
const tagStatsEl = document.getElementById("tag-stats");
const resetTagsBtn = document.getElementById("reset-tags-btn");
const recentList = document.getElementById("recent-list");

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response || !response.ok) {
        reject(new Error(response?.error || "Error"));
        return;
      }
      resolve(response.data);
    });
  });
}

chrome.storage.local.get({ autoEvaluate: true, dimDislikes: false }, (stored) => {
  autoEvalEl.checked = Boolean(stored.autoEvaluate);
  dimDislikesEl.checked = Boolean(stored.dimDislikes);
});

autoEvalEl.addEventListener("change", () => {
  chrome.storage.local.set({ autoEvaluate: autoEvalEl.checked });
});

dimDislikesEl.addEventListener("change", () => {
  chrome.storage.local.set({ dimDislikes: dimDislikesEl.checked });
});

saveKeyBtn.addEventListener("click", async () => {
  const value = apiKeyInput.value.trim();
  if (!value) {
    keyHint.textContent = "Please paste your OpenCode Zen API key first.";
    return;
  }
  await sendMessage({ type: "SAVE_API_KEY", apiKey: value });
  apiKeyInput.value = "";
  keyHint.textContent = "API key saved to browser storage.";
  refresh();
});

clearKeyBtn.addEventListener("click", async () => {
  await sendMessage({ type: "SAVE_API_KEY", apiKey: "" });
  apiKeyInput.value = "";
  keyHint.textContent = "API key cleared.";
  refresh();
});

resetTagsBtn.addEventListener("click", async () => {
  await sendMessage({ type: "RESET_TAG_STATS" });
  refresh();
});

function renderTagSummary(tagSummary) {
  tagStatsEl.innerHTML = "";
  const liked = tagSummary?.topLiked || [];
  const disliked = tagSummary?.topDisliked || [];
  if (liked.length === 0 && disliked.length === 0) {
    tagStatsEl.textContent = "No tag stats yet. Rate tweets to build tag preferences.";
    return;
  }

  if (liked.length > 0) {
    const line = document.createElement("div");
    line.textContent = `👍 ${liked.map((e) => `#${e.tag} (${e.likes}👍/${e.dislikes}👎)`).join(", ")}`;
    tagStatsEl.appendChild(line);
  }
  if (disliked.length > 0) {
    const line = document.createElement("div");
    line.textContent = `👎 ${disliked.map((e) => `#${e.tag} (${e.likes}👍/${e.dislikes}👎)`).join(", ")}`;
    tagStatsEl.appendChild(line);
  }
}

async function refresh() {
  try {
    const state = await sendMessage({ type: "GET_STATE", limit: 15 });
    statusPill.textContent = state.hasApiKey ? "Ready" : "Key Required";
    statusPill.className = `pill ${state.hasApiKey ? "ok" : "err"}`;
    if (state.hasApiKey) {
      apiKeyInput.placeholder = "Saved (enter new key to replace)";
    } else {
      apiKeyInput.placeholder = "oc_sk_...";
    }

    likesCount.textContent = state.counts.likes;
    dislikesCount.textContent = state.counts.dislikes;
    decisionsCount.textContent = state.counts.decisions;
    renderTagSummary(state.tagSummary);

    recentList.innerHTML = "";
    if (!state.recentFeedback.length) {
      recentList.textContent = "No tweets rated yet. Click 👍 or 👎 on X/Twitter.";
      return;
    }

    for (const item of state.recentFeedback) {
      const div = document.createElement("div");
      div.className = "item";

      const head = document.createElement("div");
      head.className = "item-head";
      const itemTags = Array.isArray(item.tags) ? item.tags : item.tag ? [item.tag] : [];
      const tagPart = itemTags.length ? ` • ${itemTags.map((t) => `#${t}`).join(" ")}` : "";
      head.textContent = `@${item.author || "unknown"} • ${item.label === "like" ? "👍 Liked" : "👎 Disliked"}${tagPart}`;

      const text = document.createElement("div");
      text.className = "item-text";
      text.textContent = item.text;

      div.append(head, text);
      recentList.appendChild(div);
    }
  } catch (err) {
    statusPill.textContent = "Error";
    statusPill.className = "pill err";
    recentList.textContent = err.message;
  }
}

refresh();
