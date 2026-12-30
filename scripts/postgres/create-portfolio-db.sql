\set ON_ERROR_STOP on
\getenv portfolio_password PORTFOLIO_DB_PASSWORD

CREATE ROLE portfolio_app LOGIN PASSWORD :'portfolio_password';

CREATE DATABASE portfolio_db OWNER portfolio_app;
REVOKE CONNECT ON DATABASE portfolio_db FROM PUBLIC;
