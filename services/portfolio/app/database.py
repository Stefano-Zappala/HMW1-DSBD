import os
import sqlite3

DB = os.getenv("DATABASE_PATH", "/data/portfolio.db")


#apriamo connessione 
def connect():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    return c

#se mancano creiamo le tabelle 
def init():
    with connect() as c:
        c.execute("""
            CREATE TABLE IF NOT EXISTS portfolios (
                email TEXT PRIMARY KEY,
                cash REAL NOT NULL CHECK(cash >= 0)
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS positions (
                email TEXT,
                symbol TEXT,
                quantity INTEGER NOT NULL CHECK(quantity >= 0),
                PRIMARY KEY (email, symbol)
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS applied_orders (
                order_id TEXT PRIMARY KEY,
                email TEXT,
                symbol TEXT,
                side TEXT,
                quantity INTEGER,
                price REAL,
                price_date TEXT
            )
        """)


#lettura saldo e posizioni utente
def snapshot(c, email):
    p = c.execute(
        "SELECT cash FROM portfolios WHERE email=?",
        (email,),
    ).fetchone()

    pos = {
        r["symbol"]: r["quantity"]
        for r in c.execute(
            "SELECT symbol, quantity FROM positions WHERE email=? AND quantity>0",
            (email,),
        )
    }

    return p, pos


