import React, { useEffect } from 'react';
import { Outlet, useLocation, Link } from 'react-router-dom';
import { Home as HomeIcon, BookHeart, Map as MapIcon, Settings as SettingsIcon, RefreshCw, CloudOff, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSync } from '@/lib/SyncContext';
import AlarmWatcher from '@/components/AlarmWatcher';
import ReminderWatcher from '@/components/ReminderWatcher';
import AlarmPermissionDialog from '@/components/AlarmPermissionDialog';
import { toast } from '@/components/ui/use-toast';
import { shrinkStoredPhotos, shrinkStoredPhotosOnce } from '@/lib/imageCompress';

const navItems = [
  { to: '/', icon: HomeIcon, label: 'home' },
  { to: '/journal', icon: BookHeart, label: 'journal' },
  { to: '/map', icon: MapIcon, label: 'map' },
  { to: '/settings', icon: SettingsIcon, label: 'settings' },
];

export default function Layout() {
  const location = useLocation();
  const { syncState } = useSync();

  const showIndicator = syncState === 'syncing' || syncState === 'offline';

  // photos saved before they were resized are what filled the browser storage up: shrink them once, in the background
  useEffect(() => { shrinkStoredPhotosOnce().catch(() => {}); }, []);

  // a save that doesn't fit in the browser storage used to vanish without a word — say so, and free up space
  useEffect(() => {
    let last = 0;
    const onFull = () => {
      const now = Date.now();
      if (now - last < 4000) return;
      last = now;
      toast({
        variant: 'destructive',
        title: 'couldn’t save that — storage is full',
        description: 'the last change wasn’t kept. i’m shrinking older photos to make room; try again in a few seconds. very large videos or files can’t be stored here.',
      });
      shrinkStoredPhotos().catch(() => {});
    };
    window.addEventListener('retrolist:storage-full', onFull);
    return () => window.removeEventListener('retrolist:storage-full', onFull);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {showIndicator && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-muted/90 backdrop-blur text-[10px] text-muted-foreground lowercase animate-fade-in pointer-events-none">
          {syncState === 'syncing' ? (
            <>
              <RefreshCw className="w-3 h-3 animate-spin" />
              syncing
            </>
          ) : (
            <>
              <CloudOff className="w-3 h-3" />
              offline
            </>
          )}
        </div>
      )}
      <main className="pb-24 min-h-screen">
        <Outlet />
      </main>
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-background/80 backdrop-blur-xl border-t border-border">
        <div
          className="flex items-center justify-around px-2"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          {navItems.map(({ to, icon: Icon, label }) => {
            const active = to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);
            return (
              <Link
                key={to}
                to={to}
                className="touch-44 flex flex-col items-center justify-center gap-0.5 px-4 py-2 icon-no-select transition-colors"
              >
                <Icon
                  className={cn(
                    'w-5 h-5 transition-all',
                    active ? 'text-foreground scale-110' : 'text-muted-foreground'
                  )}
                  strokeWidth={active ? 2.5 : 2}
                />
                <span
                  className={cn(
                    'text-[10px] font-medium transition-colors',
                    active ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
      <AlarmWatcher />
      <ReminderWatcher />
      <AlarmPermissionDialog />
    </div>
  );
}