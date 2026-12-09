import json
import os
from concurrent import futures
from threading import Event, Thread

import grpc
import portfolio_pb2
import portfolio_pb2_grpc

from .database import connect, init, snapshot


#avvio =====================================================================================
grpc_ready = Event()


class Portfolio(portfolio_pb2_grpc.PortfolioServicer):
    def ApplyOrder(self, r, ctx):
        # VALIDAZIONE: preparo i dati dell'ordine =============================
        email = r.email.lower()
        symbol = r.symbol.upper()
        side = r.side.upper()

        if side not in ("BUY", "SELL") or r.quantity <= 0 or r.price <= 0:
            ctx.abort(grpc.StatusCode.INVALID_ARGUMENT, "Ordine non valido")

        with connect() as c:
            c.execute("BEGIN IMMEDIATE")

            # CONTROLLO ID: cerco un ordine gia applicato =====================
            old = c.execute(
                "SELECT * FROM applied_orders WHERE order_id = ?",
                (r.order_id,),
            ).fetchone()

            if old:
                saved_request = (
                    old["email"], old["symbol"], old["side"], old["quantity"],
                )
                if saved_request != (email, symbol, side, r.quantity):
                    ctx.abort(
                        grpc.StatusCode.ALREADY_EXISTS,
                        "order_id già usato con dati diversi",
                    )

                p, pos = snapshot(c, email)
                if p is None:
                    ctx.abort(grpc.StatusCode.NOT_FOUND, "Portafoglio non trovato")

                return portfolio_pb2.ApplyOrderReply(
                    accepted=True,
                    message="Ordine già applicato",
                    cash=p["cash"],
                    positions_json=json.dumps(pos),
                    applied_price=old["price"],
                    price_date=old["price_date"],
                )

            # NUOVO ORDINE: verifico saldo e azioni possedute ==================
            p, pos = snapshot(c, email)
            if p is None:
                ctx.abort(grpc.StatusCode.NOT_FOUND, "Portafoglio non trovato")

            owned = pos.get(symbol, 0)
            amount = r.quantity * r.price

            #SE NON RIESCO A COMPRARE
            if side == "BUY" and p["cash"] + 1e-9 < amount:
                return portfolio_pb2.ApplyOrderReply(
                    accepted=False,
                    message="Saldo insufficiente",
                    cash=p["cash"],
                    positions_json=json.dumps(pos),
                )

            #SE NON RIESCO A VENDERE
            if side == "SELL" and owned < r.quantity:
                return portfolio_pb2.ApplyOrderReply(
                    accepted=False,
                    message="Azioni insufficienti",
                    cash=p["cash"],
                    positions_json=json.dumps(pos),
                )

            # ESECUZIONE: aggiorno saldo e quantita nella transazione ==========
            if side == "BUY":
                cash = p["cash"] - amount
                qty = owned + r.quantity
            else:
                cash = p["cash"] + amount
                qty = owned - r.quantity

            c.execute(
                "UPDATE portfolios SET cash = ? WHERE email = ?",
                (cash, email),
            )
            c.execute(
                """
                INSERT INTO positions (email, symbol, quantity)
                VALUES (?, ?, ?)
                ON CONFLICT(email, symbol)
                DO UPDATE SET quantity = excluded.quantity
                """,
                (email, symbol, qty),
            )

            # REGISTRAZIONE: salvo ID e quotazione per i retry =================
            c.execute(
                """
                INSERT INTO applied_orders
                    (order_id, email, symbol, side, quantity, price, price_date)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    r.order_id, email, symbol, side,
                    r.quantity, r.price, r.price_date,
                ),
            )
            p, pos = snapshot(c, email)

        #ORDINE ESEGUITO CO SUCCESSO
        return portfolio_pb2.ApplyOrderReply(
            accepted=True,
            message="Ordine applicato",
            cash=p["cash"],
            positions_json=json.dumps(pos),
            applied_price=r.price,
            price_date=r.price_date,
        )


# preparo il database e avvio l'ascolto ===========================

def grpc_server():
    init()
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=8))
    portfolio_pb2_grpc.add_PortfolioServicer_to_server(Portfolio(), server)

    port = os.getenv("GRPC_PORT", "50051")
    server.add_insecure_port(f"0.0.0.0:{port}")
    server.start()
    grpc_ready.set()
    server.wait_for_termination()



def start_grpc():
    Thread(target=grpc_server, daemon=True).start()
