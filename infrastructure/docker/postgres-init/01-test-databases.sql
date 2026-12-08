-- Runs once, when the local Postgres volume is first created.
-- zevora_test: API integration tests (TEST_DATABASE_URL). zevora_e2e: Playwright.
CREATE DATABASE zevora_test OWNER zevora;
CREATE DATABASE zevora_e2e OWNER zevora;
