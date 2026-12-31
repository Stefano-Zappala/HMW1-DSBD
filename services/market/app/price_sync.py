# IMPORT: fonte delle quotazioni e funzioni PostgreSQL ============================

import math
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import yfinance as yf

from .database import connect, save_records, save_sync_run


def market_price_dates() -> tuple[date, date]:
    # Uso la data di New York. La fine dell'intervallo è esclusiva.
    now = datetime.now(ZoneInfo("America/New_York"))
    today = now.date()
    if now.time() < time(16, 15):
        return today, today
    return today, today + timedelta(days=1)


# DOWNLOAD: leggo e valido le quotazioni giornaliere da Yahoo Finance =========

def download_prices(symbol: str, start: date, end: date) -> list[tuple]:
    # Chiedo a Yahoo una candela al giorno e tengo i valori OHLC non rettificati.
    """Scarica barre giornaliere OHLCV; end è esclusiva secondo l'API yfinance."""
    try:
        history = yf.Ticker(symbol).history(
            start=start.isoformat(),
            end=end.isoformat(),
            interval="1d",
            auto_adjust=False,
            actions=False,
            raise_errors=True,
            timeout=15,
        )
    except Exception as exc:
        # Trasformo l'errore della libreria in un errore leggibile per le API.
        raise RuntimeError(f"Yahoo Finance non raggiungibile o ha rifiutato la richiesta: {exc}") from exc

    if history is None or history.empty:
        raise ValueError(f"Yahoo Finance non ha restituito prezzi per {symbol} nell'intervallo richiesto")

    # Passo a PostgreSQL un oggetto date per la colonna price_date di tipo DATE.
    records = []
    for timestamp, row in history.iterrows():
        try:
            price_date = timestamp.date()
            if not start <= price_date < end:
                continue
            values = [float(row[name]) for name in ("Open", "High", "Low", "Close")]
            volume_value = row.get("Volume", 0)
            volume = 0 if volume_value is None or not math.isfinite(float(volume_value)) else int(volume_value)
            # Scarto righe incomplete e controllo che massimo e minimo siano coerenti.
            if not all(math.isfinite(value) and value > 0 for value in values):
                continue
            opened, high, low, close = values
            if high < max(opened, close, low) or low > min(opened, close, high):
                continue
            records.append((symbol, price_date, opened, high, low, close, volume))
        except (KeyError, TypeError, ValueError, OverflowError):
            continue

    if not records:
        raise ValueError(f"Yahoo Finance non ha restituito barre OHLCV valide per {symbol}")
    return records


# SINCRONIZZAZIONE: aggiorno ogni simbolo seguito e registro gli esiti =========

def refresh_watchlist():
    # Aggiorno una volta ciascun simbolo, anche se è seguito da più utenti.
    started_at = datetime.now(timezone.utc).isoformat()
    with connect() as c:
        symbols = [row["symbol"] for row in c.execute("SELECT DISTINCT symbol FROM watchlist ORDER BY symbol")]

    today, end = market_price_dates()
    # La finestra di 10 giorni recupera anche sedute perse per weekend/festività o un precedente errore.
    start = today - timedelta(days=10)
    details, succeeded = [], 0
    for symbol in symbols:
        # Un errore su un titolo non impedisce di aggiornare tutti gli altri.
        try:
            count = save_records(download_prices(symbol, start, end))
            details.append({"symbol": symbol, "status": "ok", "rows_saved": count})
            succeeded += 1
        except Exception as exc:
            details.append({"symbol": symbol, "status": "error", "error": str(exc)})

    status = "ok" if succeeded == len(symbols) else ("partial" if succeeded else "failed")
    return save_sync_run(started_at, status, len(symbols), succeeded, details)
