# IMPORT E CONFIGURAZIONE: percorso del database SQLite =======================

import json
import os
import sqlite3
from datetime import datetime, timezone

DB = os.getenv("DATABASE_PATH", "/data/market_data.db")


# CONNESSIONE: apro il database e rendo le colonne accessibili per nome ======

def connect():
    # Uso SQLite e restituisco righe accessibili per nome, ad esempio row["symbol"].
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    return c


# TABELLE: preparo watchlist, prezzi e storico degli aggiornamenti ===========

def init():
    # Preparo watchlist, prezzi e registro degli aggiornamenti quando il servizio parte.
    with connect() as c:
        c.execute("CREATE TABLE IF NOT EXISTS watchlist(email TEXT,symbol TEXT,PRIMARY KEY(email,symbol))")
        c.execute("CREATE TABLE IF NOT EXISTS prices(symbol TEXT,price_date TEXT,open REAL,high REAL,low REAL,close REAL,volume INTEGER,PRIMARY KEY(symbol,price_date))")
        c.execute("""CREATE TABLE IF NOT EXISTS sync_runs(
            id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL,
            finished_at TEXT NOT NULL, status TEXT NOT NULL,
            symbols_total INTEGER NOT NULL, symbols_ok INTEGER NOT NULL,
            details TEXT NOT NULL)""")


# QUOTAZIONI: salvo o aggiorno i prezzi giornalieri ==========================

def save_records(records: list[tuple]) -> int:
    # Inserisco i prezzi; se la stessa data esiste già, aggiorno i valori.
    with connect() as c:
        c.executemany(
            """INSERT INTO prices(symbol,price_date,open,high,low,close,volume)
            VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(symbol,price_date) DO UPDATE SET open=excluded.open,
            high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume""",
            records,
        )
    return len(records)


# AGGIORNAMENTI: registro l'esito della sincronizzazione =====================

def save_sync_run(started_at: str, status: str, total: int, ok: int, details: list[dict]):
    # Registro l'esito, così il client può capire se l'aggiornamento è riuscito.
    finished_at = datetime.now(timezone.utc).isoformat()
    with connect() as c:
        c.execute(
            "INSERT INTO sync_runs(started_at,finished_at,status,symbols_total,symbols_ok,details) VALUES(?,?,?,?,?,?)",
            (started_at, finished_at, status, total, ok, json.dumps(details, ensure_ascii=False)),
        )
    return {"started_at": started_at, "finished_at": finished_at, "status": status,
            "symbols_total": total, "symbols_ok": ok, "details": details}
