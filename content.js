const STATUS_RE = /опубликован|черновик|модерац|отклонен|снято|проверк/i;
const SORT_KEY = "yg-fix-sort";

let sort = loadSort();
let dates = {};
let datesState = "idle";
let requestedKey = "";
let applying = false;
let timer = 0;

function loadSort() {
  try {
    const raw = sessionStorage.getItem(SORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.key || (parsed.dir !== "asc" && parsed.dir !== "desc")) return null;
    return parsed;
  } catch (_err) {
    return null;
  }
}

function saveSort() {
  if (!sort) sessionStorage.removeItem(SORT_KEY);
  else sessionStorage.setItem(SORT_KEY, JSON.stringify(sort));
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(run, 350);
}

function parsePx(value) {
  if (!value || !value.endsWith("px")) return null;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function luminance(color) {
  const match = String(color || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) return null;
  if (match[4] !== undefined && Number(match[4]) < 0.2) return null;
  return (Number(match[1]) * 299 + Number(match[2]) * 587 + Number(match[3]) * 114) / 1000;
}

function pageDark(anchor) {
  let node = anchor || document.body;
  for (let i = 0; node && i < 8; i += 1) {
    const tone = luminance(getComputedStyle(node).backgroundColor);
    if (tone !== null) return tone < 140;
    node = node.parentElement;
  }
  return document.body.dataset.consoleInitialTheme === "dark" || /dark/.test(document.body.className);
}

function syncTheme(anchor) {
  document.documentElement.dataset.ygTheme = pageDark(anchor) ? "dark" : "light";
}

function lightenDarkText(root) {
  if (document.documentElement.dataset.ygTheme !== "dark" || !root) return;
  const nodes = [root, ...root.querySelectorAll("a, span, p, div, td, th, button, h1, h2, h3, label")];
  nodes.forEach((node) => {
    if (node.closest("#yg-fix-bar, #yg-all")) return;
    const style = getComputedStyle(node);
    const text = luminance(style.color);
    if (text === null || text > 80) return;
    const bg = luminance(style.backgroundColor);
    if (bg !== null && bg > 160) return;
    if (node.style.color !== "rgb(242, 242, 244)") node.style.color = "#f2f2f4";
  });
}

function widen(start) {
  let changed = false;
  let node = start ? start.parentElement : null;
  const limit = window.innerWidth - 32;
  while (node && node !== document.documentElement) {
    const tag = node.tagName;
    const skip = node.id === "yg-fix-bar" || node.id === "yg-all"
      || tag === "TABLE" || tag === "THEAD" || tag === "TBODY" || tag === "TR" || tag === "TD" || tag === "TH";
    if (!skip) {
      const max = parsePx(getComputedStyle(node).maxWidth);
      if (max !== null && max >= 640 && max < limit && node.style.maxWidth !== "none") {
        node.style.setProperty("max-width", "none", "important");
        changed = true;
      }
    }
    node = node.parentElement;
  }
  return changed;
}

function findControl(re) {
  const nodes = document.querySelectorAll("button, a, [role='button'], [role='tab']");
  for (const el of nodes) {
    const text = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (re.test(text)) return el;
  }
  return null;
}

function expandLayout(extra) {
  const anchors = [];
  if (extra) anchors.push(extra);
  const more = findControl(/^Ещ[её]\s+\d+$/i);
  const addLang = findControl(/^Добавить язык$/i);
  const heading = [...document.querySelectorAll("h1, h2, h3")].find((el) => {
    return (el.innerText || "").trim() === "Страница игры";
  });
  if (more) anchors.push(more);
  if (addLang) anchors.push(addLang);
  if (heading) anchors.push(heading);
  let changed = false;
  anchors.forEach((anchor) => {
    if (widen(anchor)) changed = true;
  });
  if (changed) window.dispatchEvent(new Event("resize"));
}

function findGameRows() {
  const tableRows = [...document.querySelectorAll("tbody tr, [role='row']")].filter(isGameRow);
  if (tableRows.length >= 2) return tableRows;

  const marked = [];
  document.querySelectorAll("div, li, a").forEach((el) => {
    if (el.id === "yg-fix-bar" || el.closest("#yg-fix-bar")) return;
    if (isGameRow(el)) marked.push(el);
  });
  const set = new Set(marked);
  const smallest = marked.filter((el) => ![...el.querySelectorAll("div, li, a")].some((child) => set.has(child)));
  const groups = new Map();
  for (const el of smallest) {
    const parent = el.parentElement;
    if (!parent) continue;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(el);
  }
  let best = [];
  for (const group of groups.values()) {
    if (group.length > best.length) best = group;
  }
  return best.length >= 2 ? best : [];
}

function isHidden(el) {
  let node = el;
  while (node && node !== document.body) {
    if (getComputedStyle(node).display === "none") return true;
    node = node.parentElement;
  }
  return false;
}

function isGameRow(el) {
  if (!el || el.id === "yg-fix-bar" || el.closest("#yg-all") || isHidden(el)) return false;
  const text = el.innerText || "";
  if (text.length < 8 || text.length > 900) return false;
  return STATUS_RE.test(text) && /\b\d{5,8}\b/.test(text);
}

function rowCells(row) {
  return [...row.children].filter((el) => {
    return el.id !== "yg-fix-bar" && !el.dataset.ygDate && !el.dataset.ygCol && !el.dataset.ygChanged && !el.dataset.ygAds;
  });
}

function extractId(row, cells) {
  const opener = row.querySelector && row.querySelector("[data-qa^='game-open-']");
  if (opener) {
    const id = opener.getAttribute("data-qa").slice("game-open-".length);
    if (/^\d+$/.test(id)) return Number(id);
  }
  const text = ((cells[0] && cells[0].innerText) || (row.innerText) || "");
  const labeled = text.match(/ID\s*(\d{4,12})/i);
  if (labeled) return Number(labeled[1]);
  const match = text.match(/\b(\d{5,8})\b/);
  return match ? Number(match[1]) : null;
}

function titleFrom(text) {
  const lines = String(text || "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => !/^\d{4,8}$/.test(line) && !line.startsWith("Публикация")) || "";
}

function readRow(row) {
  const cells = rowCells(row);
  let name = "";
  let status = "";
  const ratings = [];

  if (cells.length >= 3) {
    name = titleFrom(cells[0].innerText);
    for (let i = 1; i < cells.length; i += 1) {
      const raw = cells[i].innerText.trim();
      if (!status && STATUS_RE.test(raw) && raw.length < 90) {
        status = raw.split("\n")[0].trim();
        continue;
      }
      const rating = parseRating(raw.split("\n")[0]);
      if (rating !== undefined && raw.length < 16) ratings.push(rating);
    }
  }

  if (!name || ratings.length < 1) {
    const bits = [];
    row.querySelectorAll("span, div, p, td").forEach((node) => {
      if (node.dataset.ygDate) return;
      const raw = node.innerText.trim();
      if (!raw || raw.length > 90) return;
      if ([...node.children].some((child) => (child.innerText || "").trim() === raw)) return;
      bits.push(raw);
    });
    if (!name) name = bits.map(titleFrom).find(Boolean) || titleFrom(row.innerText);
    if (!status) status = (bits.find((bit) => STATUS_RE.test(bit)) || "").split("\n")[0];
    if (ratings.length < 1) {
      bits.forEach((bit) => {
        const rating = parseRating(bit);
        if (rating !== undefined && bit.length < 16) ratings.push(rating);
      });
    }
  }

  const link = row.matches("a[href]") ? row : row.querySelector("a[href]");
  return {
    row,
    appId: extractId(row, cells),
    name,
    ru: ratings[0] === undefined ? null : ratings[0],
    world: ratings[1] === undefined ? null : ratings[1],
    status,
    href: link ? link.href : ""
  };
}

function ensureNativeColumns(rows) {
  const table = rows[0] && rows[0].closest("table");
  if (!table) return;
  table.classList.add("yg-native-extra");
  const head = table.querySelector("thead tr");
  if (!head) return;
  const sample = head.children[0];
  if (!sample) return;
  const specs = [
    { key: "id", label: "ID", place: "after-name" },
    { key: "date", label: "Публикация", place: "before-actions" },
    { key: "changed", label: "Изменение", place: "before-actions" },
    { key: "promo", label: "Продвижение", place: "before-actions" }
  ];
  specs.forEach((spec) => {
    let th = head.querySelector('[data-yg-col="' + spec.key + '"]');
    if (!th) {
      th = document.createElement(sample.tagName);
      th.dataset.ygCol = spec.key;
      th.style.cursor = "pointer";
      th.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleSort(spec.key === "id" ? "id" : spec.key);
      });
      if (spec.place === "after-name" && head.children[0]) head.children[0].after(th);
      else if (head.lastElementChild) head.lastElementChild.before(th);
      else head.appendChild(th);
    }
    if (th.textContent !== spec.label) th.textContent = spec.label;
  });
  rows.forEach((row) => {
    const first = row.children[0];
    if (!first) return;
    specs.forEach((spec) => {
      let cell = row.querySelector(':scope > [data-yg-col="' + spec.key + '"]');
      if (!cell) {
        cell = document.createElement(first.tagName);
        cell.dataset.ygCol = spec.key;
        if (spec.place === "after-name") first.after(cell);
        else if (row.lastElementChild) row.lastElementChild.before(cell);
        else row.appendChild(cell);
      }
    });
    first.querySelectorAll(":scope > .yg-date, :scope > .yg-changed, :scope > .yg-ads").forEach((node) => node.remove());
  });
}

function fillCol(row, key, text) {
  const cell = row.querySelector(':scope > [data-yg-col="' + key + '"]');
  if (!cell) return;
  if (cell.textContent !== text) cell.textContent = text;
}

function ensureDate(row, appId) {
  const published = formatPublished(dates[appId]);
  const text = datesState === "loading"
    ? "…"
    : published
      ? published
      : datesState === "error"
        ? "нет данных"
        : "—";
  fillCol(row, "date", text);
}

function allSortKey(key) {
  if (key === "ru") return "rating:ruCis";
  if (key === "world") return "rating:world";
  if (key === "name") return "title";
  return key;
}

function toggleSort(key) {
  if (allMode && allRows) {
    const mapped = allSortKey(key);
    if (allSort && allSort.key === mapped) allSort = { key: mapped, dir: allSort.dir === "desc" ? "asc" : "desc" };
    else allSort = { key: mapped, dir: key === "name" || key === "status" ? "asc" : "desc" };
    renderAll();
    return;
  }
  if (sort && sort.key === key) sort = { key, dir: sort.dir === "desc" ? "asc" : "desc" };
  else sort = { key, dir: key === "name" || key === "id" || key === "status" ? "asc" : "desc" };
  saveSort();
  run();
}

function label(key, title) {
  if (allMode && allRows && allSort && allSort.key === allSortKey(key)) {
    return title + (allSort.dir === "asc" ? " ↑" : " ↓");
  }
  if (!allMode && sort && sort.key === key) return title + (sort.dir === "asc" ? " ↑" : " ↓");
  return title;
}

function listRoot(rows) {
  return rows[0].closest("table") || rows[0].parentElement || rows[0];
}

function progressText() {
  if (loadNote) return loadNote;
  if (datesState === "loading") return "даты каталога…";
  if (datesState === "error") return "каталог не ответил";
  if (changesState === "ready" && promoState === "ready") return "данные загружены";
  if (changesState === "ready") return "изменения загружены";
  if (promoState === "ready") return "продвижение загружено";
  return "загрузка — по кнопкам справа";
}

function setLoadNote(text) {
  loadNote = text || "";
  const meta = document.getElementById("yg-fix-meta");
  if (meta) meta.textContent = progressText();
}

function ensureBar(root) {
  let bar = document.getElementById("yg-fix-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "yg-fix-bar";
    bar.addEventListener("click", (event) => {
      const load = event.target.closest("button[data-load]");
      if (load) {
        if (load.dataset.load === "changed") startLoadChanges();
        if (load.dataset.load === "promo") startLoadPromo();
        return;
      }
      const button = event.target.closest("button[data-key]");
      if (!button) return;
      toggleSort(button.dataset.key);
    });
  }
  const keys = [
    ["ru", "РФ+СНГ"],
    ["world", "Мир"],
    ["date", "Дата публикации"],
    ["changed", "Изменения"],
    ["promo", "Продвижение"],
    ["name", "Название"],
    ["status", "Статус"]
  ];
  const html = "<span>Сортировка</span>" + keys.map(([key, title]) => {
    const on = allMode && allRows
      ? allSort && allSort.key === allSortKey(key)
      : sort && sort.key === key;
    const cls = on ? " yg-on" : "";
    return "<button type='button' data-key='" + key + "' class='" + cls.trim() + "'>" + label(key, title) + "</button>";
  }).join("")
    + "<button type='button' data-load='changed'" + (changesState === "loading" ? " disabled" : "") + ">Грузить изменения</button>"
    + "<button type='button' data-load='promo'" + (promoState === "loading" ? " disabled" : "") + ">Грузить продвижение</button>"
    + "<span id='yg-fix-meta'>" + progressText() + "</span>";
  if (bar.dataset.ygHtml !== html) {
    bar.dataset.ygHtml = html;
    bar.innerHTML = html;
  }

  const parent = root.parentElement || document.body;
  if (bar.parentElement !== parent || bar.nextElementSibling !== root) {
    parent.insertBefore(bar, root);
  }
}

function bindHeader(rows) {
  const parent = rows[0].parentElement;
  if (!parent) return;
  let header = rows[0].previousElementSibling;
  if (!header || !/рейтинг/i.test(header.innerText || "")) {
    const thead = parent.closest("table") && parent.closest("table").querySelector("thead tr");
    header = thead || null;
  }
  if (!header || header.dataset.ygBound) return;
  header.dataset.ygBound = "1";
  [...header.children].forEach((cell) => {
    const text = (cell.innerText || "").toLowerCase();
    let key = null;
    if (text.includes("рф") || text.includes("снг")) key = "ru";
    else if (text.includes("мир")) key = "world";
    else if (text.includes("статус")) key = "status";
    else if (text.includes("игра") || text.includes("назван")) key = "name";
    if (!key) return;
    cell.style.cursor = "pointer";
    cell.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleSort(key);
    });
  });
}

function promoSortValue(id) {
  const key = String(id);
  if (typeof adsPrice[key] === "number") return adsPrice[key];
  const text = ads[key];
  if (!text || text === "нет" || text === "нет данных" || text === "нет доступа") return null;
  return 0;
}

function valueOf(item, key) {
  if (key === "date") return dates[item.appId] || null;
  if (key === "changed") return changed[String(item.appId)] || null;
  if (key === "promo") return promoSortValue(item.appId);
  if (key === "id") return item.appId || null;
  return item[key];
}

function applyOrder(items) {
  if (!sort) return;
  const parent = items[0].row.parentElement;
  if (!parent) return;
  const sorted = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => cmpVal(valueOf(a.item, sort.key), valueOf(b.item, sort.key), sort.dir) || a.index - b.index)
    .map((entry) => entry.item.row);
  const children = [...parent.children];
  const positions = sorted.map((row) => children.indexOf(row)).filter((index) => index >= 0);
  if (!positions.length) return;
  const current = children.filter((el) => sorted.includes(el));
  const same = current.length === sorted.length && current.every((el, index) => el === sorted[index]);
  if (same) return;
  const anchor = children[Math.max(...positions) + 1] || null;
  sorted.forEach((row) => parent.insertBefore(row, anchor));
}

function requestDates(ids) {
  const key = ids.slice().sort((a, b) => a - b).join(",");
  if (!key || key === requestedKey) return;
  requestedKey = key;
  datesState = "loading";
  setLoadNote("даты 0/" + ids.length);
  chrome.runtime.sendMessage({ type: "dates", ids }, (resp) => {
    if (chrome.runtime.lastError || !resp || !resp.ok) {
      datesState = "error";
      setLoadNote("даты: ошибка");
    } else {
      dates = Object.assign(dates, resp.dates || {});
      datesState = "ready";
      setLoadNote("даты " + Object.keys(resp.dates || {}).length + "/" + ids.length);
    }
    run();
    if (allMode && allRows) renderAll();
  });
}

let changed = {};
let ads = {};
let adsPrice = {};
let changesState = "idle";
let promoState = "idle";
let changesToken = 0;
let promoToken = 0;
let loadNote = "";

function currentGameIds() {
  const ids = [];
  if (allMode && allRows) allRows.forEach((row) => ids.push(String(row.id)));
  findGameRows().forEach((row) => {
    const id = extractId(row, rowCells(row));
    if (id) ids.push(String(id));
  });
  return [...new Set(ids.map((id) => String(id)).filter(Boolean))];
}

function startLoadChanges() {
  if (changesState === "loading") return;
  if (!gamesPage) {
    setLoadNote("обновите страницу");
    return;
  }
  const ids = currentGameIds();
  if (!ids.length) {
    setLoadNote("нет игр на экране");
    return;
  }
  changesToken += 1;
  changesState = "loading";
  ids.forEach((id) => {
    delete changed[id];
  });
  setLoadNote("изменения 0/" + ids.length);
  publishToPage("load-changes", { ids, token: changesToken });
  if (allMode && allRows) renderAll();
  else run();
}

function startLoadPromo() {
  if (promoState === "loading") return;
  if (!gamesPage) {
    setLoadNote("обновите страницу");
    return;
  }
  const ids = currentGameIds();
  if (!ids.length) {
    setLoadNote("нет игр на экране");
    return;
  }
  promoToken += 1;
  promoState = "loading";
  ids.forEach((id) => {
    delete ads[id];
    delete adsPrice[id];
  });
  setLoadNote("продвижение 0/" + ids.length);
  publishToPage("load-promo", { ids, token: promoToken });
  if (allMode && allRows) renderAll();
  else run();
}

function ensureChanged(row, appId) {
  const key = String(appId);
  if (changesState === "idle") {
    fillCol(row, "changed", "—");
    return;
  }
  const known = Object.prototype.hasOwnProperty.call(changed, key);
  const text = formatPublished(changed[key]);
  fillCol(row, "changed", text || (known ? "нет" : "…"));
}

function ensureAds(row, appId) {
  const key = String(appId);
  if (promoState === "idle") {
    fillCol(row, "promo", "—");
    return;
  }
  const known = Object.prototype.hasOwnProperty.call(ads, key);
  const text = known ? ads[key] : "";
  fillCol(row, "promo", text || (known ? "нет данных" : "…"));
}

function ensureId(row, appId) {
  fillCol(row, "id", appId ? String(appId) : "—");
}

let gamesPage = null;
let allRows = null;
let allMode = false;
let allLoading = false;
let allSort = null;
let loadToken = 0;

function publishToPage(type, extra) {
  window.postMessage({ source: "yg-fix-content", type, ...extra }, location.origin);
}

function pager() {
  return document.querySelector(".games-pagination");
}

function resultsNode() {
  const node = pager();
  let prev = node && node.previousElementSibling;
  while (prev && (prev.id === "yg-all" || prev.id === "yg-fix-bar")) prev = prev.previousElementSibling;
  return prev;
}

function setAllLabel(text, on) {
  document.querySelectorAll("#yg-all-page, .yg-page-all").forEach((button) => {
    button.textContent = text;
    button.classList.toggle("yg-on", !!on);
  });
}

function setNativePagerHidden(hidden) {
  const node = pager();
  if (!node) return;
  [...node.children].forEach((child) => {
    if (child.id === "yg-all-page") return;
    child.style.display = hidden ? "none" : "";
  });
}

function consoleGameUrl(id) {
  const path = location.pathname.replace(/\/+$/, "");
  if (!/\/games$/.test(path)) return "";
  const url = new URL(location.href);
  url.pathname = path + "/" + id;
  url.hash = "";
  return url.href;
}

function ratingColumns(rows) {
  const columns = [];
  const seen = new Set();
  rows.forEach((row) => {
    (row.ratings || []).forEach((rating) => {
      if (!rating || rating.id === undefined || seen.has(rating.id)) return;
      seen.add(rating.id);
      columns.push({ id: rating.id, label: rating.label || String(rating.id) });
    });
  });
  return columns;
}

function ratingValue(row, id) {
  const rating = (row.ratings || []).find((item) => item && item.id === id);
  if (!rating || typeof rating.value !== "number") return null;
  return rating.value;
}

function statusText(row) {
  return (row.statuses || []).map((status) => {
    if (!status) return "";
    return [status.label, status.detail].filter(Boolean).join(" ");
  }).filter(Boolean).join(", ");
}

function allValue(row, key) {
  if (key === "title") return row.title || "";
  if (key === "status") return statusText(row);
  if (key === "date") return dates[Number(row.id)] || null;
  if (key === "changed") return changed[String(row.id)] || null;
  if (key === "promo") return promoSortValue(row.id);
  if (key === "id") return Number(row.id) || null;
  if (key.startsWith("rating:")) return ratingValue(row, key.slice(7));
  return "";
}

function sortedAllRows(columns) {
  const rows = allRows.slice();
  if (!allSort) return rows;
  const key = allSort.key;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => cmpVal(allValue(a.row, key), allValue(b.row, key), allSort.dir) || a.index - b.index)
    .map((entry) => entry.row);
}

function renderAll() {
  if (!allRows || !pager()) return;
  const columns = ratingColumns(allRows);
  let table = document.getElementById("yg-all");
  if (!table) {
    table = document.createElement("table");
    table.id = "yg-all";
    pager().before(table);
    table.addEventListener("click", (event) => {
      const header = event.target.closest("th[data-key]");
      if (!header) return;
      const key = header.dataset.key;
      if (allSort && allSort.key === key) allSort = { key, dir: allSort.dir === "desc" ? "asc" : "desc" };
      else allSort = { key, dir: key === "title" || key === "id" || key === "status" ? "asc" : "desc" };
      renderAll();
    });
  }
  table.replaceChildren();
  const head = document.createElement("tr");
  const headers = [{ key: "title", label: "Игра" }, { key: "id", label: "ID" }]
    .concat(columns.map((column) => ({ key: "rating:" + column.id, label: column.label })))
    .concat([
      { key: "status", label: "Статус" },
      { key: "date", label: "Публикация" },
      { key: "changed", label: "Изменение" },
      { key: "promo", label: "Продвижение" }
    ]);
  headers.forEach((header) => {
    const cell = document.createElement("th");
    cell.dataset.key = header.key;
    const arrow = allSort && allSort.key === header.key ? (allSort.dir === "asc" ? " ↑" : " ↓") : "";
    cell.textContent = header.label + arrow;
    head.appendChild(cell);
  });
  const thead = document.createElement("thead");
  thead.appendChild(head);
  const tbody = document.createElement("tbody");
  sortedAllRows(columns).forEach((row) => {
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    name.className = "yg-game";
    if (typeof row.iconUrl === "string" && row.iconUrl.startsWith("https://")) {
      const icon = document.createElement("img");
      icon.src = row.iconUrl;
      icon.alt = "";
      icon.width = 50;
      icon.height = 50;
      name.appendChild(icon);
    }
    const href = consoleGameUrl(row.id);
    const title = document.createElement(href ? "a" : "span");
    if (href) title.href = href;
    title.textContent = row.title || "";
    name.appendChild(title);
    tr.appendChild(name);
    const idCell = document.createElement("td");
    idCell.className = "yg-id";
    idCell.textContent = String(row.id);
    tr.appendChild(idCell);
    columns.forEach((column) => {
      const cell = document.createElement("td");
      const value = ratingValue(row, column.id);
      cell.textContent = value === null ? "—" : String(value);
      tr.appendChild(cell);
    });
    const status = document.createElement("td");
    status.textContent = statusText(row) || "—";
    tr.appendChild(status);
    const published = document.createElement("td");
    published.dataset.appId = String(row.id);
    published.textContent = formatPublished(dates[Number(row.id)]) || "—";
    tr.appendChild(published);
    const change = document.createElement("td");
    const known = Object.prototype.hasOwnProperty.call(changed, String(row.id));
    change.textContent = changesState === "idle"
      ? "—"
      : (formatChanged(changed[String(row.id)]) || (known ? "нет" : "…"));
    tr.appendChild(change);
    const promo = document.createElement("td");
    promo.className = "yg-promo";
    const adsText = ads[String(row.id)];
    promo.textContent = promoState === "idle" ? "—" : (adsText || (Object.prototype.hasOwnProperty.call(ads, String(row.id)) ? "нет данных" : "…"));
    tr.appendChild(promo);
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  ensureBar(table);
  const results = resultsNode();
  if (results) results.style.display = "none";
  setNativePagerHidden(true);
  setAllLabel("Все (" + allRows.length + ")", true);
}

function clearAll() {
  allMode = false;
  allRows = null;
  const table = document.getElementById("yg-all");
  if (table) table.remove();
  const results = resultsNode();
  if (results) results.style.removeProperty("display");
  setNativePagerHidden(false);
  setAllLabel("Все", false);
}

function selectNative(size) {
  const sizer = document.querySelector("[data-qa='pagination-page-sizer']");
  if (!sizer) return;
  sizer.click();
  setTimeout(() => {
    const option = document.querySelector("[data-qa='pagination-page-sizer-option-" + size + "']");
    if (option) option.click();
  }, 150);
}

function onAllClick(event) {
  event.preventDefault();
  event.stopPropagation();
  if (allLoading) return;
  if (!gamesPage) {
    setAllLabel("Обновите страницу", false);
    return;
  }
  const total = gamesPage.totalItems;
  if (total <= 50) {
    clearAll();
    const size = total <= 10 ? 10 : total <= 25 ? 25 : 50;
    if ((gamesPage.pageSize || 10) < total) selectNative(size);
    return;
  }
  allLoading = true;
  allMode = true;
  loadToken += 1;
  setAllLabel("Загрузка…", true);
  publishToPage("load-all", { totalItems: total, token: loadToken });
}

function ensureAllControl() {
  const sample = document.querySelector("[data-qa='pagination-page-sizer-option-50']");
  if (sample && sample.parentElement && !sample.parentElement.querySelector("[data-yg-all='1']")) {
    const item = document.createElement(sample.tagName.toLowerCase() === "button" ? "button" : "div");
    item.className = sample.className + " yg-page-all";
    item.dataset.ygAll = "1";
    item.textContent = allMode ? "Все" : "Все";
    item.addEventListener("click", onAllClick);
    sample.after(item);
  }
  const node = pager();
  if (node && !node.querySelector("#yg-all-page")) {
    const button = document.createElement("button");
    button.id = "yg-all-page";
    button.type = "button";
    button.textContent = allMode && allRows ? "Все (" + allRows.length + ")" : "Все";
    if (allMode) button.classList.add("yg-on");
    button.addEventListener("click", onAllClick);
    node.appendChild(button);
  }
  if (allMode && allRows && !document.getElementById("yg-all")) renderAll();
  if (allMode) {
    const results = resultsNode();
    if (results) results.style.display = "none";
    setNativePagerHidden(true);
  }
}

function run() {
  if (applying) return;
  applying = true;
  try {
    ensureAllControl();
    if (allMode) {
      syncTheme(document.getElementById("yg-all") || document.body);
      return;
    }
    const rows = findGameRows();
    if (rows.length < 2) {
      if (!allMode) {
        const bar = document.getElementById("yg-fix-bar");
        if (bar) bar.remove();
      }
      syncTheme(document.body);
      expandLayout();
      return;
    }
    const items = rows.map(readRow);
    const root = listRoot(rows);
    syncTheme(root);
    widen(root);
    expandLayout(root);
    lightenDarkText(root);
    const ids = items.map((item) => item.appId).filter((id) => Number.isInteger(id));
    requestDates(ids);
    ensureBar(root);
    bindHeader(rows);
    ensureNativeColumns(rows);
    items.forEach((item) => {
      ensureId(item.row, item.appId);
      ensureDate(item.row, item.appId);
      ensureChanged(item.row, item.appId);
      ensureAds(item.row, item.appId);
    });
    applyOrder(items);
  } finally {
    applying = false;
  }
}

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.source !== "yg-fix") return;
  if (event.data.type === "progress") {
    const done = Number(event.data.done) || 0;
    const total = Number(event.data.total) || 0;
    if (event.data.job === "changes" && event.data.token === changesToken) {
      setLoadNote("изменения " + done + "/" + total);
    }
    if (event.data.job === "promo" && event.data.token === promoToken) {
      setLoadNote("продвижение " + done + "/" + total);
    }
    if (event.data.job === "all" && event.data.token === loadToken) {
      setAllLabel("Загрузка " + done + "/" + total, true);
      setLoadNote("все игры " + done + "/" + total);
    }
  }
  if (event.data.type === "changes") {
    if (event.data.token !== changesToken) return;
    const asked = (event.data.ids || []).map((id) => String(id));
    const parsed = {};
    Object.entries(event.data.map || {}).forEach(([id, value]) => {
      const sec = typeof value === "number" ? value : parseRuDate(value);
      if (sec) parsed[id] = sec;
    });
    asked.forEach((id) => {
      if (!Object.prototype.hasOwnProperty.call(parsed, id)) changed[id] = null;
    });
    changed = Object.assign(changed, parsed);
    changesState = "ready";
    const got = Object.keys(parsed).length;
    setLoadNote(event.data.error
      ? "изменения " + got + "/" + asked.length + ": " + event.data.error
      : "изменения " + got + "/" + asked.length);
    if (allMode && allRows) renderAll();
    else run();
  }
  if (event.data.type === "promo") {
    if (event.data.token !== promoToken) return;
    const asked = (event.data.ids || []).map((id) => String(id));
    asked.forEach((id) => {
      if (!Object.prototype.hasOwnProperty.call(event.data.ads || {}, id)) ads[id] = "нет данных";
    });
    Object.entries(event.data.ads || {}).forEach(([id, value]) => {
      ads[id] = typeof value === "string" ? value : "";
    });
    asked.forEach((id) => {
      if (!Object.prototype.hasOwnProperty.call(event.data.adsPrice || {}, id)) adsPrice[id] = null;
    });
    Object.entries(event.data.adsPrice || {}).forEach(([id, value]) => {
      adsPrice[id] = typeof value === "number" ? value : null;
    });
    promoState = "ready";
    const got = Object.keys(event.data.ads || {}).length;
    const priced = Object.values(adsPrice).filter((value) => typeof value === "number" && value > 0).length;
    setLoadNote(event.data.error
      ? "продвижение " + got + "/" + asked.length + ": " + event.data.error
      : "продвижение " + got + "/" + asked.length + ", с ценой " + priced);
    if (allMode && allRows) renderAll();
    else run();
  }
  if (event.data.type === "games-page") {
    gamesPage = {
      url: event.data.url,
      totalItems: event.data.totalItems,
      pageSize: event.data.pageSize
    };
    if (!allMode && !allLoading) setAllLabel("Все", false);
  }
  if (event.data.type === "all-games") {
    if (event.data.token !== loadToken) return;
    allLoading = false;
    if (!event.data.ok || !Array.isArray(event.data.rows)) {
      clearAll();
      const reason = event.data.error === "refresh" ? "Обновите страницу" : (event.data.error || "Ошибка загрузки");
      setAllLabel(reason, false);
      setLoadNote(reason);
      return;
    }
    allRows = event.data.rows;
    allMode = true;
    setLoadNote("все игры " + allRows.length + "/" + allRows.length);
    renderAll();
    const ids = allRows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
    requestDates(ids);
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== "dates-progress") return;
  if (datesState !== "loading") return;
  setLoadNote("даты " + (msg.done || 0) + "/" + (msg.total || 0));
});

document.addEventListener("click", (event) => {
  const option = event.target.closest("[data-qa^='pagination-page-sizer-option-']");
  if (!option || option.dataset.ygAll) return;
  clearAll();
}, true);

publishToPage("ping");

const observer = new MutationObserver(schedule);
observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener("resize", schedule);
run();
