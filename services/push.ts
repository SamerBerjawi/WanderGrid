/** Client helpers for optional Web Push notifications (iOS 16.4+, iPadOS 16.4+, macOS Safari 16+, Chromium). */
import { dataService } from './dataService';

export interface PushStatus {
  supported: boolean;
  configured: boolean;
  publicKey?: string;
  subscribed: boolean;
  count: number;
}

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

const authHeaders = (): Record<string, string> => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('wandergrid_session_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(init.headers as Record<string, string> || {}),
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}

export async function getPushStatus(): Promise<PushStatus | null> {
  if (!dataService.isDatabaseMode() || !isPushSupported()) return null;
  try {
    return await api<PushStatus>('/push/status');
  } catch {
    return null;
  }
}

export async function subscribeToPush(publicKey: string): Promise<void> {
  if (!isPushSupported()) throw new Error('Push notifications are not supported in this browser.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    }));
  await api('/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
}

export async function unsubscribeFromPush(): Promise<void> {
  if (!isPushSupported()) return;
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  const endpoint = sub?.endpoint;
  if (sub) await sub.unsubscribe().catch(() => false);
  await api('/push/subscribe', {
    method: 'DELETE',
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });
}

export async function sendTestPush(): Promise<{ sent: number; failed: number; pruned: number }> {
  return api('/push/test', { method: 'POST', body: '{}' });
}
