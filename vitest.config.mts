import { defaultExclude, defineConfig } from 'vitest/config';
import { aliases } from './vite.aliases.mts';

export default defineConfig({
    resolve: { alias: aliases },
    test: {
        exclude: [...defaultExclude, '.worktrees/**'],
        globals: true,
        setupFiles: ['./vitest.setup.ts'],
    },
});
