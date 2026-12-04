import { useAppState } from "../state/appStore";

/** Edge control shown when the sidebar is closed so it can be opened without the keyboard. */
export function SidebarOpenTab() {
  const { toggleSidebar, settings } = useAppState();
  if (settings.sidebarOpen) return null;

  return (
    <button
      type="button"
      className="sidebar-open-tab"
      aria-label="Open sidebar"
      title="Open sidebar (Ctrl+B)"
      onClick={toggleSidebar}
    >
      <span aria-hidden="true">›</span>
    </button>
  );
}
