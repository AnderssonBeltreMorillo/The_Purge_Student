import {
  ALLOWED_EMAIL_DOMAIN,
  DEFAULT_MAINTENANCE_MESSAGE,
  DISPLAY_NAME_MAX_LENGTH,
  OTP_LENGTH,
  XP_PER_LEVEL_BASE,
  extractMatricula,
  normalizeEmail,
} from "@purge/shared";
import { useEffect, useState, type FormEvent } from "react";
import { audioZoneManager } from "../audio/AudioZoneManager";
import { useGameStore } from "../store/useGameStore";
import { LeaderboardTable } from "./LeaderboardTable";

export function LoginScreen(): React.JSX.Element {
  const authReady = useGameStore((s) => s.authReady);
  const authLoading = useGameStore((s) => s.authLoading);
  const profile = useGameStore((s) => s.profile);
  const isAdmin = useGameStore((s) => s.isAdmin);
  const toggleAdminPanel = useGameStore((s) => s.toggleAdminPanel);
  const gameEnabled = useGameStore((s) => s.gameEnabled);
  const maintenanceMessage = useGameStore((s) => s.maintenanceMessage);
  const requestOtpCode = useGameStore((s) => s.requestOtpCode);
  const verifyOtpCode = useGameStore((s) => s.verifyOtpCode);
  const logout = useGameStore((s) => s.logout);
  const connect = useGameStore((s) => s.connect);
  const status = useGameStore((s) => s.status);
  const error = useGameStore((s) => s.error);
  const leaderboard = useGameStore((s) => s.leaderboard);
  const leaderboardTotal = useGameStore((s) => s.leaderboardTotal);
  const currentUserEntry = useGameStore((s) => s.currentUserEntry);
  const isCurrentUserPinned = useGameStore((s) => s.isCurrentUserPinned);
  const leaderboardLoading = useGameStore((s) => s.leaderboardLoading);
  const refreshLeaderboard = useGameStore((s) => s.refreshLeaderboard);

  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [isExistingUser, setIsExistingUser] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [localHint, setLocalHint] = useState<string | null>(null);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const id = window.setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendSeconds]);

  useEffect(() => {
    if (profile) {
      setStep("email");
      setCode("");
      setLocalHint(null);
      void refreshLeaderboard(10);
    }
  }, [profile, refreshLeaderboard]);

  async function handleRequestCode(e?: FormEvent): Promise<void> {
    e?.preventDefault();
    setLocalHint(null);
    const normalized = normalizeEmail(email);
    if (!normalized) return;
    const res = await requestOtpCode(normalized);
    if (res.ok) {
      setEmail(normalized);
      setIsExistingUser(res.isExistingUser === true);
      setResendSeconds(res.resendCooldownSeconds ?? 60);
      setStep("code");
      setLocalHint(`Enviamos un código de ${OTP_LENGTH} dígitos a ${normalized}.`);
    } else if (res.retryAfterSeconds) {
      setResendSeconds(res.retryAfterSeconds);
    }
  }

  async function handleVerifyCode(e: FormEvent): Promise<void> {
    e.preventDefault();
    setLocalHint(null);
    const cleanCode = code.replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (cleanCode.length !== OTP_LENGTH) return;
    const res = await verifyOtpCode(email, cleanCode, displayName.trim() || undefined);
    if (res.ok) {
      setCode("");
      setDisplayName("");
    }
  }

  if (!authReady) {
    return (
      <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
        <div className="rounded-2xl border border-slate-700/70 bg-slate-950/95 px-8 py-6 text-center shadow-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-sky-400">The Purge Student ITLA</p>
          <p className="mt-2 text-sm text-slate-300">Restaurando sesión institucional...</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    const matricula = extractMatricula(email);
    return (
      <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
        <div className="w-full max-w-md rounded-2xl border border-slate-700/70 bg-slate-950/95 p-6 shadow-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-sky-400">Acceso institucional</p>
          <h1 className="mt-1 text-3xl font-black text-white">The Purge Student ITLA</h1>
          <p className="mt-1 text-xs text-slate-400">
            Inicia sesión con tu correo <span className="font-mono text-sky-300">@{ALLOWED_EMAIL_DOMAIN}</span>. El modo invitado está deshabilitado.
          </p>

          {!gameEnabled && (
            <div role="status" className="mt-3 rounded-lg border border-amber-400/50 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
              <p className="font-bold uppercase tracking-wider text-amber-300">Mantenimiento activo</p>
              <p className="mt-0.5">{maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE}</p>
            </div>
          )}

          {step === "email" ? (
            <form onSubmit={(e) => void handleRequestCode(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="auth-email" className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Correo institucional
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={`matricula@${ALLOWED_EMAIL_DOMAIN}`}
                  className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
              <button
                type="submit"
                disabled={authLoading || !email.trim() || resendSeconds > 0}
                className="w-full rounded-lg border border-sky-400/50 bg-sky-500/20 px-4 py-2.5 text-sm font-bold text-sky-100 transition hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {authLoading
                  ? "Enviando código..."
                  : resendSeconds > 0
                    ? `Espera ${resendSeconds} s`
                    : "Enviar código de 6 dígitos"}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleVerifyCode(e)} className="mt-5 space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-slate-700/70 bg-slate-900/70 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sky-200">{email}</p>
                  {matricula && <p className="text-[10px] text-slate-400">Matrícula: <span className="font-mono text-slate-200">{matricula}</span></p>}
                </div>
                <button
                  type="button"
                  onClick={() => { setStep("email"); setCode(""); setResendSeconds(0); setLocalHint(null); useGameStore.setState({ error: null }); }}
                  className="ml-2 shrink-0 text-[11px] text-sky-300 underline underline-offset-2"
                >
                  Cambiar
                </button>
              </div>

              {localHint && (
                <p className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  {localHint}
                </p>
              )}

              <p className="text-[11px] text-slate-400">
                El código suele tardar de 1 a 3 minutos; revisa también Correo no deseado / Spam.
              </p>

              <div>
                <label htmlFor="auth-code" className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Código de verificación ({OTP_LENGTH} dígitos)
                </label>
                <input
                  id="auth-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={OTP_LENGTH}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, OTP_LENGTH))}
                  placeholder="000000"
                  className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2.5 text-center font-mono text-xl tracking-[0.45em] text-white outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label htmlFor="auth-display-name" className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  {isExistingUser ? "Nombre de jugador (opcional para cambiar)" : "Nombre de jugador"}
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  required={!isExistingUser}
                  minLength={2}
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value.slice(0, DISPLAY_NAME_MAX_LENGTH))}
                  placeholder={isExistingUser ? "Dejar vacío para conservar el actual" : "Ej. Estudiante"}
                  className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>

              {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}

              <button
                type="submit"
                disabled={authLoading || code.length !== OTP_LENGTH || (!isExistingUser && displayName.trim().length < 2)}
                className="w-full rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-4 py-2.5 text-sm font-bold text-emerald-100 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {authLoading ? "Verificando..." : "Verificar e ingresar"}
              </button>

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Expira en 10 min · máx. 5 intentos</span>
                <button
                  type="button"
                  disabled={authLoading || resendSeconds > 0}
                  onClick={() => void handleRequestCode()}
                  className="text-sky-300 underline underline-offset-2 disabled:cursor-not-allowed disabled:text-slate-500 disabled:no-underline"
                >
                  {resendSeconds > 0 ? `Reenviar en ${resendSeconds} s` : "Reenviar código"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  const level = profile.level;
  const totalXp = profile.xp;
  const into = profile.xpIntoCurrentLevel;
  const next = profile.xpForNextLevel || XP_PER_LEVEL_BASE;
  const pct = next > 0 ? Math.max(0, Math.min(100, (into / next) * 100)) : 0;

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="max-h-[94dvh] w-full max-w-5xl overflow-auto rounded-2xl border border-slate-700/70 bg-slate-950/95 p-5 shadow-2xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-sky-400">Acceso verificado</p>
            <h1 className="mt-1 text-2xl font-black text-white sm:text-3xl">The Purge Student ITLA</h1>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-slate-700/70 bg-slate-900/80 px-3 py-2">
            <div className="min-w-0 text-right">
              <p className="truncate text-sm font-bold text-white">{profile.displayName}</p>
              <p className="truncate font-mono text-[11px] text-sky-300">
                {profile.matricula} · <span className="text-slate-400">{profile.email}</span>
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={toggleAdminPanel}
                title="Panel Director de Juego (F9)"
                className="shrink-0 rounded-lg border border-amber-400/60 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/30"
              >
                Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
            >
              Cerrar sesión
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[280px_1fr]">
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Tu historial</p>
            <div className="mt-3">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-semibold text-amber-200">Nivel {level}</span>
                <span className="font-mono text-slate-400">{into}/{next} XP</span>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-700">
                <div className="h-full bg-gradient-to-r from-sky-400 to-emerald-400" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-[11px] text-slate-400">XP total: <span className="font-mono text-slate-200">{totalXp}</span></p>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Puntos: <span className="font-mono font-bold text-emerald-300">{profile.totalPoints}</span></div>
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Kills: <span className="font-mono font-semibold text-white">{profile.totalKills}</span></div>
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Muertes: <span className="font-mono font-semibold text-white">{profile.totalDeaths}</span></div>
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Partidas: <span className="font-mono font-semibold text-white">{profile.matchesPlayed}</span></div>
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Victorias: <span className="font-mono font-semibold text-amber-200">{profile.wins}</span></div>
              <div className="rounded bg-slate-800/70 px-2.5 py-1.5 text-slate-300">Revividas: <span className="font-mono font-semibold text-white">{profile.stats.revivesDone}</span></div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
            <LeaderboardTable
              entries={leaderboard}
              totalPlayers={leaderboardTotal}
              currentUserEntry={currentUserEntry}
              isCurrentUserPinned={isCurrentUserPinned}
              currentUserEmail={profile.email}
              loading={leaderboardLoading}
              onRefresh={() => void refreshLeaderboard(10)}
            />
          </div>
        </div>

        {!gameEnabled && (
          <div
            role="status"
            className={`mt-4 rounded-xl border px-4 py-3 text-xs ${
              isAdmin
                ? "border-amber-400/50 bg-amber-500/10 text-amber-100"
                : "border-rose-400/50 bg-rose-500/15 text-rose-100"
            }`}
          >
            <p className="font-bold uppercase tracking-wider text-amber-300">
              {isAdmin ? "Modo mantenimiento activo (acceso Director habilitado · F9)" : "Juego temporalmente en mantenimiento"}
            </p>
            <p className="mt-1">{maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE}</p>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            Tu progreso se guarda automáticamente en <span className="font-mono text-slate-200">{profile.email}</span>.
            {isAdmin && <span className="ml-2 font-semibold text-amber-300">· Director (F9)</span>}
          </p>
          {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          <button
            type="button"
            disabled={status === "CONNECTING" || (!gameEnabled && !isAdmin)}
            onClick={() => {
              // Inicializa/reanuda AudioContext síncronamente dentro del gesto del usuario para móvil/iOS.
              audioZoneManager.resumeOnGesture();
              useGameStore.getState().setAudioEnabled(true);
              void connect();
            }}
            className="rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-6 py-2.5 text-sm font-bold text-emerald-100 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {!gameEnabled && !isAdmin
              ? "Servidor en mantenimiento"
              : status === "CONNECTING"
                ? "Subiendo..."
                : "Subir al Bus del ITLA"}
          </button>
        </div>
      </div>
    </div>
  );
}
