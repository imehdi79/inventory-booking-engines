// tsc does not copy .sql files; the repeatable SQL must sit next to the compiled migrate.js.
import { cpSync } from 'node:fs';

cpSync('src/db/sql', 'dist/db/sql', { recursive: true });
