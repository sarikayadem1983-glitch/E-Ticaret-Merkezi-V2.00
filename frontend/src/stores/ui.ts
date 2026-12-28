import { create } from 'zustand';

const MOTION_KEY = 'em-motion-paused';

/** Client-only UI state. Server data lives in TanStack Query, never here. */
interface UiState {
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /** Dalga ve bant hareketi durduruldu mu. */
  motionPaused: boolean;
  toggleMotion: () => void;
  /** Saklanan seçimi okur; ilk çizimden sonra çağrılır (sunucu çıktısıyla fark oluşmaz). */
  loadMotion: () => void;
}

export const useUi = create<UiState>((set, get) => ({
  mobileNavOpen: false,
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  motionPaused: false,
  toggleMotion: () => {
    const motionPaused = !get().motionPaused;
    set({ motionPaused });
    try {
      localStorage.setItem(MOTION_KEY, motionPaused ? '1' : '0');
    } catch {
      // Depolama kapalı: seçim yalnız bu sayfa açıkken geçerlidir.
    }
  },
  loadMotion: () => {
    try {
      set({ motionPaused: localStorage.getItem(MOTION_KEY) === '1' });
    } catch {
      // Depolama kapalı: varsayılan kalır.
    }
  },
}));
