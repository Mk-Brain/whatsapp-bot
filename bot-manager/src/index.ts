import type { Request, Response } from "express";
import type { Server } from "node:http";

require("dotenv").config();

const express = require("express") as typeof import("express");

const {
  startWhatsApp,
  stopWhatsApp,
  getWhatsAppStatus,
}: {
  startWhatsApp: () => Promise<void>;
  stopWhatsApp: () => Promise<void>;
  getWhatsAppStatus: () => { state: string; connected: boolean };
} = require("./whatsapp/client");

const app = express();
const port = Number(process.env.PORT || 10000);

app.get("/health", (_request: Request, response: Response) => {
  response.json({ status: "ok" });
});

app.get("/api/whatsapp/status", (_request: Request, response: Response) => {
  response.json(getWhatsAppStatus());
});

const server: Server = app.listen(port, '0.0.0.0', () => {
  console.log(`Backend Express disponible sur le port : ${port}`);
  startWhatsApp().catch((error: unknown) => {
    console.error("Impossible de démarrer le client WhatsApp :", error);
  });
});

server.on("error", (error: Error) => {
  console.error("Erreur du serveur Express :", error);
  process.exitCode = 1;
});

// ─────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────
let isShuttingDown = false;
const SHUTDOWN_TIMEOUT_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000);
const FORCE_CLOSE_DELAY_MS = Number(process.env.FORCE_CLOSE_DELAY_MS ?? 5_000);

// ─────────────────────────────────────────────────────────────
// Arrêt propre
// ─────────────────────────────────────────────────────────────
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  // 1. Idempotence : si un arrêt est déjà en cours, on ignore.
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Arrêt du backend (${signal})...`);

  // 2. Filet de sécurité : si l'arrêt propre dépasse le timeout,
  //    on force la sortie pour ne pas rester bloqué indéfiniment.
  const forceTimer = setTimeout(() => {
    console.error(
      `⚠️  Arrêt propre non terminé après ${SHUTDOWN_TIMEOUT_MS}ms, sortie forcée.`,
    );
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  // 3. Coupe les connexions idle immédiatement, puis les connexions
  //    actives (keep-alive, SSE, WebSocket…) après un délai de grâce.
  server.closeIdleConnections?.();
  const forceCloseTimer = setTimeout(() => {
    server.closeAllConnections?.();
  }, FORCE_CLOSE_DELAY_MS);
  forceCloseTimer.unref();

  // 4. Promisification de server.close(), avec garde "serveur déjà arrêté".
  const closeServer = new Promise<void>((resolve, reject) => {
    if (!server.listening) return resolve();
    server.close((error) => (error ? reject(error) : resolve()));
  });

  // 5. Arrêt en parallèle du serveur HTTP et de WhatsApp.
  let finalExitCode = exitCode;
  try {
    await Promise.all([closeServer, stopWhatsApp()]);
  } catch (error) {
    console.error("Erreur lors de l’arrêt du backend :", error);
    finalExitCode = 1;
  } finally {
    clearTimeout(forceTimer);
    clearTimeout(forceCloseTimer);
    process.exit(finalExitCode);
  }
}

// ─────────────────────────────────────────────────────────────
// Signaux système
// ─────────────────────────────────────────────────────────────
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

// ─────────────────────────────────────────────────────────────
// Crashs non gérés → même chemin de sortie propre
// ─────────────────────────────────────────────────────────────
process.once("uncaughtException", (error) => {
  console.error("uncaughtException :", error);
  void shutdown("uncaughtException", 1);
});

process.once("unhandledRejection", (reason) => {
  console.error("unhandledRejection :", reason);
  void shutdown("unhandledRejection", 1);
});
