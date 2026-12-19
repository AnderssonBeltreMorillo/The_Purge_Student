import { DEFAULT_LEADERBOARD_LIMIT, ROOM_NAME } from "@purge/shared";
import cors from "cors";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { userRepository as defaultUserRepository, type UserRepository } from "./repositories/index.js";
import {
  authService as defaultAuthService,
  extractBearerToken,
  formatBanMessage,
  type AuthService,
  type AuthenticatedSession,
} from "./services/AuthService.js";
import { adminService as defaultAdminService, type AdminService } from "./services/AdminService.js";

export interface HttpAppDeps {
  readonly authService?: AuthService;
  readonly adminService?: AdminService;
  readonly userRepository?: UserRepository;
  readonly firebaseConfigured?: boolean;
  readonly corsOrigins?: readonly string[];
}

interface RequestWithAdmin extends Request {
  adminSession?: AuthenticatedSession;
}

export function createHttpApp(deps: HttpAppDeps = {}): Express {
  const auth = deps.authService ?? defaultAuthService;
  const admin = deps.adminService ?? defaultAdminService;
  const users = deps.userRepository ?? defaultUserRepository;
  const firebaseConfigured = deps.firebaseConfigured ?? false;
  const corsOrigins = deps.corsOrigins ?? [];

  const app = express();
  app.use(
    cors({
      origin: corsOrigins.length > 0 ? [...corsOrigins] : true,
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "the-purge-student-api",
      room: ROOM_NAME,
      firebaseConfigured,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/game-state", async (_req, res) => {
    try {
      const state = await admin.getGameState();
      res.json(state);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/auth/request-code", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { email?: unknown };
      const email = typeof body.email === "string" ? body.email : "";
      const result = await auth.requestCode(email);
      if (!result.ok) {
        if (result.retryAfterSeconds) res.setHeader("Retry-After", String(result.retryAfterSeconds));
        res.status(result.status).json({ error: result.error, retryAfterSeconds: result.retryAfterSeconds });
        return;
      }
      res.status(result.status).json(result.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/auth/verify-code", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { email?: unknown; code?: unknown; displayName?: unknown };
      const email = typeof body.email === "string" ? body.email : "";
      const code = typeof body.code === "string" ? body.code : "";
      const displayName = typeof body.displayName === "string" ? body.displayName : undefined;
      const result = await auth.verifyCode(email, code, displayName);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      const gameState = await admin.getGameState();
      res.status(result.status).json({ ...result.data, gameState });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.get("/api/auth/me", async (req, res) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const session = await auth.authenticateToken(token);
      if (!session) {
        res.status(401).json({ error: "No autenticado." });
        return;
      }
      if (session.profile.banned) {
        res.status(403).json({
          error: formatBanMessage(session.profile.banReason),
          banned: true,
          banReason: session.profile.banReason ?? "",
        });
        return;
      }
      const gameState = await admin.getGameState();
      res.json({
        profile: session.profile,
        isAdmin: session.isAdmin,
        hasExclusiveSkins: session.isAdmin,
        gameState,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    auth.logout(token);
    res.json({ ok: true });
  });

  app.get("/api/users/:userId", async (req, res) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const session = await auth.authenticateToken(token);
      if (!session) {
        res.status(401).json({ error: "No autenticado." });
        return;
      }
      if (session.profile.banned) {
        res.status(403).json({ error: formatBanMessage(session.profile.banReason) });
        return;
      }
      const profile = await users.getUserById(req.params.userId);
      if (!profile) {
        res.status(404).json({ error: "Usuario no encontrado" });
        return;
      }
      res.json({ profile });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.get("/api/leaderboard", async (req, res) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const session = await auth.authenticateToken(token);
      if (!session) {
        res.status(401).json({ error: "Debes iniciar sesión para consultar el ranking." });
        return;
      }
      if (session.profile.banned) {
        res.status(403).json({ error: formatBanMessage(session.profile.banReason) });
        return;
      }
      const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : DEFAULT_LEADERBOARD_LIMIT;
      const limit = Number.isFinite(limitRaw) ? limitRaw : DEFAULT_LEADERBOARD_LIMIT;
      const leaderboard = await users.getLeaderboard(limit, session.profile.email);
      res.json(leaderboard);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  /* ------------------------------------------------------------------------ */
  /* Panel Director de Juego (/api/admin/*) — estrictamente ADMIN_EMAILS      */
  /* ------------------------------------------------------------------------ */

  const requireAdmin = async (req: RequestWithAdmin, res: Response, next: NextFunction): Promise<void> => {
    try {
      const check = await admin.assertAdminFromAuthHeader(req.headers.authorization);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      req.adminSession = check.session;
      next();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  };

  app.use("/api/admin", requireAdmin);

  app.get("/api/admin/status", async (_req, res) => {
    try {
      const status = await admin.getStatus();
      res.json(status);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/game-state", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { gameEnabled?: unknown; maintenanceMessage?: unknown };
      const result = await admin.setGameState({
        gameEnabled: body.gameEnabled as boolean,
        maintenanceMessage: typeof body.maintenanceMessage === "string" ? body.maintenanceMessage : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, ...result.data.state, disconnectedCount: result.data.disconnectedCount });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/announce", (req: RequestWithAdmin, res) => {
    const body = (req.body ?? {}) as { message?: unknown };
    const message = typeof body.message === "string" ? body.message : "";
    const result = admin.announce(message, req.adminSession?.profile.displayName);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, ...result.data });
  });

  app.post("/api/admin/kick", (req, res) => {
    const body = (req.body ?? {}) as { sessionId?: unknown; email?: unknown; reason?: unknown };
    const result = admin.kick({
      sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
      email: typeof body.email === "string" ? body.email : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, ...result.data });
  });

  app.post("/api/admin/ban", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown; email?: unknown; reason?: unknown };
      const result = await admin.ban({
        sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
        email: typeof body.email === "string" ? body.email : undefined,
        reason: typeof body.reason === "string" ? body.reason : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, ...result.data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/unban", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { email?: unknown };
      const email = typeof body.email === "string" ? body.email : "";
      const result = await admin.unban(email);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, ...result.data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  return app;
}
