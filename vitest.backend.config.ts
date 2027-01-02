import { defineConfig } from 'vitest/config';

/** The functions of supabase/migrations in a real PostgreSQL. Apart from the other tests, since it needs programs of its own. */
export default defineConfig({
  test: { environment: 'node', include: ['tests/backend/**/*.test.ts'], globalSetup: 'tests/backend/local.ts', fileParallelism: false },
});
