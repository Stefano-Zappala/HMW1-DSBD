// Le chiamate passano da Nginx, che le inoltra ai servizi Docker senza CORS.
const API = {
  users: "/api/users",
  portfolio: "/api/portfolio",
  orders: "/api/orders",
  market: "/api/market",
};



const FEATURED_STOCKS = [
  ["AAPL", "Apple"],
  ["MSFT", "Microsoft"],
  ["NVDA", "NVIDIA"],
  ["AMZN", "Amazon"],
  ["GOOGL", "Alphabet"],
  ["META", "Meta Platforms"],
  ["TSLA", "Tesla"],
  ["NFLX", "Netflix"],
  ["KO", "Coca-Cola"],
  ["DIS", "Disney"],
];
const STORAGE_KEY = "papertrade.email";
const TRACE_KEY = "papertrade.traces";
const PENDING_ORDERS_KEY = "papertrade.pendingOrders";
let pendingOrders = {};
try { pendingOrders = JSON.parse(sessionStorage.getItem(PENDING_ORDERS_KEY) || "{}"); } catch { pendingOrders = {}; }
let savedTraces = [];
try { savedTraces = JSON.parse(sessionStorage.getItem(TRACE_KEY) || "[]"); } catch { savedTraces = []; }
const state = { email: localStorage.getItem(STORAGE_KEY) || "", portfolio: null, watchlist: [], quotes: {}, orders: [], traces: savedTraces, selectedTraceId: savedTraces[0]?.id || null, lastApiCall: null, side: "BUY", view: "dashboard" };
const currency = new Intl.NumberFormat("it-IT", { style: "currency", currency: "USD" });
const dateFormat = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium" });
const volumeFormat = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 });
const priceHistory = { symbol: "", requestId: 0 };

const el = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

async function api(path, options = {}, track = true) {
  if (track) state.lastApiCall = null;
  const method = (options.method || "GET").toUpperCase();
  let requestBody = null;
  try { requestBody = options.body ? JSON.parse(options.body) : null; } catch { requestBody = options.body || null; }
  try {
    const response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { detail: text }; }
    const call = { method, path, request: requestBody, status: response.status, response: body, time: new Date().toISOString() };
    if (track) state.lastApiCall = call;
    if (!response.ok) {
      const detail = Array.isArray(body.detail) ? body.detail.map((item) => item.msg).join(", ") : body.detail;
      const error = new Error(detail || `Errore HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return body;
  } catch (error) {
    if (track && !state.lastApiCall?.time) state.lastApiCall = { method, path, request: requestBody, status: "rete non raggiungibile", response: { detail: error.message }, time: new Date().toISOString() };
    throw error;
  }
}

function cloneData(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function recordOperation({ title, handler, tables, before, after, apiCalls = [] }) {
  const trace = { id: `${Date.now()}-${Math.random()}`, title, handler, tables, before, after, apiCalls, time: new Date().toISOString() };
  state.traces.unshift(trace);
  state.traces = state.traces.slice(0, 25);
  sessionStorage.setItem(TRACE_KEY, JSON.stringify(state.traces));
  state.selectedTraceId = trace.id;
  renderTrace();
}

function renderTraceFlow(container, trace, formatJson) {
  const steps = [{ title: "Dashboard", note: "L’azione parte dal browser e passa per Nginx." }];
  for (const call of trace.apiCalls) {
    const service = call.path.split("/")[2];
    steps.push({ title: service === "market" ? "market-data" : service, note: call.path, call });
    if (call.method === "POST" && call.path === "/api/orders") {
      steps.push(
        { title: "users", note: "orders verifica via HTTP che l’utente esista." },
        { title: "market-data", note: "orders recupera via HTTP l’ultima chiusura e la data." },
        { title: "portfolio", note: "ApplyOrder riceve l’ordine via gRPC. Se può eseguirlo, aggiorna saldo e posizioni in SQLite." },
        { title: "orders.db", note: "orders registra l’esito ricevuto da portfolio in SQLite." },
      );
    } else if (call.method === "POST" && ["/api/market/watchlist", "/api/market/prices/refresh"].includes(call.path)) {
      steps.push(
        { title: "price_sync.py", note: "Quando serve un aggiornamento, il servizio scarica le quotazioni da Yahoo Finance." },
        { title: "market_data.db", note: "Il servizio salva le quotazioni ottenute in SQLite." },
      );
    }
  }

  container.innerHTML = `<div class="trace-flow-steps" role="group" aria-label="Passaggi dell’operazione">
    ${steps.map((step, index) => `
      ${index ? '<span aria-hidden="true" class="trace-flow-arrow">→</span>' : ""}
      <button type="button" class="button button-outline trace-flow-step"
        aria-pressed="false" aria-controls="trace-flow-detail">
        <strong>${escapeHtml(step.title)}</strong>
        <small>${step.call ? escapeHtml(step.call.method + " · " + step.call.status) : index ? "Passaggio previsto" : "Browser"}</small>
      </button>`).join("")}
    </div><div id="trace-flow-detail" class="trace-flow-detail" aria-live="polite"></div>`;

  const buttons = [...container.querySelectorAll(".trace-flow-step")];
  const detail = container.querySelector("#trace-flow-detail");
  function select(index) {
    const step = steps[index];
    buttons.forEach((button, position) => button.setAttribute("aria-pressed", String(position === index)));
    detail.innerHTML = `<strong>${escapeHtml(step.title)}</strong><p>${escapeHtml(step.note)}</p>`
      + (step.call ? `<div class="trace-code-grid">
          <div><label>Richiesta JSON</label><pre>${formatJson(step.call.request)}</pre></div>
          <div><label>Risposta JSON</label><pre>${formatJson(step.call.response)}</pre></div>
        </div>` : "");
  }
  buttons.forEach((button, index) => button.addEventListener("click", () => select(index)));
  select(0);
}
function renderTrace() {
  const list = el("trace-list");
  const detail = el("trace-detail");
  if (!list || !detail) return;
  el("trace-count").textContent = String(state.traces.length);
  if (!state.traces.length) {
    list.innerHTML = `<div class="empty-state">Le operazioni che esegui appariranno qui.</div>`;
    detail.innerHTML = `<article class="panel trace-placeholder"><div class="note-icon">⌘</div><h3>Dettaglio operazione</h3><p>Seleziona un’operazione dal registro. Dopo aver effettuato un ordine o modificato la watchlist, qui vedrai le chiamate e i dati coinvolti.</p></article>`;
    return;
  }
  list.innerHTML = state.traces.map((trace) => `<button class="trace-event ${trace.id === state.selectedTraceId ? "selected" : ""}" data-trace-id="${trace.id}"><strong>${escapeHtml(trace.title)}</strong><small>${new Date(trace.time).toLocaleString("it-IT")}</small></button>`).join("");
  list.querySelectorAll(".trace-event").forEach((button) => button.addEventListener("click", () => { state.selectedTraceId = button.dataset.traceId; renderTrace(); }));
  const trace = state.traces.find((item) => item.id === state.selectedTraceId) || state.traces[0];
  const json = (value) => escapeHtml(JSON.stringify(value ?? null, null, 2));
  const callsMarkup = trace.apiCalls.length ? trace.apiCalls.map((call, index) => `<div class="trace-api-call"><div class="trace-section-title"><span>${escapeHtml(call.method)}</span><code>${escapeHtml(call.path)}</code><span class="trace-status">${escapeHtml(call.status)}</span></div><div class="trace-code-grid"><div><label>Richiesta JSON</label><pre>${json(call.request)}</pre></div><div><label>Risposta JSON</label><pre>${json(call.response)}</pre></div></div></div>`).join("") : `<p class="trace-muted">Nessuna chiamata registrata.</p>`;
  detail.innerHTML = `<article class="panel trace-main"><div class="trace-heading"><div><span class="eyebrow">${escapeHtml(new Date(trace.time).toLocaleString("it-IT"))}</span><h3>${escapeHtml(trace.title)}</h3></div><span class="count-pill">${trace.apiCalls.length} chiamate</span></div><section class="trace-block"><div class="trace-block-heading"><div><h4>Flusso dell’operazione</h4><p>Seleziona un passaggio. Le chiamate dal browser riportano lo stato osservato. I passaggi interni mostrano il percorso previsto dal codice.</p></div></div><div id="trace-flow"></div></section><section class="trace-block"><div class="trace-block-heading"><span class="trace-number">01</span><div><h4>API e dati inviati</h4><p>Richiesta e risposta effettivamente scambiate con il servizio.</p></div></div>${callsMarkup}</section><section class="trace-block"><div class="trace-block-heading"><span class="trace-number">02</span><div><h4>Codice backend coinvolto</h4><p>Funzioni che hanno gestito questa operazione.</p></div></div><pre class="trace-handler">${escapeHtml(trace.handler)}</pre></section><section class="trace-block"><div class="trace-block-heading"><span class="trace-number">03</span><div><h4>Database: prima e dopo</h4><p>Tabelle logiche interessate: ${escapeHtml(trace.tables)}</p></div></div><div class="trace-code-grid"><div><label>Prima dell’operazione</label><pre>${json(trace.before)}</pre></div><div><label>Dopo l’operazione</label><pre>${json(trace.after)}</pre></div></div></section></article>`;
  renderTraceFlow(el("trace-flow"), trace, json);
}

function showNotice(message, type = "success") {
  const notice = el("notice");
  notice.textContent = message;
  notice.className = `notice ${type === "error" ? "error" : ""}`;
  notice.hidden = false;
  window.clearTimeout(showNotice.timer);
  showNotice.timer = window.setTimeout(() => { notice.hidden = true; }, 6000);
}

function setBusy(button, busy, busyText = "Attendi…") {
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = busyText;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
  }
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((section) => section.classList.toggle("active", section.id === `view-${view}`));
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  const titles = { dashboard: "Panoramica", market: "Mercato", trade: "Nuovo ordine", history: "Storico ordini", trace: "Tracciamento", database: "Database" };
  el("page-title").textContent = titles[view] || "Panoramica";
  if (view === "history") loadHistory();
  if (view === "market") loadWatchlist();
  if (view === "trace") renderTrace();
  if (view === "database") loadDatabase();
}

function connectAccount(email) {
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail !== state.email) {
    resetPriceHistory();
    state.watchlist = [];
    state.quotes = {};
  }
  state.email = normalizedEmail;
  renderFeaturedStocks();
  localStorage.setItem(STORAGE_KEY, state.email);
  el("email-input").value = state.email;
  el("welcome-title").textContent = `Bentornato, ${state.email.split("@")[0]}`;
  el("footer-account").textContent = state.email;
}

async function registerOrConnect(email) {
  const normalizedEmail = email.trim().toLowerCase();
  const beforeUser = await api(`${API.users}/${encodeURIComponent(normalizedEmail)}`, {}, false).catch(() => null);
  const beforePortfolio = await api(`${API.portfolio}/${encodeURIComponent(normalizedEmail)}`, {}, false).catch(() => null);
  const apiCalls = [];
  connectAccount(email);
  try {
    try {
      await api(API.users, { method: "POST", body: JSON.stringify({ email: state.email }) });
      apiCalls.push(cloneData(state.lastApiCall));
    } catch (error) {
      apiCalls.push(cloneData(state.lastApiCall));
      // 409 significa che l'email esiste già: in quel caso continuo con il portafoglio.
      if (error.status !== 409) throw error;
    }
    state.portfolio = await api(API.portfolio, { method: "POST", body: JSON.stringify({ email: state.email }) });
    apiCalls.push(cloneData(state.lastApiCall));
    showNotice("Account collegato. Portafoglio caricato.");
    await refreshAll();
    recordOperation({ title: "Collegamento account", handler: "services/users/app/main.py → create_user()\nservices/portfolio/app/main.py → open_portfolio()", tables: "users, portfolios", before: { user: beforeUser, portfolio: beforePortfolio }, after: { user: { email: state.email }, portfolio: state.portfolio }, apiCalls });
  } catch (error) {
    state.portfolio = null;
    showNotice(`Non riesco a collegare l'account: ${error.message}`, "error");
    recordOperation({ title: "Collegamento account non riuscito", handler: "services/users/app/main.py → create_user()\nservices/portfolio/app/main.py → open_portfolio()", tables: "users, portfolios", before: { user: beforeUser, portfolio: beforePortfolio }, after: { error: error.message }, apiCalls: [...apiCalls, ...(state.lastApiCall ? [cloneData(state.lastApiCall)] : [])] });
  }
}

async function getQuote(symbol) {
  try {
    return await api(`${API.market}/prices/${encodeURIComponent(symbol)}/latest`);
  } catch {
    return null;
  }
}

async function refreshAll() {
  if (!state.email) return;
  try {
    state.portfolio = await api(`${API.portfolio}/${encodeURIComponent(state.email)}`);
  } catch (error) {
    if (error.status === 404) {
      state.portfolio = await api(API.portfolio, { method: "POST", body: JSON.stringify({ email: state.email }) });
    } else {
      showNotice(`Portafoglio non disponibile: ${error.message}`, "error");
      return;
    }
  }
  await Promise.all([loadWatchlist(), loadHistory()]);
  await renderDashboard();
}

async function loadWatchlist() {
  if (!state.email) return;
  try {
    const data = await api(`${API.market}/watchlist/${encodeURIComponent(state.email)}`);
    state.watchlist = data.symbols || [];
    const entries = await Promise.all(state.watchlist.map(async (symbol) => [symbol, await getQuote(symbol)]));
    state.quotes = Object.fromEntries(entries.filter(([, quote]) => quote));
    renderWatchlist();
    if (state.portfolio) renderDashboard();
  } catch (error) {
    showNotice(`Non riesco a caricare la watchlist: ${error.message}`, "error");
  }
}

function tickerCell(symbol, subtitle = "Azione") {
  const safe = escapeHtml(symbol);
  return `<span class="ticker-cell"><span class="ticker-badge">${safe.slice(0, 4)}</span><span><span class="ticker-name">${safe}</span><span class="ticker-sub">${subtitle}</span></span></span>`;
}

function renderFeaturedStocks() {
  const following = new Set(state.watchlist);
  el("featured-stocks-body").innerHTML = FEATURED_STOCKS.map(([symbol, name]) => `
    <tr>
      <td>${escapeHtml(name)}</td>
      <td><strong>${escapeHtml(symbol)}</strong></td>
      <td>${following.has(symbol)
        ? '<span class="count-pill">In watchlist</span>'
        : `<button class="button button-outline button-small" type="button"
            data-follow-symbol="${escapeHtml(symbol)}"
            aria-label="Segui ${escapeHtml(name)}">Segui</button>`}</td>
    </tr>`).join("");
}
function renderWatchlist() {
  renderFeaturedStocks();
  el("watch-count").textContent = `${state.watchlist.length} ${state.watchlist.length === 1 ? "titolo" : "titoli"}`;
  const marketBody = el("market-body");
  const dashboardWatch = el("dashboard-watchlist");
  if (!state.watchlist.length) {
    marketBody.innerHTML = `<tr><td colspan="4" class="empty-cell">La watchlist è vuota. Aggiungi un simbolo per iniziare.</td></tr>`;
    dashboardWatch.innerHTML = `<div class="empty-state">Nessun titolo seguito.<br>Aggiungine uno dal mercato.</div>`;
    return;
  }
  marketBody.innerHTML = state.watchlist.map((symbol) => {
    const quote = state.quotes[symbol];
    return `<tr><td>${tickerCell(symbol)}</td><td>${quote ? currency.format(quote.close) : '<span class="ticker-sub">Prezzo non disponibile</span>'}</td><td>${quote ? dateFormat.format(new Date(`${quote.price_date}T00:00:00`)) : "—"}</td><td><div class="price-history-actions"><button class="button button-outline button-small show-price-history" type="button" data-history-symbol="${escapeHtml(symbol)}" aria-controls="price-history-panel" aria-label="Mostra lo storico di ${escapeHtml(symbol)}">Storico</button><button class="text-button remove-watch" data-symbol="${escapeHtml(symbol)}">Rimuovi</button></div></td></tr>`;
  }).join("");
  dashboardWatch.innerHTML = state.watchlist.slice(0, 4).map((symbol) => {
    const quote = state.quotes[symbol];
    return `<div class="watch-row"><div>${tickerCell(symbol, "Watchlist")}</div><div class="watch-price">${quote ? currency.format(quote.close) : "—"}<small>${quote ? dateFormat.format(new Date(`${quote.price_date}T00:00:00`)) : "prezzo non disponibile"}</small></div></div>`;
  }).join("");
  marketBody.querySelectorAll(".remove-watch").forEach((button) => button.addEventListener("click", () => removeWatch(button.dataset.symbol)));
  marketBody.querySelectorAll(".show-price-history").forEach((button) => button.addEventListener("click", () => loadPriceHistory(button.dataset.historySymbol)));
}

function resetPriceHistory(restoreFocus = false) {
  priceHistory.requestId++;
  priceHistory.symbol = "";
  el("price-history-title").textContent = "Storico giornaliero";
  el("price-history-symbol").value = "";
  el("price-history-body").innerHTML = '<tr><td colspan="6" class="empty-cell">Le quotazioni giornaliere del titolo appariranno qui.</td></tr>';
  el("price-history-status").classList.remove("price-history-error");
  el("price-history-status").textContent = "Inserisci un simbolo oppure scegli Storico dalla watchlist.";
  el("reload-price-history").disabled = true;
  if (restoreFocus) {
    el("price-history-symbol").focus();
  }
}

async function loadPriceHistory(symbol, { focus = true } = {}) {
  const normalized = String(symbol || "").trim().toUpperCase();
  if (!normalized) return;
  const requestId = ++priceHistory.requestId;
  priceHistory.symbol = normalized;
  const panel = el("price-history-panel");
  const body = el("price-history-body");
  const status = el("price-history-status");
  const reload = el("reload-price-history");
  panel.hidden = false;
  el("price-history-symbol").value = normalized;
  el("price-history-title").textContent = `Storico giornaliero · ${normalized}`;
  status.classList.remove("price-history-error");
  status.textContent = "Caricamento delle quotazioni…";
  body.innerHTML = '<tr><td colspan="6" class="empty-cell">Caricamento…</td></tr>';
  reload.disabled = true;
  if (focus) {
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  try {
    const records = await api(`${API.market}/prices/${encodeURIComponent(normalized)}/history`, {}, false);
    if (requestId !== priceHistory.requestId) return;
    if (!Array.isArray(records)) throw new Error("Impossibile leggere le quotazioni ricevute");
    const rows = [...records].sort((a, b) => b.price_date.localeCompare(a.price_date));
    const formatDate = (date) => dateFormat.format(new Date(`${date}T00:00:00`));
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-cell">Nessuna quotazione disponibile.</td></tr>';
      status.textContent = `Non sono ancora disponibili quotazioni per ${normalized}.`;
      return;
    }
    body.innerHTML = rows.map((row) => `<tr><td>${escapeHtml(formatDate(row.price_date))}</td><td>${escapeHtml(currency.format(row.open))}</td><td>${escapeHtml(currency.format(row.high))}</td><td>${escapeHtml(currency.format(row.low))}</td><td>${escapeHtml(currency.format(row.close))}</td><td>${escapeHtml(volumeFormat.format(row.volume))}</td></tr>`).join("");
    status.textContent = `${rows.length} ${rows.length === 1 ? "seduta" : "sedute"} · dal ${formatDate(rows[rows.length - 1].price_date)} al ${formatDate(rows[0].price_date)} · più recenti in alto`;
  } catch (error) {
    if (requestId !== priceHistory.requestId) return;
    status.classList.add("price-history-error");
    status.textContent = error.status === 404 ? `Non ci sono ancora quotazioni salvate per ${normalized}. Aggiungi il titolo alla watchlist per importare lo storico.` : `Non riesco a caricare lo storico: ${error.message}`;
    body.innerHTML = '<tr><td colspan="6" class="empty-cell">Nessuna quotazione da mostrare.</td></tr>';
  } finally {
    if (requestId === priceHistory.requestId) reload.disabled = false;
  }
}

async function renderDashboard() {
  if (!state.portfolio) return;
  const cash = Number(state.portfolio.cash || 0);
  const positions = state.portfolio.positions || {};
  const entries = await Promise.all(Object.entries(positions).map(async ([symbol, quantity]) => ({ symbol, quantity, quote: state.quotes[symbol] || await getQuote(symbol) })));
  const marketValue = entries.reduce((sum, item) => sum + (item.quote ? item.quantity * item.quote.close : 0), 0);
  el("cash-value").textContent = currency.format(cash);
  el("total-value").textContent = currency.format(cash + marketValue);
  el("positions-count").textContent = String(entries.length);
  const body = el("positions-body");
  body.innerHTML = entries.length ? entries.map(({ symbol, quantity, quote }) => `<tr><td>${tickerCell(symbol)}</td><td>${quantity}</td><td>${quote ? currency.format(quote.close) : "—"}</td><td>${quote ? currency.format(quantity * quote.close) : "—"}</td></tr>`).join("") : `<tr><td colspan="4" class="empty-cell">Non hai ancora titoli in portafoglio.</td></tr>`;
  updateOrderPreview();
}

async function addWatch(symbol, button) {
  if (!state.email) return showNotice("Collega prima il tuo account.", "error");
  const normalized = symbol.trim().toUpperCase();
  const before = { symbols: [...state.watchlist], price: cloneData(state.quotes[normalized] || null) };
  setBusy(button, true, "Scarico i prezzi…");
  try {
    await api(`${API.market}/watchlist`, { method: "POST", body: JSON.stringify({ email: state.email, symbol: normalized }) });
    const apiCall = cloneData(state.lastApiCall);
    el("symbol-input").value = "";
    await loadWatchlist();
    recordOperation({ title: `Aggiunta ${normalized} alla watchlist`, handler: "services/market/app/main.py → add_watch() → price_sync.download_prices() → SQLite", tables: "watchlist, prices", before, after: { symbols: [...state.watchlist], price: cloneData(state.quotes[normalized] || null) }, apiCalls: [apiCall] });
    showNotice(`${normalized} aggiunto alla watchlist.`);
  } catch (error) {
    recordOperation({ title: `Aggiunta ${normalized} non riuscita`, handler: "services/market/app/main.py → add_watch()", tables: "watchlist, prices", before, after: { error: error.message }, apiCalls: state.lastApiCall ? [cloneData(state.lastApiCall)] : [] });
    showNotice(`Non ho aggiunto il simbolo: ${error.message}`, "error");
  } finally { setBusy(button, false); }
}

async function removeWatch(symbol) {
  const before = { symbols: [...state.watchlist], price: cloneData(state.quotes[symbol] || null) };
  try {
    await api(`${API.market}/watchlist/${encodeURIComponent(state.email)}/${encodeURIComponent(symbol)}`, { method: "DELETE" });
    const apiCall = cloneData(state.lastApiCall);
    await loadWatchlist();
    recordOperation({ title: `Rimozione ${symbol} dalla watchlist`, handler: "services/market/app/main.py → remove_watch()", tables: "watchlist (i prezzi storici restano in prices)", before, after: { symbols: [...state.watchlist], price: cloneData(state.quotes[symbol] || null) }, apiCalls: [apiCall] });
    showNotice(`${symbol} rimosso dalla watchlist.`);
  } catch (error) {
    recordOperation({ title: `Rimozione ${symbol} non riuscita`, handler: "services/market/app/main.py → remove_watch()", tables: "watchlist", before, after: { error: error.message }, apiCalls: state.lastApiCall ? [cloneData(state.lastApiCall)] : [] });
    showNotice(`Non riesco a rimuovere ${symbol}: ${error.message}`, "error");
  }
}

async function refreshPrices(button) {
  if (!state.email) return showNotice("Collega prima il tuo account.", "error");
  const before = { prices: cloneData(state.quotes) };
  setBusy(button, true, "Aggiornamento…");
  try {
    const result = await api(`${API.market}/prices/refresh`, { method: "POST" });
    const apiCall = cloneData(state.lastApiCall);
    await loadWatchlist();
    if (priceHistory.symbol) await loadPriceHistory(priceHistory.symbol, { focus: false });
    recordOperation({ title: "Aggiornamento prezzi", handler: "services/market/app/main.py → refresh_now() → price_sync.refresh_watchlist() → save_records()", tables: "prices, sync_runs", before, after: { prices: cloneData(state.quotes), sync_run: result }, apiCalls: [apiCall] });
    showNotice(`Aggiornamento completato: ${result.symbols_ok ?? result.succeeded ?? ""} titoli aggiornati.`);
  } catch (error) {
    recordOperation({ title: "Aggiornamento prezzi non riuscito", handler: "services/market/app/main.py → refresh_now() → price_sync.refresh_watchlist()", tables: "prices, sync_runs", before, after: { error: error.message }, apiCalls: state.lastApiCall ? [cloneData(state.lastApiCall)] : [] });
    showNotice(`Aggiornamento non riuscito: ${error.message}`, "error");
  }
  finally { setBusy(button, false); }
}

function updateOrderPreview() {
  const symbol = el("order-symbol").value.trim().toUpperCase();
  const quantity = Number(el("order-quantity").value || 0);
  const quote = state.quotes[symbol];
  el("quote-preview").textContent = quote ? currency.format(quote.close) : "—";
  el("amount-preview").textContent = quote && quantity > 0 ? currency.format(quote.close * quantity) : "—";
  el("submit-order").textContent = `Conferma ${state.side === "BUY" ? "acquisto" : "vendita"}`;
}

async function placeOrder(button) {
  if (button.disabled) return;
  if (!state.email) return showNotice("Collega prima il tuo account.", "error");
  const symbol = el("order-symbol").value.trim().toUpperCase();
  const quantity = Number(el("order-quantity").value);
  const before = { portfolio: cloneData(state.portfolio), position_quantity: Number(state.portfolio?.positions?.[symbol] || 0), orders: cloneData(state.orders) };
  let apiCall = null;
  let orderResult = null;
  const order = { email: state.email, symbol, side: state.side, quantity };
  const orderKey = JSON.stringify(order);
  const pendingId = pendingOrders[orderKey];
  setBusy(button, true, "Invio ordine…");
  try {
    if (!pendingId && !state.quotes[symbol]) {
      const quote = await getQuote(symbol);
      if (!quote) return showNotice(`Non trovo un prezzo per ${symbol}. Aggiungilo prima alla watchlist.`, "error");
      state.quotes[symbol] = quote;
      updateOrderPreview();
    }
    const orderId = pendingId || crypto.randomUUID();
    pendingOrders[orderKey] = orderId;
    sessionStorage.setItem(PENDING_ORDERS_KEY, JSON.stringify(pendingOrders));
    orderResult = await api(API.orders, { method: "POST", body: JSON.stringify({ ...order, order_id: orderId }) });
    delete pendingOrders[orderKey];
    sessionStorage.setItem(PENDING_ORDERS_KEY, JSON.stringify(pendingOrders));
    apiCall = cloneData(state.lastApiCall);
    el("order-form").reset();
    el("order-quantity").value = "1";
    const refreshed = await refreshAll().then(() => true, () => false);
    recordOperation({ title: `${order.side === "BUY" ? "Ordine di acquisto" : "Ordine di vendita"} ${symbol}`, handler: "services/orders/app/main.py → create_order() → gRPC Portfolio.ApplyOrder()\nservices/portfolio/app/grpc_service.py → Portfolio.ApplyOrder()", tables: "orders, portfolios, positions, applied_orders", before, after: { portfolio: cloneData(state.portfolio), position_quantity: Number(state.portfolio?.positions?.[symbol] || 0), order: orderResult }, apiCalls: apiCall ? [apiCall] : [] });
    showNotice(`${orderResult.message || "Ordine registrato"} · ID ${orderResult.order_id}${refreshed ? "" : " · Aggiornamento dashboard non riuscito"}`);
  } catch (error) {
    const orderId = pendingOrders[orderKey];
    const uncertain = orderId && (pendingId || ![404, 409, 422].includes(error.status));
    if (orderId && !uncertain) {
      delete pendingOrders[orderKey];
      sessionStorage.setItem(PENDING_ORDERS_KEY, JSON.stringify(pendingOrders));
    }
    apiCall ||= cloneData(state.lastApiCall);
    await refreshAll().catch(() => {});
    recordOperation({ title: "Ordine non completato", handler: "services/orders/app/main.py → create_order() → Portfolio.ApplyOrder()", tables: "orders, portfolios, positions, applied_orders", before, after: { portfolio: cloneData(state.portfolio), error: error.message }, apiCalls: apiCall ? [apiCall] : (state.lastApiCall ? [cloneData(state.lastApiCall)] : []) });
    showNotice(uncertain
      ? `Esito incerto · ID ${orderId}. Riprova con gli stessi dati.`
      : `Ordine non completato: ${error.message}`, "error");
  }
  finally { setBusy(button, false); updateOrderPreview(); }
}

async function loadHistory() {
  if (!state.email) return;
  try {
    const orders = await api(`${API.orders}/users/${encodeURIComponent(state.email)}/orders`);
    state.orders = orders;
    renderOrders(orders);
  } catch (error) { showNotice(`Non riesco a caricare gli ordini: ${error.message}`, "error"); }
}

let databaseLoadId = 0;

function renderDatabaseTable(title, columns, rows, error) {
  const headings = columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join("");
  const content = rows.map((row) =>
    `<tr>${row.map((value) => `<td>${escapeHtml(value ?? "—")}</td>`).join("")}</tr>`
  ).join("");
  const empty = error || "Nessun dato presente.";
  const fallback = `<tr><td class="empty-cell" colspan="${columns.length}">${escapeHtml(empty)}</td></tr>`;
  return `<article class="panel recent-panel"><div class="panel-heading"><h3>${escapeHtml(title)}</h3></div><div class="table-wrap"><table aria-label="${escapeHtml(title)}"><thead><tr>${headings}</tr></thead><tbody>${content || fallback}</tbody></table></div></article>`;
}

let databaseUsers = [];
let databaseEmail = "";

async function loadDatabase() {
  const requestId = ++databaseLoadId;
  const picker = el("database-user");
  const status = el("database-status");
  picker.disabled = true;
  status.textContent = "Caricamento utenti…";
  el("database-tables").replaceChildren();

  try {
    const users = await api(API.users, {}, false);
    if (requestId !== databaseLoadId) return;
    databaseUsers = users;
    if (!users.some(({ email }) => email === databaseEmail)) {
      databaseEmail = users.find(({ email }) => email === state.email)?.email || users[0]?.email || "";
    }
    picker.innerHTML = users.length
      ? users.map(({ email }) => `<option value="${escapeHtml(email)}">${escapeHtml(email)}</option>`).join("")
      : '<option value="">Nessun utente registrato</option>';
    picker.value = databaseEmail;
    picker.disabled = !users.length;
    if (databaseEmail) await loadDatabaseDetails();
    else status.textContent = "Nessun utente registrato.";
  } catch (error) {
    if (requestId !== databaseLoadId) return;
    picker.innerHTML = '<option value="">Elenco non disponibile</option>';
    status.textContent = `Impossibile caricare gli utenti: ${error.message}`;
  }
}

async function loadDatabaseDetails() {
  const requestId = ++databaseLoadId;
  const email = databaseEmail;
  const status = el("database-status");
  const tables = el("database-tables");
  tables.replaceChildren();
  status.textContent = "Caricamento dei dati…";
  const account = encodeURIComponent(email);
  const responses = await Promise.allSettled([
    Promise.resolve(databaseUsers.find((user) => user.email === email)),
    api(`${API.portfolio}/${account}`, {}, false),
    api(`${API.market}/watchlist/${account}`, {}, false),
    api(`${API.orders}/users/${account}/orders`, {}, false),
  ]);

  if (requestId !== databaseLoadId || email !== databaseEmail) return;

  const [user, portfolio, watchlist, orders] = responses.map((response) =>
    response.status === "fulfilled" ? response.value : null
  );
  const error = (index) => index === 1 && responses[index].reason?.status === 404
    ? "Nessun portafoglio aperto."
    : responses[index].status === "rejected"
    ? responses[index].reason.message
    : null;

  tables.innerHTML = [
    renderDatabaseTable("users", ["Email"], user ? [[user.email]] : [], error(0)),
    renderDatabaseTable("portfolios", ["Email", "Saldo USD"],
      portfolio ? [[portfolio.email, currency.format(portfolio.cash)]] : [], error(1)),
    renderDatabaseTable("positions", ["Titolo", "Quantità"],
      Object.entries(portfolio?.positions || {}), error(1)),
    renderDatabaseTable("watchlist", ["Titolo"],
      (watchlist?.symbols || []).map((symbol) => [symbol]), error(2)),
    renderDatabaseTable("orders", ["ID ordine", "Titolo", "Lato", "Quantità", "Prezzo USD", "Stato", "Data"],
      (orders || []).map((order) => [
        order.order_id, order.symbol, order.side, order.quantity,
        order.price == null ? null : currency.format(order.price),
        order.status, order.created_at,
      ]), error(3)),
  ].join("");

  status.textContent = responses.some((response) => response.status === "rejected")
    ? `Account: ${email}. Alcuni dati non sono disponibili.`
    : `Account: ${email}`;
}

function renderOrders(orders) {
  const recentBody = el("recent-orders-body");
  const historyBody = el("history-body");
  if (!orders?.length) {
    recentBody.innerHTML = `<tr><td colspan="5" class="empty-cell">Nessun ordine da mostrare.</td></tr>`;
    historyBody.innerHTML = `<tr><td colspan="7" class="empty-cell">Non hai ancora effettuato ordini.</td></tr>`;
    return;
  }
  const sorted = [...orders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  recentBody.innerHTML = sorted.slice(0, 5).map((order) => `<tr><td><span class="ticker-sub">${escapeHtml(order.order_id.slice(0, 12))}</span></td><td>${tickerCell(order.symbol)}</td><td><span class="side-label ${order.side === "BUY" ? "buy" : "sell"}">${order.side === "BUY" ? "ACQUISTO" : "VENDITA"}</span></td><td>${order.quantity}</td><td><span class="status-pill ${order.status === "REJECTED" ? "rejected" : ""}">${order.status === "EXECUTED" ? "Eseguito" : "Rifiutato"}</span></td></tr>`).join("");
  historyBody.innerHTML = sorted.map((order) => `<tr><td>${escapeHtml(order.created_at?.replace("T", " ").slice(0, 16) || "—")}</td><td><span class="ticker-sub">${escapeHtml(order.order_id)}</span></td><td>${tickerCell(order.symbol)}</td><td><span class="side-label ${order.side === "BUY" ? "buy" : "sell"}">${order.side === "BUY" ? "ACQUISTO" : "VENDITA"}</span></td><td>${order.quantity}</td><td>${currency.format(order.price || 0)}</td><td><span class="status-pill ${order.status === "REJECTED" ? "rejected" : ""}">${order.status === "EXECUTED" ? "Eseguito" : "Rifiutato"}</span></td></tr>`).join("");
}

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
document.querySelectorAll("[data-open-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.openView)));
el("account-form").addEventListener("submit", async (event) => { event.preventDefault(); await registerOrConnect(el("email-input").value); if (state.view === "database") await loadDatabase(); });
el("featured-stocks-body").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-follow-symbol]");
  if (button && !button.disabled) await addWatch(button.dataset.followSymbol, button);
});
renderFeaturedStocks();
el("watch-form").addEventListener("submit", async (event) => { event.preventDefault(); await addWatch(el("symbol-input").value, event.submitter); });
el("refresh-watchlist").addEventListener("click", (event) => refreshPrices(event.currentTarget));
el("reload-price-history").addEventListener("click", () => loadPriceHistory(priceHistory.symbol, { focus: false }));
el("open-price-history").addEventListener("click", () => {
  el("price-history-panel").scrollIntoView({ block: "start", behavior: "smooth" });
  el("price-history-symbol").focus({ preventScroll: true });
});
el("price-history-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await loadPriceHistory(el("price-history-symbol").value, { focus: false });
});
el("reset-price-history").addEventListener("click", () => resetPriceHistory(true));
el("price-history-panel").addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    resetPriceHistory(true);
  }
});
el("order-form").addEventListener("submit", async (event) => { event.preventDefault(); await placeOrder(el("submit-order")); });
el("order-symbol").addEventListener("input", updateOrderPreview);
el("order-quantity").addEventListener("input", updateOrderPreview);
el("reload-history").addEventListener("click", loadHistory);
el("reload-database").addEventListener("click", loadDatabase);
el("database-user").addEventListener("change", (event) => {
  databaseEmail = event.currentTarget.value;
  loadDatabaseDetails();
});
el("clear-traces").addEventListener("click", () => { state.traces = []; state.selectedTraceId = null; sessionStorage.removeItem(TRACE_KEY); renderTrace(); });
document.querySelectorAll(".side-option").forEach((button) => button.addEventListener("click", () => {
  state.side = button.dataset.side;
  document.querySelectorAll(".side-option").forEach((item) => item.classList.toggle("selected", item === button));
  updateOrderPreview();
}));

if (state.email) {
  connectAccount(state.email);
  refreshAll();
} else {
  renderOrders([]);
  renderWatchlist();
}
renderTrace();
