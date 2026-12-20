import { useGLTF } from "@react-three/drei";
import {
  CAMPUS_MODEL_URL_LIST,
  ITEM_MODEL_URL_LIST,
  ITLA_BUS_MODEL_URL,
} from "@purge/shared";

/**
 * Ruta local de los binarios Draco WASM/JS (`apps/client/public/draco/`).
 * Evita cualquier dependencia de CDN externo al decodificar los 20 `.glb` del ITLA.
 */
export const DRACO_DECODER_PATH = "/draco/";

/** Hook wrapper de `useGLTF` configurado siempre con decodificador Draco local. */
export function useDracoGLTF(url: string) {
  return useGLTF(url, DRACO_DECODER_PATH);
}

/** Precarga un `.glb` usando el decodificador Draco local. */
export function preloadDracoGLTF(url: string): void {
  useGLTF.preload(url, DRACO_DECODER_PATH);
}

let preloadedCampusAndProps = false;

/** Precarga los 4 `.glb` del campus, el autobús ITLA y los 15 `.glb` de armas e ítems. */
export function preloadCampusAndPropGlbs(): void {
  if (preloadedCampusAndProps) return;
  preloadedCampusAndProps = true;
  preloadDracoGLTF(ITLA_BUS_MODEL_URL);
  for (const url of CAMPUS_MODEL_URL_LIST) {
    preloadDracoGLTF(url);
  }
  for (const url of ITEM_MODEL_URL_LIST) {
    preloadDracoGLTF(url);
  }
}
