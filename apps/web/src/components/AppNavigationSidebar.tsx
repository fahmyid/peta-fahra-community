import {
  LayoutDashboard,
  ListChecks,
  Settings,
  Share2,
  UserCircle2,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import { NavigationTabs, type NavigationTabItem } from './NavigationTabs';
import type { AppTab } from '../lib/appNavigation';

const APP_NAVIGATION_ITEMS: readonly NavigationTabItem<AppTab>[] = [
  { id: 'dashboard', label: 'Peta Saya', href: '/app/dashboard', icon: <LayoutDashboard size={17} /> },
  { id: 'favorites', label: 'Favorit', href: '/app/favorites', icon: <ListChecks size={17} /> },
  { id: 'share', label: 'Bagikan', href: '/app/share', icon: <Share2 size={17} /> },
  { id: 'user', label: 'Pengguna', href: '/app/user', icon: <UserCircle2 size={17} /> },
  { id: 'setting', label: 'Pengaturan', href: '/app/setting', icon: <Settings size={17} /> },
];

interface AppNavigationSidebarProps {
  activeTab: AppTab;
  onNavigate: (path: string) => void;
  appearanceMode?: 'light' | 'dark' | 'system';
  onAppearanceChange?: (mode: 'light' | 'dark' | 'system') => void;
}

export function AppNavigationSidebar({ activeTab, onNavigate, appearanceMode = 'system', onAppearanceChange = () => undefined }: AppNavigationSidebarProps) {
  return (
    <div className="app-primary-sidebar-shell">
      <NavigationTabs
        items={APP_NAVIGATION_ITEMS}
        activeId={activeTab}
        onSelect={(tab) => {
          onNavigate(APP_NAVIGATION_ITEMS.find((item) => item.id === tab)?.href ?? '/app/dashboard');
        }}
        ariaLabel="Navigasi utama aplikasi"
        className="app-primary-sidebar"
        orientation="vertical"
      />
      <div className="sidebar-theme-switcher" role="group" aria-label="Tema aplikasi">
        <span className="sidebar-theme-label">Tema</span>
        {([['light', Sun, 'Terang'], ['dark', Moon, 'Gelap'], ['system', Monitor, 'Sistem']] as const).map(([mode, Icon, label]) => (
          <button key={mode} type="button" className="sidebar-theme-button" aria-label={`Gunakan tema ${label}`} aria-pressed={appearanceMode === mode} title={label} onClick={() => onAppearanceChange(mode)}>
            <Icon size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}
