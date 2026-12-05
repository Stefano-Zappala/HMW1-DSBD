import os, sqlite3, time, uuid
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import httpx #utilizzo per richieste con  market e users
import grpc #creazione canale solo per richieste sul portfolio
import portfolio_pb2 #classi portfolio.proto
import portfolio_pb2_grpc #client applyorders


DB=os.getenv("DATABASE_PATH","/data/orders.db")
USERS=os.getenv("USERS_URL","http://users:8000")
MARKET=os.getenv("MARKET_DATA_URL","http://market-data:8000")
PORTFOLIO=os.getenv("PORTFOLIO_GRPC","portfolio:50051")    

app=FastAPI(title="Orders service")
def connect():
    # Apro il database degli ordini e rendo le righe leggibili per nome di colonna.
    os.makedirs(os.path.dirname(DB),exist_ok=True)
    c=sqlite3.connect(DB,timeout=10); c.row_factory=sqlite3.Row; return c




