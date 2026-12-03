import { defineConfig } from 'vite';
import { decisionsPlugin } from './server/decisions.mts';
import { onlineTablePlugin } from './server/online/vitePlugin.mts';
import { aliases } from './vite.aliases.mts';

export default defineConfig({
    base: './',
    plugins: [decisionsPlugin(), onlineTablePlugin()],
    resolve: { alias: aliases },
    build: {
        sourcemap: true,
        // Card definitions look up ability parts by their registered class names.
        rolldownOptions: { input: ['index.html', 'single-player.html', 'online.html', 'online-board.html'], output: { keepNames: true } },
    },
});
