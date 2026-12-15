/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL WebSocket (o http/https) del servidor Colyseus. */
  readonly VITE_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
