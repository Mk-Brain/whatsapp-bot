import axios from "axios";

export interface WhatsAppStatus {
  state: string;
  connected: boolean;
}

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "",
});

export async function getWhatsAppStatus(): Promise<WhatsAppStatus> {
  const { data } = await api.get<WhatsAppStatus>("/api/whatsapp/status");
  return data;
}
