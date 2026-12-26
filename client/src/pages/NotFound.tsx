import { Link } from "react-router";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-5 text-slate-100">
      <div className="text-center">
        <p className="font-mono text-sm text-emerald-400">Erreur 404</p>
        <h1 className="mt-3 text-3xl font-semibold">Page introuvable</h1>
        <p className="mt-3 text-slate-400">
          Cette page n’existe pas ou a été déplacée.
        </p>
        <Link
          to="/"
          className="mt-7 inline-flex rounded-xl bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300"
        >
          Retour au tableau de bord
        </Link>
      </div>
    </main>
  );
}
