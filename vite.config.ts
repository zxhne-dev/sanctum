import { defineConfig } from 'vite';

export default defineConfig({
  // Ścieżki względne: działa w katalogu głównym i w podfolderze
  base: './',
  build: { chunkSizeWarningLimit: 5000 },
});
