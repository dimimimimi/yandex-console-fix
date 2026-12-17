function parseRating(raw) {
  const t = String(raw || "").replace(/\s/g, "");
  if (!t || t === "—" || t === "-" || t === "–" || t === "−") return null;
  if (!/^\d+([.,]\d+)?$/.test(t)) return undefined;
  const n = Number(t.replace(",", "."));
  if (n >= 1000) return undefined;
  return n;
}

function stampMs(sec) {
  if (typeof sec !== "number" || !(sec > 0)) return null;
  const ms = sec > 10000000000 ? sec : sec * 1000;
  return Number.isNaN(new Date(ms).getTime()) ? null : ms;
}

function parseRuDate(text) {
  const match = String(text || "").trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day, 12, 0, 0);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return Math.floor(ms / 1000);
}

function formatPublished(sec) {
  const ms = stampMs(sec);
  if (ms === null) return null;
  return new Date(ms).toLocaleDateString("ru-RU");
}

function formatChanged(sec) {
  const ms = stampMs(sec);
  if (ms === null) return null;
  return new Date(ms).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function cmpVal(a, b, dir) {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;
  let r = 0;
  if (typeof a === "number" && typeof b === "number") r = a - b;
  else r = String(a).localeCompare(String(b), "ru");
  return dir === "asc" ? r : -r;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseRating, parseRuDate, formatPublished, formatChanged, cmpVal };
}
