import {
  DEFAULT_MAINTENANCE_MESSAGE,
  type AdminConnectedPlayer,
  type AdminStatusResponse,
  type BannedAccountSummary,
} from "@purge/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useGameStore } from "../store/useGameStore";

function httpBaseFromWs(wsUrl: string): string {
  if (wsUrl.startsWith("wss://")) return `https://${wsUrl.slice("wss://".length)}`;
  if (wsUrl.startsWith("ws://")) return `http://${wsUrl.slice("ws://".length)}`;
  return wsUrl;
}

type PendingModeration = {
  readonly action: "kick" | "ban";
  readonly player: AdminConnectedPlayer;
};

/**
 * Panel Director de Juego (tecla F9).
 * Solo se monta cuando `isAdmin === true` validado por el servidor.
 */
export function AdminPanel(): React.JSX.Element | null {
  const isAdmin = useGameStore((s) => s.isAdmin);
  const open = useGameStore((s) => s.adminPanelOpen);
  const setOpen = useGameStore((s) => s.setAdminPanelOpen);
  const toggleOpen = useGameStore((s) => s.toggleAdminPanel);
  const authToken = useGameStore((s) => s.authToken);
  const serverUrl = useGameStore((s) => s.serverUrl);
  const refreshGameState = useGameStore((s) => s.refreshGameState);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [gameEnabled, setGameEnabled] = useState(true);
  const [maintenanceInput, setMaintenanceInput] = useState(DEFAULT_MAINTENANCE_MESSAGE);
  const [announceInput, setAnnounceInput] = useState("");
  const [connectedPlayers, setConnectedPlayers] = useState<readonly AdminConnectedPlayer[]>([]);
  const [bannedAccounts, setBannedAccounts] = useState<readonly BannedAccountSummary[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingModeration | null>(null);
  const [actionReason, setActionReason] = useState("");
  const maintFocusedRef = useRef(false);

  const apiBase = httpBaseFromWs(serverUrl);

  const fetchStatus = useCallback(async () => {
    if (!authToken || !isAdmin) return;
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/admin/status`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusMsg({ kind: "error", text: body.error ?? `Error HTTP ${res.status}` });
        setLoading(false);
        return;
      }
      const data = (await res.json()) as AdminStatusResponse;
      setGameEnabled(data.gameEnabled !== false);
      if (!maintFocusedRef.current) {
        setMaintenanceInput(data.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE);
      }
      setConnectedPlayers(data.connectedPlayers ?? []);
      setBannedAccounts(data.bannedAccounts ?? []);
      useGameStore.setState({
        gameEnabled: data.gameEnabled !== false,
        maintenanceMessage: data.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE,
      });
      setLoading(false);
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "No se pudo consultar el estado admin.",
      });
      setLoading(false);
    }
  }, [apiBase, authToken, isAdmin]);

  // Atajo F9 (abrir/cerrar) y Esc (cerrar), liberando Pointer Lock al abrir.
  useEffect(() => {
    if (!isAdmin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === "F9") {
        e.preventDefault();
        if (!useGameStore.getState().adminPanelOpen && document.pointerLockElement) {
          document.exitPointerLock();
        }
        toggleOpen();
      } else if (e.code === "Escape" && useGameStore.getState().adminPanelOpen) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAdmin, toggleOpen, setOpen]);

  useEffect(() => {
    if (!open || !isAdmin) return;
    if (document.pointerLockElement) document.exitPointerLock();
    void fetchStatus();
    const id = window.setInterval(() => void fetchStatus(), 5000);
    return () => window.clearInterval(id);
  }, [open, isAdmin, fetchStatus]);

  async function postAdmin(path: string, body: unknown): Promise<{ ok: boolean; data?: Record<string, unknown> }> {
    if (!authToken || !isAdmin) return { ok: false };
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`${apiBase}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setStatusMsg({
          kind: "error",
          text: typeof data.error === "string" ? data.error : `Error HTTP ${res.status}`,
        });
        setBusy(false);
        return { ok: false };
      }
      setBusy(false);
      return { ok: true, data };
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Error de red.",
      });
      setBusy(false);
      return { ok: false };
    }
  }

  async function handleSetGameState(nextEnabled: boolean): Promise<void> {
    const res = await postAdmin("/api/admin/game-state", {
      gameEnabled: nextEnabled,
      maintenanceMessage: maintenanceInput.trim() || DEFAULT_MAINTENANCE_MESSAGE,
    });
    if (res.ok) {
      setGameEnabled(nextEnabled);
      const disconnected = typeof res.data?.disconnectedCount === "number" ? res.data.disconnectedCount : 0;
      setStatusMsg({
        kind: "ok",
        text: nextEnabled
          ? "Juego encendido para todos los estudiantes."
          : `Modo mantenimiento activado (${disconnected} jugador(es) desconectado(s)).`,
      });
      void refreshGameState();
      void fetchStatus();
    }
  }

  async function handleAnnounce(): Promise<void> {
    const text = announceInput.trim();
    if (!text) return;
    const res = await postAdmin("/api/admin/announce", { message: text });
    if (res.ok) {
      const rooms = typeof res.data?.deliveredRooms === "number" ? res.data.deliveredRooms : 0;
      setAnnounceInput("");
      setStatusMsg({ kind: "ok", text: `Anuncio enviado a ${rooms} sala(s) activa(s).` });
    }
  }

  async function confirmModeration(): Promise<void> {
    if (!pendingAction) return;
    const { action, player } = pendingAction;
    const endpoint = action === "ban" ? "/api/admin/ban" : "/api/admin/kick";
    const res = await postAdmin(endpoint, {
      sessionId: player.sessionId,
      email: player.email,
      reason: actionReason.trim() || undefined,
    });
    if (res.ok) {
      setStatusMsg({
        kind: "ok",
        text: action === "ban"
          ? `Cuenta ${player.email} baneada y desconectada.`
          : `Jugador ${player.displayName} expulsado de la sala.`,
      });
      setPendingAction(null);
      setActionReason("");
      void fetchStatus();
    }
  }

  async function handleUnban(email: string): Promise<void> {
    const res = await postAdmin("/api/admin/unban", { email });
    if (res.ok) {
      setStatusMsg({ kind: "ok", text: `Cuenta ${email} reactivada.` });
      void fetchStatus();
    }
  }

  if (!isAdmin || !open) return null;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Panel Director de Juego"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-4xl overflow-auto rounded-2xl border border-amber-400/50 bg-slate-950/95 p-5 text-slate-100 shadow-2xl"
      >
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-amber-300">Panel Director de Juego · F9</p>
            <h2 className="text-xl font-black text-white">Control del Servidor ITLA</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => void fetchStatus()}
              className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-slate-700 disabled:opacity-50"
            >
              {loading ? "Cargando..." : "Actualizar"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              Cerrar (Esc)
            </button>
          </div>
        </header>

        {statusMsg && (
          <p
            role="status"
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              statusMsg.kind === "ok"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/40 bg-rose-500/10 text-rose-200"
            }`}
          >
            {statusMsg.text}
          </p>
        )}

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {/* 1. Estado del juego */}
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Estado del juego</p>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                  gameEnabled
                    ? "border border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
                    : "border border-rose-400/40 bg-rose-500/20 text-rose-200"
                }`}
              >
                {gameEnabled ? "Encendido" : "Mantenimiento"}
              </span>
            </div>
            <label htmlFor="admin-maint-msg" className="mt-2.5 block text-[10px] uppercase tracking-wider text-slate-400">
              Mensaje de mantenimiento
            </label>
            <input
              id="admin-maint-msg"
              type="text"
              maxLength={240}
              value={maintenanceInput}
              onFocus={() => { maintFocusedRef.current = true; }}
              onBlur={() => { maintFocusedRef.current = false; }}
              onChange={(e) => setMaintenanceInput(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400"
            />
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSetGameState(!gameEnabled)}
                className={`flex-1 rounded-lg border px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${
                  gameEnabled
                    ? "border-rose-400/50 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30"
                    : "border-emerald-400/50 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30"
                }`}
              >
                {gameEnabled ? "Apagar (Mantenimiento)" : "Encender juego"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSetGameState(gameEnabled)}
                className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                Guardar aviso
              </button>
            </div>
          </div>

          {/* 2. Anuncio global */}
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Anuncio global en tiempo real</p>
            <textarea
              rows={2}
              maxLength={240}
              value={announceInput}
              onChange={(e) => setAnnounceInput(e.target.value)}
              placeholder="Escribe un anuncio visible en el HUD de todos los jugadores..."
              className="mt-2 w-full resize-none rounded-lg border border-slate-600 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
            />
            <button
              type="button"
              disabled={busy || !announceInput.trim()}
              onClick={() => void handleAnnounce()}
              className="mt-2 w-full rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30 disabled:opacity-50"
            >
              Enviar a todos
            </button>
          </div>
        </div>

        {/* Confirmación rápida de Kick / Ban */}
        {pendingAction && (
          <div className="mt-4 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">
            <p className="text-xs font-bold text-amber-200">
              Confirmar {pendingAction.action === "ban" ? "BAN permanente" : "KICK"} para{" "}
              <span className="text-white">{pendingAction.player.displayName}</span> ({pendingAction.player.email})
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                maxLength={200}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Motivo opcional..."
                className="min-w-[200px] flex-1 rounded-lg border border-slate-600 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmModeration()}
                className="rounded-lg border border-rose-400/60 bg-rose-600/30 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-600/45 disabled:opacity-50"
              >
                Confirmar {pendingAction.action === "ban" ? "Ban" : "Kick"}
              </button>
              <button
                type="button"
                onClick={() => { setPendingAction(null); setActionReason(""); }}
                className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* 3. Jugadores conectados */}
        <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/70 p-3.5">
          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
            Jugadores conectados ({connectedPlayers.length})
          </p>
          {connectedPlayers.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">No hay jugadores humanos conectados en salas activas.</p>
          ) : (
            <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950/90 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5">Usuario</th>
                    <th className="px-2 py-1.5">Matrícula</th>
                    <th className="px-2 py-1.5">Correo</th>
                    <th className="px-2 py-1.5">Equipo</th>
                    <th className="px-2 py-1.5 text-right">Vida</th>
                    <th className="px-2 py-1.5 text-right">Kills</th>
                    <th className="px-2 py-1.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {connectedPlayers.map((p) => (
                    <tr key={`${p.roomId}:${p.sessionId}`} className="border-t border-slate-800 text-slate-200">
                      <td className="px-2 py-1.5 font-semibold">{p.displayName}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-300">{p.matricula}</td>
                      <td className="max-w-[160px] truncate px-2 py-1.5 text-slate-400" title={p.email}>{p.email}</td>
                      <td className="px-2 py-1.5 text-slate-300">{p.teamId || "Solo"}</td>
                      <td className={`px-2 py-1.5 text-right font-mono ${p.isAlive ? "text-emerald-300" : "text-rose-300"}`}>
                        {p.isAlive ? `${p.hp}/${p.maxHp}` : "Muerto"}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">{p.kills}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => { setPendingAction({ action: "kick", player: p }); setActionReason(""); }}
                          className="mr-1 rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25"
                        >
                          Kick
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => { setPendingAction({ action: "ban", player: p }); setActionReason(""); }}
                          className="rounded border border-rose-500/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500/30"
                        >
                          Ban
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 4. Cuentas baneadas */}
        <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/70 p-3.5">
          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
            Cuentas baneadas ({bannedAccounts.length})
          </p>
          {bannedAccounts.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">No hay cuentas baneadas.</p>
          ) : (
            <div className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950/90 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5">Correo</th>
                    <th className="px-2 py-1.5">Matrícula</th>
                    <th className="px-2 py-1.5">Motivo</th>
                    <th className="px-2 py-1.5 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {bannedAccounts.map((acc) => (
                    <tr key={acc.email} className="border-t border-slate-800 text-slate-200">
                      <td className="px-2 py-1.5 font-mono text-rose-200">{acc.email}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-300">{acc.matricula}</td>
                      <td className="px-2 py-1.5 text-slate-300">{acc.banReason || "Sin motivo especificado"}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUnban(acc.email)}
                          className="rounded border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          Reactivar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
