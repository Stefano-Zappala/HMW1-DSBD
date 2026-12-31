# IMPORT: API, pianificazione e funzioni del servizio =========================

import json
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from .database import connect, init, save_records
from .price_sync import download_prices, market_price_dates, refresh_watchlist


# CONFIGURAZIONE: creo l'app e lo scheduler in ora italiana ====================

app = FastAPI(title="Market-data service")
market_timezone = ZoneInfo("Europe/Rome")
scheduler = BackgroundScheduler(timezone=market_timezone)


# AVVIO: preparo le tabelle e pianifico l'aggiornamento dei prezzi ==============

@app.on_event("startup")
def startup():
    init()
    if not scheduler.running:
        scheduler.add_job(
            refresh_watchlist,
            CronTrigger(
                day_of_week="mon-fri",
                hour=22,
                minute=15,
                timezone=market_timezone,
            ),
            id="daily-market-refresh",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            misfire_grace_time=3600,
        )
        scheduler.start()


# ARRESTO: fermo lo scheduler quando il servizio si chiude =====================

@app.on_event("shutdown")
def stop_scheduler():
    # Spengo il pianificatore quando il container viene fermato.
    if scheduler.running:
        scheduler.shutdown(wait=False)


# MODELLI: dati richiesti per watchlist e quotazioni ===========================

class Watch(BaseModel):
    # Dati richiesti per seguire un titolo.
    email: str
    symbol: str = Field(min_length=1, max_length=12)


class Price(BaseModel):
    # Campi richiesti per inserire manualmente una quotazione.
    symbol: str = Field(min_length=1, max_length=12)
    price_date: date
    open: float = Field(gt=0)
    high: float = Field(gt=0)
    low: float = Field(gt=0)
    close: float = Field(gt=0)
    volume: int = Field(ge=0)


# HEALTH: verifico che il servizio risponda ====================================

@app.get("/health")
# Endpoint leggero per verificare che il servizio sia in esecuzione.
def health():
    return {"status": "ok", "service": "market-data"}


# WATCHLIST: aggiungo, elenco e rimuovo i titoli seguiti =======================

@app.post("/watchlist", status_code=201)
def add_watch(item: Watch):
    # Salvo l'email in minuscolo e il simbolo in maiuscolo per evitare duplicati.
    email, symbol = item.email.strip().lower(), item.symbol.strip().upper()
    if not email or "@" not in email:
        raise HTTPException(422, "Email non valida")
    with connect() as c:
        exists = c.execute("SELECT 1 FROM watchlist WHERE email = %s AND symbol = %s", (email, symbol)).fetchone()
    if exists:
        return {"email": email, "symbol": symbol, "added": False, "history_rows": 0, "message": "Titolo già presente nella watchlist"}

    # Prima importo lo storico recente; se Yahoo non restituisce dati, segnalo l'errore.
    today, end = market_price_dates()
    try:
        records = download_prices(symbol, today - timedelta(days=30), end)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    except RuntimeError as exc:
        raise HTTPException(502, str(exc))
    # Watchlist e storico vengono salvati insieme, nella stessa transazione.
    with connect() as c, c.cursor() as cursor:
        cursor.execute(
            """INSERT INTO watchlist (email, symbol) VALUES (%s, %s)
            ON CONFLICT (email, symbol) DO NOTHING""",
            (email, symbol),
        )
        # Un'altra richiesta potrebbe aver aggiunto il titolo durante il download.
        if cursor.rowcount == 0:
            return {"email": email, "symbol": symbol, "added": False, "history_rows": 0, "message": "Titolo già presente nella watchlist"}

        cursor.executemany(
            """INSERT INTO prices (symbol, price_date, open, high, low, close, volume)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (symbol, price_date) DO UPDATE SET
                open = excluded.open, high = excluded.high, low = excluded.low,
                close = excluded.close, volume = excluded.volume""",
            records,
        )
    return {"email": email, "symbol": symbol, "added": True, "history_rows": len(records)}


@app.get("/watchlist/{email}")
def get_watch(email: str):
    # Restituisco tutti i simboli seguiti dall'utente.
    with connect() as c:
        rows = c.execute("SELECT symbol FROM watchlist WHERE email = %s ORDER BY symbol", (email.lower(),)).fetchall()
    return {"email": email.lower(), "symbols": [row["symbol"] for row in rows]}


@app.delete("/watchlist/{email}/{symbol}")
def remove_watch(email: str, symbol: str):
    # Rimuovo un titolo dalla watchlist dell'utente senza cancellare i prezzi condivisi.
    with connect() as c:
        cursor = c.execute(
            "DELETE FROM watchlist WHERE email = %s AND symbol = %s",
            (email.strip().lower(), symbol.strip().upper()),
        )
    if cursor.rowcount == 0:
        raise HTTPException(404, "Titolo non presente nella watchlist")
    return {"email": email.strip().lower(), "symbol": symbol.strip().upper(), "removed": True}


# AGGIORNAMENTO: inserisco o scarico le quotazioni =============================

@app.post("/prices", status_code=201)
def save_manual_price(p: Price):
    # Mantengo questa API per inserimenti manuali e prove senza chiamare Yahoo.
    _, end = market_price_dates()
    if p.price_date >= end:
        raise HTTPException(422, "La quotazione deve riferirsi a una giornata di borsa conclusa")
    if p.high < max(p.open, p.close, p.low) or p.low > min(p.open, p.close, p.high):
        raise HTTPException(422, "Valori OHLC incoerenti")
    symbol = p.symbol.strip().upper()
    record = (symbol, p.price_date, p.open, p.high, p.low, p.close, p.volume)
    save_records([record])
    return {"symbol": symbol, "price_date": p.price_date.isoformat(), "close": p.close, "source": "manual"}


@app.post("/prices/fetch/{symbol}")
def fetch_symbol(symbol: str, days: int = Query(30, ge=1, le=365)):
    # Permetto al client di chiedere a mano lo storico di un titolo.
    symbol = symbol.strip().upper()
    today, end = market_price_dates()
    start = today - timedelta(days=days)
    try:
        records = download_prices(symbol, start, end)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    except RuntimeError as exc:
        raise HTTPException(502, str(exc))
    count = save_records(records)
    return {"symbol": symbol, "source": "Yahoo Finance via yfinance", "rows_saved": count,
            "from": start.isoformat(), "through": records[-1][1]}


@app.post("/prices/refresh")
def refresh_now():
    # Avvio subito lo stesso aggiornamento che normalmente parte in automatico.
    return refresh_watchlist()


@app.get("/sync/status")
def sync_status():
    # Mostro l'ultimo esito registrato, compresi eventuali errori per singolo simbolo.
    with connect() as c:
        row = c.execute("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1").fetchone()
    if row is None:
        return {"status": "never_run", "message": "Nessun aggiornamento automatico o manuale eseguito"}
    result = dict(row)
    result["details"] = json.loads(result["details"])
    return result


# CONSULTAZIONE: restituisco ultima chiusura e media ===========================

@app.get("/prices/{symbol}/latest")
def latest(symbol: str):
    # Orders usa questo endpoint per ottenere il prezzo più recente disponibile.
    _, end = market_price_dates()
    with connect() as c:
        row = c.execute(
            "SELECT * FROM prices WHERE symbol = %s AND price_date < %s ORDER BY price_date DESC LIMIT 1",
            (symbol.upper(), end),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Prezzo non disponibile")
    return dict(row)


@app.get("/prices/{symbol}/average")
def average(symbol: str, days: int = Query(30, ge=1, le=365)):
    # Calcolo la media delle ultime N chiusure salvate.
    _, end = market_price_dates()
    with connect() as c:
        row = c.execute(
            """SELECT AVG(close) AS avg, COUNT(*) AS n FROM (
                SELECT close FROM prices WHERE symbol = %s AND price_date < %s
                ORDER BY price_date DESC LIMIT %s
            ) AS recent_prices""",
            (symbol.upper(), end, days),
        ).fetchone()
    if row["n"] == 0:
        raise HTTPException(404, "Prezzi non disponibili")
    return {"symbol": symbol.upper(), "observations": row["n"], "average_close": row["avg"]}


# STORICO: restituisco le quotazioni giornaliere ==========================

@app.get("/prices/{symbol}/history")
def history(symbol: str):
    symbol = symbol.strip().upper()
    _, end = market_price_dates()

    with connect() as c:
        rows = c.execute(
            """
            SELECT symbol, price_date, open, high, low, close, volume
            FROM prices
            WHERE symbol = %s AND price_date < %s
            ORDER BY price_date
            """,
            (symbol, end),
        ).fetchall()

    if not rows:
        raise HTTPException(404, "Storico non disponibile")

    return [dict(row) for row in rows]
