import { create } from "zustand";
import { persist } from "zustand/middleware";

export type RecordView = "table" | "cards";

interface UIState {
  isSidebarCollapsed: boolean;
  isMobileDrawerOpen: boolean;
  /** The page and action search (Ctrl/Cmd K). Opened from the sidebar or the phone bar. */
  isCommandMenuOpen: boolean;
  setCommandMenuOpen: (open: boolean) => void;
  /** "What happened?": the shared record picker lives in the app shell, not in a route. */
  isRecordPickerOpen: boolean;
  /** How desktop lists are shown. Phones always get cards. */
  recordView: RecordView;
  setRecordView: (view: RecordView) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
  toggleSidebar: () => void;
  toggleMobileDrawer: () => void;
  setMobileDrawerOpen: (open: boolean) => void;
  openRecordPicker: () => void;
  closeRecordPicker: () => void;
}

/** Layout preferences only. The light/dark choice is owned by next-themes. */
export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      isSidebarCollapsed: false,
      isMobileDrawerOpen: false,
      isCommandMenuOpen: false,
      setCommandMenuOpen: (isCommandMenuOpen) => set({ isCommandMenuOpen }),
      isRecordPickerOpen: false,
      recordView: "table",
      setRecordView: (recordView) => set({ recordView }),
      pageSize: 25,
      setPageSize: (pageSize) => set({ pageSize }),
      toggleSidebar: () => set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
      toggleMobileDrawer: () => set((state) => ({ isMobileDrawerOpen: !state.isMobileDrawerOpen })),
      setMobileDrawerOpen: (open) => set({ isMobileDrawerOpen: open }),
      openRecordPicker: () => set({ isRecordPickerOpen: true }),
      closeRecordPicker: () => set({ isRecordPickerOpen: false }),
    }),
    {
      name: "rekordly-ui-preferences",
      partialize: (state) => ({
        isSidebarCollapsed: state.isSidebarCollapsed,
        recordView: state.recordView,
        pageSize: state.pageSize,
      }),
    },
  ),
);
