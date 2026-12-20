import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        // Vite 8: manualChunks por sí solo incorpora Three dentro de Fiber.
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [{ debugName: "vendors", name: function manualChunks(id) {
            const path = id.replaceAll("\\", "/");
            if (path.includes("/node_modules/three/")) {
              return path.endsWith("/three.core.js") ? "three-core" : "three-renderer";
            }
            if (path.includes("/node_modules/@react-three/")) return "react-three";
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(path)) return "react";
            if (/\/node_modules\/(colyseus\.js|@colyseus)\//.test(path)) return "colyseus";
            return undefined;
          } }],
        },
      },
    },
  },
});
