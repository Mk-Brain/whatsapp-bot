import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MessageCircle,
  RefreshCw,
  Server,
  Zap,
} from "lucide-react";
import { getWhatsAppStatus, type WhatsAppStatus } from "./lib/api";

export default function App() {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      setStatus(await getWhatsAppStatus());
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez qu’il est démarré.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const connected = status?.connected === true;

  return (
    <main className="relative min-h-screen overflow-hidden bg-slate-950 px-5 py-8 text-slate-100 sm:px-8">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-emerald-950/40 via-slate-950 to-slate-950" />

      <div className="relative mx-auto flex min-h-[calc(100vh-4rem)] max-w-5xl flex-col">
        <header className="flex items-center justify-between">
          <a href="/" className="flex items-center gap-3" aria-label="Accueil">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-950/40">
              <MessageCircle size={23} strokeWidth={2.5} />
            </span>
            <span>
              <span className="block font-semibold tracking-tight">
                WhatsApp Bot
              </span>
              <span className="block text-xs text-slate-400">
                Tableau de bord
              </span>
            </span>
          </a>
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300">
            Frontend prêt
          </span>
        </header>

        <section className="my-auto grid items-center gap-12 py-16 md:grid-cols-[1.1fr_0.9fr]">
          <div>
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1.5 text-sm text-emerald-300">
              <Zap size={15} />
              Votre espace de supervision
            </div>
            <h1 className="max-w-xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Gérez votre bot WhatsApp{" "}
              <span className="text-emerald-400">en un coup d’œil.</span>
            </h1>
            <p className="mt-5 max-w-lg text-base leading-7 text-slate-400">
              Le frontend React est en place. Il communique avec votre API
              Express pour afficher l’état de la connexion WhatsApp.
            </p>
            <a
              href="/health"
              target="_blank"
              rel="noreferrer"
              className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition hover:text-white"
            >
              Vérifier l’API
              <ArrowUpRight size={16} />
            </a>
          </div>

          <section
            aria-labelledby="connection-title"
            className="rounded-3xl border border-white/10 bg-slate-900/80 p-6 shadow-2xl shadow-black/20 backdrop-blur sm:p-8"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-slate-400">État du service</p>
                <h2
                  id="connection-title"
                  className="mt-2 text-2xl font-semibold"
                >
                  Connexion WhatsApp
                </h2>
              </div>
              <span className="flex size-11 items-center justify-center rounded-2xl bg-white/5 text-slate-300">
                <Server size={20} />
              </span>
            </div>

            <div className="my-7 h-px bg-white/10" />

            <div className="flex items-center gap-3">
              {isLoading ? (
                <LoaderCircle
                  className="animate-spin text-slate-400"
                  size={20}
                />
              ) : error ? (
                <CircleX className="text-rose-400" size={20} />
              ) : connected ? (
                <CircleCheck className="text-emerald-400" size={20} />
              ) : (
                <CircleX className="text-amber-400" size={20} />
              )}
              <span
                className="font-medium"
                aria-live="polite"
                role="status"
              >
                {isLoading
                  ? "Vérification en cours…"
                  : error
                    ? "API indisponible"
                    : connected
                      ? "WhatsApp connecté"
                      : "WhatsApp déconnecté"}
              </span>
            </div>

            {error ? (
              <p className="mt-3 text-sm leading-6 text-rose-300">{error}</p>
            ) : status ? (
              <p className="mt-3 text-sm text-slate-400">
                État du client :{" "}
                <span className="font-mono text-slate-300">{status.state}</span>
              </p>
            ) : null}

            <button
              type="button"
              onClick={() => void refreshStatus()}
              disabled={isLoading}
              className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-3 text-sm font-medium transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw
                size={16}
                className={isLoading ? "animate-spin" : ""}
              />
              Actualiser l’état
            </button>
          </section>
        </section>

        <footer className="flex flex-col gap-2 border-t border-white/10 pt-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>React · Tailwind CSS · Axios · Lucide</span>
          <span>Connecté à l’API locale sur le port 3000</span>
        </footer>
      </div>
    </main>
  );
}
