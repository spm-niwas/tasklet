import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FlaskConical, Plus, Power, Settings, Trash2 } from 'lucide-react';
import type { UserProfile } from '../types';

interface HeaderProps {
  user: UserProfile;
  isPreviewMode: boolean;
  isSandbox: boolean;
  logoUrl?: string | null;
  onGoHome: () => void;
  onOpenAddModal: () => void;
  onClearSandboxData?: () => void;
  onLogout: () => void;
}

export function Header({
  user,
  isPreviewMode,
  isSandbox,
  logoUrl,
  onGoHome,
  onOpenAddModal,
  onClearSandboxData,
  onLogout,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [user.photoURL]);

  useEffect(() => {
    setLogoError(false);
  }, [logoUrl]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const initial = (user.name || user.email || 'N').charAt(0).toUpperCase();

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="w-full px-4 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-4">
        {/* Brand Zone */}
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onGoHome();
          }}
          aria-label="Go to NIWAS Tasklet home screen"
          title="Go to home screen"
          className="flex items-center gap-2.5 shrink-0 text-left rounded-xl py-0.5 pr-1.5 -ml-1 pl-1 hover:opacity-85 active:opacity-75 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          {logoUrl && !logoError ? (
            <img
              src={logoUrl}
              alt="NIWAS Tasklet logo"
              onError={() => setLogoError(true)}
              className="w-9 h-9 object-contain rounded-xl border border-slate-200 bg-white p-0.5 shadow-xs shrink-0"
            />
          ) : (
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0 ${
                isSandbox
                  ? 'bg-amber-600 shadow-amber-600/20'
                  : 'bg-emerald-600 shadow-emerald-600/20'
              }`}
            >
              {isSandbox ? (
                <FlaskConical className="w-5 h-5" strokeWidth={2.2} />
              ) : (
                <CheckCircle2 className="w-5 h-5" strokeWidth={2.2} />
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              NIWAS Tasklet
            </span>
            {isSandbox && (
              <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold whitespace-nowrap">
                Sandbox
              </span>
            )}
          </div>
        </button>

        {/* Actions Zone */}
        <div className="flex items-center gap-2 shrink-0">
          {!user.isAdmin && (
            <button
              type="button"
              onClick={onOpenAddModal}
              className="px-3.5 sm:px-4 py-2 sm:py-2.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-sm shadow-emerald-600/20 transition flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={2.4} />
              <span className="sm:hidden">Add</span>
              <span className="hidden sm:inline">Add Tasklet</span>
            </button>
          )}

          {/* Settings Gear Dropdown */}
          <div className="relative" ref={menuContainerRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Account Settings"
              aria-expanded={menuOpen}
              className="p-2.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-xl transition flex items-center justify-center cursor-pointer"
            >
              <Settings className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-[calc(100vw-2rem)] max-w-xs sm:w-72 bg-white rounded-2xl border border-slate-200 shadow-xl py-4 px-4 z-50">
                <div className="flex items-start gap-3 pb-3.5 border-b border-slate-100">
                  <div className="relative shrink-0">
                    <div
                      className={`w-11 h-11 rounded-full text-white font-bold text-sm flex items-center justify-center overflow-hidden ${
                        isSandbox ? 'bg-amber-600' : 'bg-emerald-600'
                      }`}
                    >
                      {user.photoURL && !imgFailed ? (
                        <img
                          src={user.photoURL}
                          alt={user.name}
                          referrerPolicy="no-referrer"
                          onError={() => setImgFailed(true)}
                          className="w-full h-full object-cover rounded-full"
                        />
                      ) : (
                        <span>{initial}</span>
                      )}
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 truncate">{user.name}</p>
                    <p className="text-xs text-slate-500 truncate">{user.email}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {isSandbox ? 'Practice User' : user.isAdmin ? 'Admin' : 'Team Member'}
                      {isPreviewMode ? ' · Design Preview' : ''}
                    </p>
                  </div>
                </div>

                <div className="pt-2.5 flex items-center justify-between gap-2">
                  {isSandbox && onClearSandboxData ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onClearSandboxData();
                      }}
                      className="px-3 py-2 rounded-xl text-amber-700 hover:bg-amber-50 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Clear My Junk</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout();
                    }}
                    title="Logout"
                    aria-label="Logout"
                    className="w-9 h-9 rounded-full bg-rose-50 hover:bg-rose-100 active:bg-rose-200/70 border border-rose-200/80 text-rose-600 transition flex items-center justify-center shrink-0 ml-auto cursor-pointer focus-visible:outline-2 focus-visible:outline-rose-600"
                  >
                    <Power className="w-4 h-4" strokeWidth={2.2} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {isSandbox && (
        <div className="w-full px-4 sm:px-6 py-1.5 bg-amber-50/90 border-t border-amber-200/80 flex items-center justify-between gap-3 text-xs text-amber-900">
          <span className="truncate font-medium">
            Practice Sandbox · Auto-clears users & tasklets daily at 12:00 AM IST · No emails are sent
          </span>
          <a
            href="/"
            className="font-semibold text-amber-800 hover:text-amber-950 underline underline-offset-2 whitespace-nowrap shrink-0"
          >
            Live Portal
          </a>
        </div>
      )}
    </header>
  );
}
