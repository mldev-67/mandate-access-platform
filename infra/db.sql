\getenv pass KC_PASS
CREATE ROLE identity LOGIN PASSWORD :'pass';
CREATE DATABASE identity OWNER identity;
\getenv app DB_PASS
CREATE ROLE portal LOGIN PASSWORD :'app';
CREATE DATABASE portal OWNER portal;
