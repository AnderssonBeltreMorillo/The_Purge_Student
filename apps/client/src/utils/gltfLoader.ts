import { useGLTF } from "@react-three/drei";
import {
  CAMPUS_MODEL_URL_LIST,
  CLASSROOM_PROP_MODEL_URLS,
  ITEM_MODEL_URL_LIST,
  ITLA_BUS_MODEL_URL,
} from "@purge/shared";
import { preloadPbrTextures } from "./pbrTextures";

/**
 * Ruta local de los binarios Draco WASM/JS (`apps/client/public/draco/`).
 * Evita cualquier dependencia de CDN externo al decodificar los `.glb` del ITLA.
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

/** Precarga los 4 `.glb` del campus, el bus ITLA, los 15 ítems, mobiliario de aula, árboles/palmas y PBR. */
export function preloadCampusAndPropGlbs(): void {
  if (preloadedCampusAndProps) return;
  preloadedCampusAndProps = true;
  preloadPbrTextures();
  preloadDracoGLTF(ITLA_BUS_MODEL_URL);
  preloadDracoGLTF("/models/tree.glb");
  preloadDracoGLTF("/models/palm.glb");
  preloadDracoGLTF(CLASSROOM_PROP_MODEL_URLS.desk);
  preloadDracoGLTF(CLASSROOM_PROP_MODEL_URLS.chair);
  for (const url of CAMPUS_MODEL_URL_LIST) {
    preloadDracoGLTF(url);
  }
  for (const url of ITEM_MODEL_URL_LIST) {
    preloadDracoGLTF(url);
  }
}
