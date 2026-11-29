const GEMINI_KEY_STORAGE = "trace_ai_gemini_key";
const ACCESS_TOKEN_STORAGE = "trace_ai_access_token";
const PREFS_STORAGE = "trace_ai_preferences";
const GALLERY_FALLBACK_STORAGE = "trace_ai_gallery_fallback";

const DB_NAME = "trace-ai-studio";
const DB_VERSION = 1;
const STORE_NAME = "artworks";
const MAX_GALLERY_ITEMS = 24;

export interface Credentials {
  apiKey: string | null;
  accessToken: string | null;
}

export interface UserPreferences {
  theme: "system" | "light" | "dark";
  model: string;
  customModel: string;
  styleId: string;
  brushSize: number;
  brushColor: string;
  pressureEnabled: boolean;
  autoGenerate: boolean;
  canvasSize: number;
}

export interface GalleryItem {
  id: string;
  createdAt: number;
  model: string;
  styleId: string;
  prompt: string;
  sketchDataUrl: string;
  outputDataUrl: string;
}

/**
 * Remove any legacy gemini_api_key cookie from the Val Town version to eliminate CSRF exposure.
 */
export function purgeLegacyApiKeyCookie(): void {
  if (typeof document === "undefined") return;
  if (document.cookie.includes("gemini_api_key=")) {
    document.cookie =
      "gemini_api_key=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Strict";
  }
}

export function loadCredentials(): Credentials {
  const apiKey =
    sessionStorage.getItem(GEMINI_KEY_STORAGE) ??
    localStorage.getItem(GEMINI_KEY_STORAGE);
  const accessToken =
    sessionStorage.getItem(ACCESS_TOKEN_STORAGE) ??
    localStorage.getItem(ACCESS_TOKEN_STORAGE);
  return {
    apiKey: apiKey?.trim() || null,
    accessToken: accessToken?.trim() || null,
  };
}

export function saveCredentials(
  creds: { apiKey?: string | null; accessToken?: string | null },
  remember: boolean,
): void {
  const target = remember ? localStorage : sessionStorage;
  const other = remember ? sessionStorage : localStorage;

  if (creds.apiKey !== undefined) {
    other.removeItem(GEMINI_KEY_STORAGE);
    if (creds.apiKey && creds.apiKey.trim()) {
      target.setItem(GEMINI_KEY_STORAGE, creds.apiKey.trim());
    } else {
      target.removeItem(GEMINI_KEY_STORAGE);
    }
  }

  if (creds.accessToken !== undefined) {
    other.removeItem(ACCESS_TOKEN_STORAGE);
    if (creds.accessToken && creds.accessToken.trim()) {
      target.setItem(ACCESS_TOKEN_STORAGE, creds.accessToken.trim());
    } else {
      target.removeItem(ACCESS_TOKEN_STORAGE);
    }
  }
}

export function clearCredentials(): void {
  localStorage.removeItem(GEMINI_KEY_STORAGE);
  sessionStorage.removeItem(GEMINI_KEY_STORAGE);
  localStorage.removeItem(ACCESS_TOKEN_STORAGE);
  sessionStorage.removeItem(ACCESS_TOKEN_STORAGE);
  purgeLegacyApiKeyCookie();
}

export function isApiKeyRemembered(): boolean {
  return localStorage.getItem(GEMINI_KEY_STORAGE) !== null;
}

export function loadPreferences(defaults: UserPreferences): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors for preferences
  }
}

function openGalleryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB error"));
  });
}

export async function listGalleryItems(): Promise<GalleryItem[]> {
  try {
    const db = await openGalleryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as GalleryItem[]).sort(
          (a, b) => b.createdAt - a.createdAt,
        );
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(GALLERY_FALLBACK_STORAGE);
      if (!raw) return [];
      const items = JSON.parse(raw) as GalleryItem[];
      return items.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  }
}

export async function saveGalleryItem(item: GalleryItem): Promise<GalleryItem[]> {
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const items = await listGalleryItems();
    if (items.length > MAX_GALLERY_ITEMS) {
      const toDelete = items.slice(MAX_GALLERY_ITEMS);
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const old of toDelete) {
        store.delete(old.id);
      }
    }
    return items.slice(0, MAX_GALLERY_ITEMS);
  } catch {
    const existing = await listGalleryItems();
    const updated = [item, ...existing.filter((x) => x.id !== item.id)].slice(
      0,
      8,
    );
    try {
      localStorage.setItem(GALLERY_FALLBACK_STORAGE, JSON.stringify(updated));
    } catch {
      // Ignore quota exceeded
    }
    return updated;
  }
}

export async function deleteGalleryItem(id: string): Promise<GalleryItem[]> {
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return await listGalleryItems();
  } catch {
    const existing = await listGalleryItems();
    const updated = existing.filter((item) => item.id !== id);
    try {
      localStorage.setItem(GALLERY_FALLBACK_STORAGE, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    return updated;
  }
}

export async function clearGalleryItems(): Promise<void> {
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.removeItem(GALLERY_FALLBACK_STORAGE);
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
