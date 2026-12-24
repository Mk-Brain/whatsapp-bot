import type * as WAWebJS from "whatsapp-web.js";

require("dotenv").config();

const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const fs = require("node:fs/promises");
const path = require("node:path");
const readline = require("node:readline/promises");

const { replyToMessage } = require("../services/messages");
const {
  showDownloadProgress,
  downloadGroupMedia,
  safeFileName,
} = require("../services/download");

let groupId = process.env.WHATSAPP_GROUP_ID?.trim() || "";
const downloadsPath = path.join(__dirname, "downloads");
const downloadedFiles = new Set();
type WhatsAppState =
  | "stopped"
  | "starting"
  | "awaiting_qr"
  | "authenticated"
  | "connected"
  | "disconnected"
  | "authentication_failed"
  | "error";
let whatsappState: WhatsAppState = "stopped";
let initialization: Promise<void> | null = null;

async function scrollGroupToOlderMessages(group: WAWebJS.Chat): Promise<void> {
  const page = client.pupPage;
  if (!page || !client.interface) {
    console.warn(
      "Impossible d’ouvrir le groupe dans l’interface WhatsApp Web.",
    );
    return;
  }

  try {
    await client.interface.openChatWindow(group.id._serialized);
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    const getScrollState = () =>
      page.evaluate(() => {
      const main = document.querySelector<HTMLElement>("#main");
      if (!main) {
        return null;
      }

      const mainRect = main.getBoundingClientRect();
      const preferred = main.querySelector<HTMLElement>(
        '[data-testid="conversation-panel-messages"]',
      );
      const scrollableElements = [
        main,
        ...Array.from(main.querySelectorAll<HTMLElement>("*")),
      ]
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return (
            element.scrollHeight > element.clientHeight + 100 &&
            rect.width >= mainRect.width * 0.5 &&
            rect.height >= mainRect.height * 0.5
          );
        })
        .sort(
          (left, right) =>
            right.scrollHeight -
            right.clientHeight -
            (left.scrollHeight - left.clientHeight),
        );
      const target =
        preferred && preferred.scrollHeight > preferred.clientHeight + 100
          ? preferred
          : scrollableElements[0];
      if (!target) {
        return null;
      }

      const rect = target.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        scrollTop: target.scrollTop,
        scrollHeight: target.scrollHeight,
        clientHeight: target.clientHeight,
      };
    });

    let scrollState = await getScrollState();
    if (!scrollState) {
      console.warn(
        "Zone de messages introuvable dans WhatsApp Web; récupération normale de l’historique.",
      );
      return;
    }

    console.log(
      "Défilement automatique vers les anciens messages du groupe...",
    );
    let stableAtTop = 0;
    let attempts = 0;
    const maxAttempts = 120;

    while (stableAtTop < 5 && attempts < maxAttempts) {
      await page.mouse.move(scrollState.x, scrollState.y);
      await page.mouse.wheel({ deltaY: -1_000 });
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      const updatedState = await getScrollState();
      if (!updatedState) {
        console.warn(
          "Zone de messages perdue pendant le défilement; récupération normale de l’historique.",
        );
        return;
      }

      if (
        scrollState.scrollTop <= 2 &&
        updatedState.scrollTop <= 2 &&
        updatedState.scrollHeight <= scrollState.scrollHeight
      ) {
        stableAtTop += 1;
      } else {
        stableAtTop = 0;
      }

      scrollState = updatedState;
      attempts += 1;
    }

    if (stableAtTop === 5) {
      console.log(
        "Haut de l’historique actuellement accessible atteint dans la fenêtre du groupe.",
      );
    } else {
      console.warn(
        "Limite de défilement atteinte; la récupération des messages accessibles continue.",
      );
    }
  } catch (error) {
    console.error(
      "Le défilement automatique WhatsApp Web a échoué; récupération normale de l’historique :",
      error,
    );
  }
}

async function loadGroupMessages(
  group: WAWebJS.Chat,
): Promise<WAWebJS.Message[]> {
  const waitDurationMs = 60_000;
  const pollIntervalMs = 10_000;
  const startedAt = Date.now();
  let messages: WAWebJS.Message[] = [];

  console.log(
    "Attente de la synchronisation WhatsApp : vérification toutes les 10 secondes pendant 1 minute.",
  );

  await scrollGroupToOlderMessages(group);

  while (Date.now() - startedAt < waitDurationMs) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    messages = await group.fetchMessages({ limit: Infinity });

    const elapsedSeconds = Math.min(
      Math.round((Date.now() - startedAt) / 1000),
      waitDurationMs / 1000,
    );
    console.log(
      `Après ${elapsedSeconds} s : ${messages.length} messages accessibles.`,
    );
  }

  return messages;
}

const client = new Client({
  authStrategy: new LocalAuth({
    dataPath: "./.wwebjs_auth",
  }),
  puppeteer: {
    executablePath: "/usr/bin/google-chrome",
    headless: process.env.WHATSAPP_HEADLESS !== "false",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
    ],
    protocolTimeout: 300000,
  },
});

// Traitement à effectuer lorsque le client est prêt et connecté à WhatsApp
client.once("ready", async () => {
  whatsappState = "connected";
  console.log("Client prêt ! WhatsApp est connecté.");

  try {
    const chats = await client.getChats();
    const groups = chats.filter((chat: any) => chat.isGroup);

    // Traitement des messages non lus dans les chats privés
    const unreadChats = chats.filter(
      (chat: any) => !chat.isGroup && chat.unreadCount > 0,
    );
    for (const chat of unreadChats) {
      try {
        const messages = await chat.fetchMessages({
          limit: chat.unreadCount,
          fromMe: false,
        });
        for (const message of messages) {
          await replyToMessage(message);
        }
      } catch (error) {
        console.error(
          `Impossible de traiter les messages non lus de « ${chat.name} » :`,
          error,
        );
      }
    }

    if (groups.length === 0) {
      console.error("Aucun groupe WhatsApp disponible dans cette session.");
      return;
    }

    // Selection du groupe où télécharger les fichiers
    if (!groupId) {
      console.log("Groupes disponibles :");
      groups.forEach((group: any) =>
        console.log(`${group.name} : ${group.id._serialized}`),
      );

      if (!process.stdin.isTTY) {
        console.error(
          "Terminal interactif indisponible. Relancez avec WHATSAPP_GROUP_ID='identifiant-du-groupe'.",
        );
        return;
      }
      // Recuperation de l'identifiant du groupe si non défini dans les variables d'environnement
      const prompt = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });

      try {
        groupId = (
          await prompt.question(
            "Entre l’identifiant du groupe à télécharger : ",
          )
        ).trim();
      } finally {
        prompt.close();
      }
    }

    const group = groups.find((chat: any) => chat.id._serialized === groupId);
    if (!group) {
      console.error(`Identifiant de groupe introuvable : ${groupId}`);
      return;
    }

    // Création du dossier de téléchargement pour le groupe
    const groupFolder = path.join(downloadsPath, safeFileName(group.name));
    await fs.mkdir(groupFolder, { recursive: true });
    // Récupération des fichiers déjà téléchargés pour éviter les doublons
    for (const fileName of await fs.readdir(groupFolder)) {
      downloadedFiles.add(fileName);
    }
    console.log(
      `Récupération des fichiers disponibles de « ${group.name} »...`,
    );

    // Récupération de l'historique des messages du groupe associé à un fichier
    const messages = await loadGroupMessages(group);
    const mediaMessages = messages.filter(
      (message: WAWebJS.Message) => message.hasMedia,
    );
    console.log(
      `${messages.length} messages analysés ; ${mediaMessages.length} contiennent un média.`,
    );

    const stats = {
      downloaded: 0,
      alreadyExists: 0,
      unavailable: 0,
      failed: 0,
    };

    // Téléchargement des fichiers médias du groupe
    if (mediaMessages.length === 0) {
      console.log("Aucun fichier média dans l’historique accessible.");
    } else {
      showDownloadProgress(0, mediaMessages.length, stats);
      for (let index = 0; index < mediaMessages.length; index += 1) {
        const result = await downloadGroupMedia(
          mediaMessages[index],
          groupFolder,
          downloadedFiles,
        );
        if (result === "downloaded") stats.downloaded += 1;
        if (result === "already-exists" || result === "in-progress") {
          stats.alreadyExists += 1;
        }
        if (result === "unavailable") stats.unavailable += 1;
        if (result === "failed") stats.failed += 1;
        showDownloadProgress(index + 1, mediaMessages.length, stats);
      }
    }
    console.log("Récupération de l’historique terminée.");
  } catch (error) {
    console.error("Impossible de préparer/récupérer le groupe :", error);
  }
});

client.on("authenticated", () => {
  whatsappState = "authenticated";
  console.log("Authentification réussie.");
});

client.on("auth_failure", (message: string) => {
  whatsappState = "authentication_failed";
  console.error("Échec de l'authentification :", message);
});

// Gestion de l'événement de réception du QR code pour l'authentification
client.on("qr", (qr: string) => {
  whatsappState = "awaiting_qr";
  console.log(
    "QR Code reçu, veuillez le scanner avec votre application WhatsApp.",
  );
  qrcode.generate(qr, { small: true });
});

// Gestion de l'événement de réception des messages entrants
/*client.on("message", (message) => {
  console.log("De: " + message.from);
  console.log(message.body);
});*/

// Gestion de l'événement de réception des messages entrants avec médias dans le groupe
client.on("message", async (message: WAWebJS.Message) => {
  if (!groupId || message.from !== groupId || !message.hasMedia) {
    return;
  }

  try {
    const group = await client.getChatById(groupId);
    const groupFolder = path.join(downloadsPath, safeFileName(group.name));
    await fs.mkdir(groupFolder, { recursive: true });
    console.log(
      `Nouveau fichier détecté dans « ${group.name} »; téléchargement...`,
    );
    const result = await downloadGroupMedia(
      message,
      groupFolder,
      downloadedFiles,
    );
    if (result === "downloaded") {
      console.log(`Nouveau fichier téléchargé dans « ${group.name} ».`);
    }
  } catch (error) {
    console.error("Impossible d’enregistrer le fichier du groupe :", error);
  }
});

// Gestion de l'événement de réception des messages entrants pour répondre automatiquement
client.on("message", async (message: WAWebJS.Message) => {
  await replyToMessage(message);
});

client.on("disconnected", (reason: string) => {
  whatsappState = "disconnected";
  console.warn("Déconnecté de WhatsApp :", reason);
});

function startWhatsApp(): Promise<void> {
  if (initialization) {
    return initialization;
  }

  whatsappState = "starting";
  const startPromise = client.initialize().catch((error: unknown) => {
    whatsappState = "error";
    initialization = null;
    throw error;
  });
  initialization = startPromise;
  return startPromise;
}

async function stopWhatsApp(): Promise<void> {
  if (!initialization) {
    return;
  }

  await client.destroy();
  initialization = null;
  whatsappState = "stopped";
}

function getWhatsAppStatus(): {
  state: WhatsAppState;
  connected: boolean;
} {
  return {
    state: whatsappState,
    connected: whatsappState === "connected",
  };
}

module.exports = { startWhatsApp, stopWhatsApp, getWhatsAppStatus };
