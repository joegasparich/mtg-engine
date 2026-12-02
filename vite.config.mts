import { defineConfig } from 'vite';
import { decisionsPlugin } from './server/decisions.mts';
import { aliases } from './vite.aliases.mts';

export default defineConfig({
    base: './',
    plugins: [decisionsPlugin()],
    resolve: { alias: aliases },
    server: { hmr: false },
    build: {
        sourcemap: true,
        // Card definitions look up ability parts by their registered class names.
        rolldownOptions: { output: { keepNames: true } },
    },
});
