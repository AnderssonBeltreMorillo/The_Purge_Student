# AGENTS.md — The Purge Student ITLA

## Identidad del Proyecto
- **Carpeta raíz / Repositorio:** `The_Purge_Student`
- **Nombre público / Web / UI:** `The Purge Student ITLA`
- **Despliegue:** 100% nube (Render Static Site + Render Web Service Colyseus + Firebase Firestore).

## Estructura del Monorepo (pnpm workspaces)
- `packages/shared` (`@purge/shared`): Única fuente de verdad para tipos, contratos de red, catálogo de los 14 objetos + botiquín y constantes de balance.
- `apps/server` (`@purge/server`): Servidor autoritativo Node.js + TypeScript + Colyseus + Firebase Admin SDK.
- `apps/client` (`@purge/client`): Cliente web 3D React 19 + TypeScript + Vite + Tailwind CSS + React Three Fiber + Zustand.

## Reglas Estrictas de Código
1. **Cero duplicación:** Nunca definas constantes de daño, tiempos, XP o tipos de mensajes fuera de `packages/shared`.
2. **Compilación de shared:** Cada vez que edites `packages/shared`, ejecuta `pnpm --filter @purge/shared build` antes de probar `server` o `client`.
3. **Aislamiento de capas:**
   - Lógica de reglas, combate, inventario, equipos, puntos, revivir y XP viven solo en `apps/server/src/services/` como funciones/clases puras testeables.
   - `apps/client` nunca calcula daño, puntos ni XP; solo envía intenciones (inputs) y renderiza el estado sincronizado de Colyseus.
   - No modifiques componentes 3D (`apps/client/src/components/3d/`) cuando la tarea sea únicamente de backend o lógica de red.
4. **Persistencia segura:** Firestore se accede únicamente desde `apps/server` vía `firebase-admin`. Nunca escribas XP ni estadísticas desde el navegador.
5. **Tipado estricto:** TypeScript en modo `strict: true`. Prohibido usar `any` sin justificación explícita.

## Reglas Fijas de Dominio (No alterar sin instrucción)
- **Cuórum mínimo para iniciar:** 2 bandos rivales (mínimo 2 equipos, 2 individuales, o 1 equipo vs 1 individual).
- **Tiempos de etapa:** Purga Activa = `300000 ms` (5 min); Pre-Purga y Pausa de Purgación = `90000 ms` (1 min 30 s).
- **Equipos:** Máximo 5 jugadores; nomenclatura `Equipo #1, #2...`; 5 segundos (`5000 ms`) de inmunidad tras fusión durante Purga Activa.
- **Inventario:** Mochilas = `max(1, floor(totalPlayers * 0.40))`. Sin mochila: 1 mano (cualquier tamaño) + 1 bolsillo (solo Pequeño). Con mochila: 1 mano + 3 utensilios + hasta 5 botiquines.
- **Loot y Enfermería:** Cuerpos y objetos no desaparecen nunca. Revivir cuesta `7` puntos del equipo en la enfermería del Edificio 2.
- **Puntos:** +3 puntos por baja en equipo (+1 kill individual); x2 en solitario (+6 puntos).

## Verificación Obligatoria al Finalizar Cada Tarea
Ejecuta siempre en este orden antes de dar la tarea por terminada:
1. `pnpm --filter @purge/shared build`
2. `pnpm run typecheck`
3. `pnpm --filter @purge/server test`
