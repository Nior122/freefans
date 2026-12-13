import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
import { Home, User, Settings, PlusCircle, Search, LogOut, Menu, X, Heart, Hash, MoreHorizontal } from 'lucide-react';
import { ProfilePage } from './ProfilePage';
import { AdminPanel } from './AdminPanel';
import { HomePage } from './HomePage';
import { AuthPage } from './AuthPage';
import { SearchPage, HashtagsPage, MorePage } from './ExtraPages';
import { HelpPage, TermsPage, PrivacyPage } from './LegalPages';
import { MockDataProvider, useMockData } from '../services/mockData';
import { AdvertSlot } from './AdvertSlot';
import { ThemeToggle } from './ThemeToggle';
import { TelegramButton, TelegramButtonCompact } from './TelegramButton';

// Navigation Component
const Navbar = () => {
  const [isOpen, setIsOpen] = useState(false);
  const location = useLocation();
  const { user, logout } = useMockData();

  const navItems = [
    // Trailing slashes match the canonical URLs (Cloudflare Pages serves
    // /route/ and 308-redirects /route), so internal links never redirect.
    { name: 'Home', icon: Home, path: '/' },
    { name: 'Search', icon: Search, path: '/search/' },
    { name: 'Hashtags', icon: Hash, path: '/hashtags/' },
    ...(user ? [{ name: 'Favorites', icon: Heart, path: '/favorites/' }] : []),
    { name: 'More', icon: MoreHorizontal, path: '/more/' },
  ];

  return (
    <>
      {/* Mobile Header */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-50 bg-white border-b border-red-200 dark:bg-black dark:border-red-900/50 px-4 py-3 flex items-center justify-between">
        <Link to="/" aria-label="FA home" className="flex items-center gap-2">
          <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-red-600 to-red-400">
            FA
          </span>
        </Link>
        <div className="flex items-center gap-1">
          {/* In the header row rather than floating over the page: a fixed
              button would sit on top of the advert slot and the menu button. */}
          <TelegramButtonCompact />
          <ThemeToggle />
          <button onClick={() => setIsOpen(!isOpen)} className="p-2 text-red-500" aria-label={isOpen ? 'Close menu' : 'Open menu'}>
            {isOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Sidebar / Drawer */}
      <nav className={`
        fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-red-200 dark:bg-black dark:border-red-900/40 transform transition-transform duration-300 ease-in-out
        md:translate-x-0 md:static md:h-screen
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
        <div className="flex flex-col h-full">
          <div className="p-6 hidden md:block">
            <Link to="/" aria-label="FA home" className="flex items-center gap-2.5">
              <span className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-red-600 to-red-400">
                FA
              </span>
            </Link>
          </div>

          <div className="flex-1 px-4 space-y-2 mt-16 md:mt-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                (item.path === '/'
                  ? location.pathname === '/' || location.pathname === ''
                  : location.pathname.replace(/\/+$/, '') === item.path.replace(/\/+$/, ''));
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setIsOpen(false)}
                  className={`flex items-center space-x-3 px-4 py-3 rounded-xl transition-colors ${
                    isActive 
                      ? 'bg-red-100 text-red-600 font-medium dark:bg-red-900/30 dark:text-red-400' 
                      : 'text-slate-600 hover:bg-red-50 hover:text-red-600 dark:text-gray-400 dark:hover:bg-red-900/20 dark:hover:text-red-400'
                  }`}
                >
                  <Icon size={20} />
                  <span>{item.name}</span>
                </Link>
              );
            })}
          </div>

          {!/^\/(admin|auth)(\/|$)/.test(location.pathname) && (
            <div className="hidden px-4 pb-4 lg:block">
              <AdvertSlot placement="sidebar" limit={1} />
            </div>
          )}

          {/* Desktop theme switch. The mobile equivalent lives in the header
              above, which is the only chrome visible at that width. */}
          <div className="hidden px-4 pb-2 md:block">
            <ThemeToggle className="w-full justify-center" />
          </div>

          <div className="p-4 border-t border-red-200 dark:border-red-900/40">
            {user ? (
              <div className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center space-x-2">
                  <div className="w-8 h-8 rounded-full bg-red-900/40 flex items-center justify-center text-red-400 font-bold">
                    {user.email[0].toUpperCase()}
                  </div>
                  <div className="text-sm">
                    <p className="font-medium text-slate-800 dark:text-gray-200">{user.email.split('@')[0]}</p>
                    <p className="text-xs text-slate-500 capitalize dark:text-gray-500">{user.role.toLowerCase()}</p>
                  </div>
                </div>
                <button onClick={logout} className="text-slate-400 hover:text-red-500 dark:text-gray-500">
                  <LogOut size={18} />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </nav>

      {/* Overlay for mobile */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/70 z-30 md:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}
    </>
  );
};

const GlobalAdverts = () => {
  const location = useLocation();
  if (/^\/(admin|auth)(\/|$)/.test(location.pathname)) return null;
  return <AdvertSlot placement="global" />;
};

/**
 * Desktop-only Telegram button, pinned to the top-right corner.
 *
 * Rendered as its own row in the layout rather than inside the sidebar, because
 * the sidebar is `md:static` and does not own the right edge of the viewport.
 * Hidden below `md` - the mobile header carries the compact version, and two
 * buttons at once would be clutter.
 */
const DesktopTopBar = () => {
  const location = useLocation();
  if (/^\/(admin|auth)(\/|$)/.test(location.pathname)) return null;
  return (
    <div className="pointer-events-none fixed left-0 right-0 top-0 z-30 hidden md:block">
      <div className="flex justify-end pr-4 pt-4 md:pl-64">
        <TelegramButton className="pointer-events-auto" />
      </div>
    </div>
  );
};

// Layout Wrapper
const Layout = ({ children }: { children?: React.ReactNode }) => {
  const location = useLocation();
  /**
   * The desktop Telegram bar is fixed, so it is out of the flow and the page
   * below it does not know it is there. Reserving the height here is what stops
   * it overlapping the top of the content on a narrow desktop window, where the
   * main column fills the available width. Only applied where the bar renders.
   */
  const hasTopBar = !/^\/(admin|auth)(\/|$)/.test(location.pathname);
  return (
    /**
     * Global adverts render *outside* the flex row.
     *
     * A social bar or popunder injects its own fixed/absolute markup into
     * whatever element it is given. Rendered as a child of this flex container
     * it became a flex item in a row, which is not a page layer: the vendor's
     * own CSS had to fight the layout to place it, and anything that sized
     * itself from its parent got a zero-width cell. As a sibling of the row it
     * is a plain block in the normal flow, which is the context those tags are
     * written for, and the empty container takes no space.
     */
    <>
      <GlobalAdverts />
      {/* Desktop top bar: the Telegram button, top-right, on every page.
          `right-64` clears the 16rem sidebar so it never lands on the nav.
          It sits below the sidebar in z-order (z-30 vs z-40) so a slide-over
          always wins, and it is absent on /admin and /auth where a support
          link in the operator's workspace is just noise. */}
      <DesktopTopBar />
      <div className="flex min-h-screen bg-white dark:bg-black">
        <Navbar />
        <main className={`flex-1 w-full max-w-full md:max-w-[calc(100vw-16rem)] min-h-screen overflow-x-hidden pt-16 ${hasTopBar ? 'md:pt-14' : 'md:pt-0'}`}>
          {children}
        </main>
      </div>
    </>
  );
};

const ProtectedRoute = ({ children }: { children?: React.ReactNode }) => {
  const { user } = useMockData();

  if (!user) return <Navigate to="/auth/" replace />;

  return <>{children}</>;
};

export default function App() {
  useEffect(() => {
    const blockContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const blockMediaDrag = (event: DragEvent) => {
      if (event.target instanceof HTMLImageElement || event.target instanceof HTMLVideoElement) {
        event.preventDefault();
      }
    };

    const blockSaveShortcuts = (event: KeyboardEvent) => {
      const commandKey = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Prevent the most common browser save/view-source shortcuts.
      if (commandKey && (key === 's' || key === 'u')) {
        event.preventDefault();
      }
    };

    document.addEventListener('contextmenu', blockContextMenu, true);
    document.addEventListener('dragstart', blockMediaDrag, true);
    document.addEventListener('keydown', blockSaveShortcuts, true);

    return () => {
      document.removeEventListener('contextmenu', blockContextMenu, true);
      document.removeEventListener('dragstart', blockMediaDrag, true);
      document.removeEventListener('keydown', blockSaveShortcuts, true);
    };
  }, []);

  return (
    <MockDataProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/hashtags" element={<HashtagsPage />} />
            <Route path="/more" element={<MorePage />} />
            {/* Support and policy pages. /more/ has always linked to these; before
                this they fell through to the catch-all redirect, so a creator
                looking for the removal instructions got the homepage. */}
            <Route path="/help" element={<HelpPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            {/* Trailing-slash variants: prerendered URLs are /help/, and a canonical
                that 404s into a redirect is a worse experience than a duplicate. */}
            <Route path="/help/" element={<HelpPage />} />
            <Route path="/terms/" element={<TermsPage />} />
            <Route path="/privacy/" element={<PrivacyPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/profile/:id" element={<ProfilePage />} />
            <Route path="/favorites" element={
              <ProtectedRoute>
                <HomePage showFavoritesOnly />
              </ProtectedRoute>
            } />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </MockDataProvider>
  );
}