(function () {
  const orig = window.fetch.bind(window);
  let saved = null;

  function requestUrl(input) {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.href;
    if (input && typeof input.url === "string") return input.url;
    return "";
  }

  function isGamesList(url) {
    try {
      const parsed = new URL(url, location.origin);
      return /\/games$/.test(parsed.pathname) && parsed.searchParams.has("pageNumber");
    } catch (_err) {
      return false;
    }
  }

  function headersToObject(headers) {
    if (!headers) return {};
    if (headers instanceof Headers) {
      const out = {};
      headers.forEach((value, key) => {
        out[key] = value;
      });
      return out;
    }
    if (Array.isArray(headers)) return Object.fromEntries(headers);
    return { ...headers };
  }

  function publish(type, payload) {
    window.postMessage({ source: "yg-fix", type, ...payload }, location.origin);
  }

  window.fetch = async function (input, init) {
    const response = await orig(input, init);
    try {
      const url = requestUrl(input);
      if (isGamesList(url)) {
        const requestHeaders = headersToObject(input instanceof Request ? input.headers : null);
        Object.assign(requestHeaders, headersToObject(init && init.headers));
        ["cookie", "host", "content-length", "origin", "referer"].forEach((name) => {
          delete requestHeaders[name];
          delete requestHeaders[name.toUpperCase()];
        });
        saved = {
          url,
          headers: requestHeaders,
          credentials: (init && init.credentials) || (input instanceof Request ? input.credentials : "same-origin")
        };
        response.clone().json().then((data) => {
          if (!data || !Array.isArray(data.rows) || typeof data.totalItems !== "number") return;
          saved.totalItems = data.totalItems;
          saved.pageSize = data.pageSize;
          publish("games-page", {
            url,
            totalItems: data.totalItems,
            pageSize: data.pageSize
          });
        }).catch(() => {});
      }
    } catch (_err) {}
    return response;
  };

  let loadingAll = false;
  let loadingChanges = false;
  let loadingPromo = false;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== "yg-fix-content") return;
    if (event.data.type === "ping" && saved && typeof saved.totalItems === "number") {
      publish("games-page", {
        url: saved.url,
        totalItems: saved.totalItems,
        pageSize: saved.pageSize
      });
    }
    if (event.data.type === "load-changes" && !loadingChanges) {
      loadingChanges = true;
      loadChanges(event.data.ids || [], event.data.token).finally(() => {
        loadingChanges = false;
      });
    }
    if (event.data.type === "load-promo" && !loadingPromo) {
      loadingPromo = true;
      loadPromo(event.data.ids || [], event.data.token).finally(() => {
        loadingPromo = false;
      });
    }
    if (event.data.type === "load-all" && !loadingAll) {
      loadingAll = true;
      loadAll(event.data.token).finally(() => {
        loadingAll = false;
      });
    }
  });

  function withPage(raw, page, pageSize) {
    const splitAt = raw.indexOf("?");
    const base = splitAt === -1 ? raw : raw.slice(0, splitAt);
    const query = splitAt === -1 ? "" : raw.slice(splitAt + 1);
    const parts = query.split("&").filter((part) => part && !/^(pageNumber|pageSize)=/.test(part));
    parts.push("pageNumber=" + page);
    // Консоль для 10 не передаёт pageSize; pageSize=10 даёт 400.
    if (Number(pageSize) && Number(pageSize) !== 10) parts.push("pageSize=" + pageSize);
    return base + "?" + parts.join("&");
  }

  async function readPage(job, page) {
    let status = 0;
    let lastError = "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await orig(withPage(job.url, page, job.pageSize), {
        method: "GET",
        cache: "no-store",
        credentials: job.credentials || "same-origin",
        redirect: "error",
        headers: { Accept: "application/json", ...(job.headers || {}) }
      });
      status = response.status;
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data.rows) && Number(data.pageNumber) === page) {
          if (Number(data.pageSize) > 0) job.pageSize = Number(data.pageSize);
          return data;
        }
        lastError = "page";
      } else {
        lastError = "HTTP " + status;
      }
      if (status === 400 && page > 0 && attempt === 2) return null;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
    if (page > 0) return null;
    throw new Error(lastError || ("HTTP " + status));
  }

  function publishedUrl(gamesUrl, gameId) {
    const url = new URL(gamesUrl, location.origin);
    if (!/\/games$/.test(url.pathname) || !/^[1-9][0-9]{0,9}$/.test(String(gameId))) return "";
    const query = url.search.replace(/^\?/, "").split("&").filter((part) => {
      return part && !/^(pageNumber|pageSize|q|filter)=/.test(part);
    });
    const path = url.pathname.replace(/\/games$/, "/games/" + gameId + "/published");
    return url.origin + path + (query.length ? "?" + query.join("&") : "");
  }

  async function readDenied(response) {
    try {
      const body = await response.clone().json();
      if (body && typeof body.code === "string") return body.code;
    } catch (_err) {}
    return "";
  }

  async function fetchPublished(url) {
    const extra = {
      Accept: "application/json",
      "X-Console-Version-Layout": "1",
      "X-Console-Archive-Actions": "1"
    };
    const headerSets = [{ ...extra, ...(saved.headers || {}) }, extra];
    let status = 0;
    let code = "";
    for (const headers of headerSets) {
      const response = await orig(url, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        headers
      });
      if (response.ok) return { data: await response.json() };
      status = response.status;
      code = await readDenied(response);
      if (status === 404) return { missing: true };
      if (status !== 403) break;
    }
    const detail = code ? status + " " + code : "HTTP " + status;
    return { error: "изменение " + detail, stop: code === "SESSION_DENIED" || status === 401 };
  }

  function promoUrl(gamesUrl, gameId, before) {
    const url = new URL(gamesUrl, location.origin);
    if (!/\/games$/.test(url.pathname) || !/^[1-9][0-9]{0,9}$/.test(String(gameId))) return "";
    const query = url.search.replace(/^\?/, "").split("&").filter((part) => {
      return part && !/^(pageNumber|pageSize|q|filter|group|before)=/.test(part);
    });
    query.push("group=all");
    if (before) query.push("before=" + encodeURIComponent(before));
    const path = url.pathname.replace(/\/games$/, "/games/" + gameId + "/promotion/campaigns");
    return url.origin + path + "?" + query.join("&");
  }

  async function fetchPromo(url) {
    const extra = {
      Accept: "application/json",
      "X-Console-Promotion-Resume": "1",
      "X-Console-Promotion-Launch-Block": "1",
      "X-Console-Promotion-Managed-Status": "1",
      "X-Console-Promotion-Admin": "1",
      "X-Console-Promotion-Settings": "1",
      "X-Console-Promotion-OAuth": "1",
      "X-Console-Promotion-Layout": "1"
    };
    const headerSets = [{ ...extra, ...(saved.headers || {}) }, extra];
    let status = 0;
    let code = "";
    for (const headers of headerSets) {
      const response = await orig(url, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        headers
      });
      if (response.ok) return { data: await response.json() };
      status = response.status;
      code = await readDenied(response);
      if (status === 404) return { missing: true };
      if (status !== 403) break;
    }
    const detail = code ? status + " " + code : "HTTP " + status;
    return { error: "продвижение " + detail, stop: code === "SESSION_DENIED" || status === 401 };
  }

  function parseMoney(value) {
    const cleaned = String(value || "").replace(/\s/g, "").replace(",", ".").replace(/[^\d.]/g, "");
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
    const number = Number(cleaned);
    return Number.isFinite(number) ? number : null;
  }

  function campaignPrice(row) {
    const budget = row && Array.isArray(row.budget) ? row.budget : [];
    const labeled = [];
    const any = [];
    budget.forEach((item) => {
      if (!item || typeof item.value !== "string") return;
      const number = parseMoney(item.value);
      if (number === null) return;
      any.push(number);
      if (typeof item.label === "string" && /цен|ставк|price|cost|cpc|cpa|клик/i.test(item.label)) {
        labeled.push(number);
      }
    });
    const pool = labeled.length ? labeled : any;
    return pool.length ? Math.max(...pool) : null;
  }

  function campaignLine(row) {
    if (!row || typeof row.title !== "string" || !row.title.trim()) return "";
    const parts = [row.title.trim()];
    if (typeof row.statusTitle === "string" && row.statusTitle.trim()) parts.push(row.statusTitle.trim());
    const budget = Array.isArray(row.budget) ? row.budget : [];
    const money = budget.map((item) => {
      if (!item || typeof item.value !== "string" || !item.value.trim()) return "";
      const label = typeof item.label === "string" ? item.label.trim() : "";
      return label ? item.value.trim() + " · " + label : item.value.trim();
    }).filter(Boolean);
    if (money.length) parts.push(money.join(", "));
    return parts.join(" — ");
  }

  function lastChangeText(data) {
    const rows = data && Array.isArray(data.summary) ? data.summary : [];
    const hit = rows.find((row) => {
      return row && String(row.label || "").replace(/\s+/g, " ").trim() === "Последнее изменение";
    });
    return hit && typeof hit.value === "string" ? hit.value.trim() : "";
  }

  function progress(job, done, total, token) {
    publish("progress", { job, done, total, token });
  }

  async function runQueue(queue, token, job, one) {
    let cursor = 0;
    let finished = 0;
    let error = "";
    let stop = false;
    progress(job, 0, queue.length, token);
    async function worker() {
      while (cursor < queue.length && !stop) {
        const id = queue[cursor];
        cursor += 1;
        try {
          await one(id, (message) => {
            error = message;
            stop = true;
          }, (message) => {
            if (!error) error = message;
          });
        } catch (err) {
          if (!error) error = String(err && err.message ? err.message : err);
        } finally {
          finished += 1;
          progress(job, finished, queue.length, token);
        }
      }
    }
    const workers = Math.min(2, queue.length);
    if (workers) await Promise.all(Array.from({ length: workers }, worker));
    return { error };
  }

  async function loadChanges(ids, token) {
    const queue = [...new Set(ids.map((id) => String(id)).filter(Boolean))].slice(0, 300);
    if (!saved || !saved.url) {
      publish("changes", { ok: false, token, ids: queue, map: {}, error: "обновите страницу" });
      return;
    }
    const map = {};
    const { error } = await runQueue(queue, token, "changes", async (id, fail, soft) => {
      const url = publishedUrl(saved.url, id);
      if (!url) {
        fail("адрес версии не найден");
        return;
      }
      const result = await fetchPublished(url);
      if (result.error && result.stop) {
        fail(result.error);
        return;
      }
      if (result.error) {
        soft(result.error);
        return;
      }
      if (result.missing) return;
      const text = lastChangeText(result.data);
      if (text) map[id] = text;
    });
    publish("changes", { ok: Object.keys(map).length > 0, token, ids: queue, map, error });
  }

  async function loadPromo(ids, token) {
    const queue = [...new Set(ids.map((id) => String(id)).filter(Boolean))].slice(0, 300);
    if (!saved || !saved.url) {
      publish("promo", { ok: false, token, ids: queue, ads: {}, adsPrice: {}, error: "обновите страницу" });
      return;
    }
    const adsMap = {};
    const adsPrice = {};
    const { error } = await runQueue(queue, token, "promo", async (id, fail, soft) => {
      if (!promoUrl(saved.url, id)) {
        fail("адрес продвижения не найден");
        return;
      }
      const campaigns = [];
      let before = "";
      for (let page = 0; page < 5; page += 1) {
        const promo = await fetchPromo(promoUrl(saved.url, id, before));
        if (promo.stop) {
          fail(promo.error || "продвижение недоступно");
          return;
        }
        if (promo.missing || promo.error) {
          adsMap[id] = promo.error ? "нет доступа" : "нет данных";
          soft(promo.error || "");
          return;
        }
        const rows = promo.data && Array.isArray(promo.data.campaigns) ? promo.data.campaigns : [];
        campaigns.push(...rows);
        const next = promo.data && typeof promo.data.nextBefore === "string" ? promo.data.nextBefore : "";
        if (!next || next === before) break;
        before = next;
      }
      const lines = campaigns.map(campaignLine).filter(Boolean);
      if (!lines.length) {
        adsMap[id] = "нет";
        adsPrice[id] = null;
        return;
      }
      adsMap[id] = lines.join("; ");
      const prices = campaigns.map(campaignPrice).filter((value) => typeof value === "number");
      adsPrice[id] = prices.length ? Math.max(...prices) : 0;
    });
    publish("promo", {
      ok: Object.keys(adsMap).length > 0,
      token,
      ids: queue,
      ads: adsMap,
      adsPrice,
      error
    });
  }

  async function loadAll(token) {
    if (!saved || typeof saved.totalItems !== "number") {
      publish("all-games", { ok: false, error: "refresh", token });
      return;
    }
    const job = {
      url: saved.url,
      headers: { ...saved.headers },
      credentials: saved.credentials || "same-origin",
      total: saved.totalItems,
      pageSize: Number(saved.pageSize) || 10
    };
    try {
      const rows = [];
      const seen = new Set();
      const pageLimit = Math.max(1, Math.ceil(job.total / job.pageSize) + 1);
      progress("all", 0, pageLimit, token);
      for (let page = 0; page < pageLimit && rows.length < job.total; page += 1) {
        const data = await readPage(job, page);
        if (!data) {
          if (rows.length >= job.total) break;
          throw new Error("неполная загрузка " + rows.length + "/" + job.total);
        }
        if (Number(data.totalItems) > job.total) job.total = Number(data.totalItems);
        const before = rows.length;
        data.rows.forEach((row) => {
          if (!row || seen.has(row.id)) return;
          seen.add(row.id);
          rows.push(row);
        });
        progress("all", page + 1, Math.max(page + 1, Math.ceil(job.total / job.pageSize)), token);
        if (rows.length >= job.total) break;
        if (rows.length === before) throw new Error("неполная загрузка " + rows.length + "/" + job.total);
      }
      if (rows.length < job.total) throw new Error("неполная загрузка " + rows.length + "/" + job.total);
      publish("all-games", { ok: true, rows, token });
    } catch (err) {
      publish("all-games", { ok: false, error: String(err && err.message ? err.message : err), token });
    }
  }
})();
