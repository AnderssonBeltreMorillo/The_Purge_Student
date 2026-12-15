import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

export interface FirebaseInitResult {
  readonly configured: boolean;
  readonly app: App | null;
  readonly firestore: Firestore | null;
}

let cached: FirebaseInitResult | null = null;

function readServiceAccount(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  return {
    projectId,
    clientEmail,
    // Render/CI guardan los saltos de línea escapados como "\n".
    privateKey: privateKey.replace(/\\n/g, "\n"),
  };
}

export function initFirebase(): FirebaseInitResult {
  if (cached) return cached;

  const credentials = readServiceAccount();
  if (!credentials) {
    console.warn(
      "[firebase] Faltan FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL o FIREBASE_PRIVATE_KEY. " +
        "Se omite la inicialización de Firestore; el servidor arranca en modo local sin persistencia.",
    );
    cached = { configured: false, app: null, firestore: null };
    return cached;
  }

  try {
    const existingApps = getApps();
    const app =
      existingApps.length > 0
        ? existingApps[0]
        : initializeApp({
            credential: cert(credentials),
            projectId: credentials.projectId,
          });
    const firestore = getFirestore(app);
    console.log(`[firebase] Firestore inicializado para el proyecto "${credentials.projectId}".`);
    cached = { configured: true, app, firestore };
    return cached;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[firebase] No fue posible inicializar firebase-admin: ${message}`);
    cached = { configured: false, app: null, firestore: null };
    return cached;
  }
}

export function isFirebaseConfigured(): boolean {
  return initFirebase().configured;
}

export function getFirestoreDb(): Firestore | null {
  return initFirebase().firestore;
}
