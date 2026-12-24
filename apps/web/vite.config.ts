import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

const SECURITY_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://bsc-testnet-rpc.publicnode.com https://data-seed-prebsc-1-s1.bnbchain.org:8545 https://data-seed-prebsc-2-s1.bnbchain.org:8545 https://bsc-testnet.bnbchain.org https://ethereum-sepolia-rpc.publicnode.com https://sepolia.drpc.org https://rpc.sepolia.org https://relayer.testnet.zama.org https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com https://*.s3.eu-west-1.amazonaws.com https://sourcify.dev https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev; img-src 'self' data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function openbellStaticAssetsPlugin(): Plugin {
  const workerSrc = path.resolve(__dirname, "node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js");
  const previewSrcDir = path.resolve(__dirname, "../openfour-preview");
  return {
    name: "openbell-static-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/encrypt.worker.js" && fs.existsSync(workerSrc)) {
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          fs.createReadStream(workerSrc).pipe(res);
          return;
        }
        if (req.url?.startsWith("/preview")) {
          const rel = req.url === "/preview" || req.url === "/preview/" ? "index.html" : req.url.replace(/^\/preview\//, "");
          const file = path.join(previewSrcDir, rel);
          if (fs.existsSync(file) && fs.statSync(file).isFile()) {
            const ct = file.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8";
            res.setHeader("Content-Type", ct);
            fs.createReadStream(file).pipe(res);
            return;
          }
        }
        next();
      });
    },
    writeBundle(options) {
      const outDir = options.dir ?? path.resolve(__dirname, "dist");
      if (fs.existsSync(workerSrc)) {
        fs.copyFileSync(workerSrc, path.join(outDir, "encrypt.worker.js"));
      }
      if (fs.existsSync(previewSrcDir)) {
        const previewOut = path.join(outDir, "preview");
        fs.mkdirSync(previewOut, { recursive: true });
        for (const f of ["index.html", "tokens.css", "base.css"]) {
          const s = path.join(previewSrcDir, f);
          if (fs.existsSync(s)) fs.copyFileSync(s, path.join(previewOut, f));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), openbellStaticAssetsPlugin()],
  resolve: {
    alias: {
      "@repo": path.resolve(__dirname, "../.."),
    },
  },
  server: {
    headers: SECURITY_HEADERS,
    fs: {
      allow: [path.resolve(__dirname, "../..")],
    },
  },
  preview: {
    headers: SECURITY_HEADERS,
  },
  build: {
    target: "esnext",
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          viem: ["viem"],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
