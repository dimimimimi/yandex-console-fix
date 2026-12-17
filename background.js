const CATALOGUE = "https://yandex.ru/games/api/catalogue/v2/get_games?lang=ru&draft=false";

async function fetchDates(ids, tabId) {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  const out = {};
  const total = unique.length;
  if (tabId != null) {
    chrome.tabs.sendMessage(tabId, { type: "dates-progress", done: 0, total }).catch(() => {});
  }
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const res = await fetch(CATALOGUE, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appIDs: chunk, format: "long" })
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    for (const game of data.games || []) {
      if (typeof game.firstPublished === "number" && game.firstPublished > 0) {
        out[game.appID] = game.firstPublished;
      }
    }
    if (tabId != null) {
      chrome.tabs.sendMessage(tabId, {
        type: "dates-progress",
        done: Math.min(i + chunk.length, total),
        total
      }).catch(() => {});
    }
  }
  return out;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "dates") return;
  const tabId = sender.tab && sender.tab.id;
  fetchDates(msg.ids || [], tabId)
    .then((dates) => sendResponse({ ok: true, dates }))
    .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
  return true;
});
