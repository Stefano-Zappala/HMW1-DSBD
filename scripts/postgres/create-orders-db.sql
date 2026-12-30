\set ON_ERROR_STOP on
\getenv orders_password ORDERS_DB_PASSWORD

CREATE ROLE orders_app LOGIN PASSWORD :'orders_password';

CREATE DATABASE orders_db OWNER orders_app;
REVOKE CONNECT ON DATABASE orders_db FROM PUBLIC;
