# Twitter/X Jev Curator (Firefox Add-on)

A standalone **Firefox MV3 add-on** that lets you **Like (`👍`)** or **Dislike (`👎`)** tweets on X/Twitter, saves your recent preferences in Firefox browser storage (`storage.local`), and uses OpenCode Zen's **`jev-1.13-free`** System One decision model to predict which upcoming tweets you will like and tag them by topic.

## Features

- **Like / Dislike per tweet:** Adds `👍` and `👎` buttons to every tweet on `x.com` and `twitter.com`.
- **Bounded recent memory:** Keeps your **10 most recent likes** and **10 most recent dislikes** in `storage.local` (plus up to 100 cached Jev decisions).
- **2-tweet scroll lookahead:** As you scroll, automatically evaluates only the **next 2 unrated tweets** entering or just below the viewport.
- **Rich HTML metadata:** Sends `@author`, display name, language, verified status, ad flag, media type (`image`, `link_card`, `cashtag`), and engagement metrics alongside tweet text.
- **50 topic tags (multi-tag):** Classifies each tweet across 50 categories and displays up to **3 color-coded `#tag` pills** per tweet (used both visually and as context for future decisions).
- **Popup controls:** Manage your API key, view stored counts and recent ratings, and toggle **Auto-evaluate tweets with Jev** or **Dim predicted dislikes**.

## Security & Git Safety

- **No credentials in source files:** Your `OPENCODE_API_KEY` is entered in the add-on popup and stored only in Firefox's `storage.local` on your machine.
- Safe to commit and push to a public or private Git repository.

## Installation (Firefox)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on...** and select `extension/manifest.json`.
3. Open `https://x.com`, click the **Extensions (puzzle piece)** icon in Firefox's toolbar, and set **Twitter/X Jev Curator** to **Always Allow on x.com**.
4. Click the **Twitter/X Jev Curator** toolbar icon, paste your OpenCode Zen API key (from `https://opencode.ai/auth`), and click **Save**.
5. Refresh your `x.com` tab (`Ctrl+Shift+R`).

## Project Structure

```text
twitter-jev-addon/
├── .gitignore
├── README.md
└── extension/
    ├── manifest.json   # Firefox MV3 manifest
    ├── background.js   # storage.local + OpenCode Zen /zen/v1/systemone client
    ├── content.js      # X/Twitter DOM observer, metadata extraction, scroll lookahead
    ├── styles.css      # Button, card highlight, and tag pill styles
    ├── popup.html      # Add-on popup UI
    └── popup.js        # API key management, toggles, and recent feedback list
```
