import React, { useState, useEffect } from 'react';
import { Library, Disc, Search, LogIn, LogOut, Sun, Moon, GraduationCap, Newspaper, Wrench, AudioLines } from 'lucide-react';
import { View } from '../types';
import { version } from '../package.json';
import { useI18n } from '../context/I18nContext';
import type { TranslationKey } from '../i18n/translations';
import { llmStorage } from '../services/llm/storage';
// Le logo est dessine par AnimatedLogo, avec le meme trace que le favicon de l'onglet (app/favicon.svg) ;
// AnimatedLogo.test.tsx verifie que les deux restent identiques.
import { AnimatedLogo } from './AnimatedLogo';
import { engineAbsence, watchEngine } from '../services/engineStatus';
import { aiCoverStorage } from '../services/cover/settings';
import { modelsApi } from '../services/modelsApi';

interface SidebarProps {
  currentView: View;
  onNavigate: (view: View) => void;
  // Clic sur le logo : renvoie vers la page d'accueil reelle de l'app (le
  // profil de l'utilisateur, voir OPEN_ON_PROFILE dans App.tsx), pas vers
  // 'create'. Sidebar n'a pas besoin de savoir COMMENT on y revient (nom
  // d'utilisateur, route), juste de declencher l'action au clic.
  onNavigateHome?: () => void;
  // Une generation en cours : le logo rejoue son animation en boucle.
  isGenerating?: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  user?: { username: string; isAdmin?: boolean; avatar_url?: string } | null;
  onLogin?: () => void;
  onLogout?: () => void;
  onOpenSettings?: () => void;
  isOpen?: boolean;
  onToggle?: () => void;
}

/** Données renvoyées par /api/generate/system-info et /model-status. */
interface SystemInfo {
  stopped?: 'failed' | 'training';
  gpu?: string;
  gpu_temp?: number;
  gpu_util?: number;
  cpu_util?: number;
  vram_used?: number;
  vram_total?: number;
  /** cuda, rocm, xpu or cpu. AMD and Intel cards have no live readings (nvidia-smi only): name and memory from the profile. */
  gpu_backend?: string;
  ram_used?: number;
  ram_total?: number;
  activeModel?: string;
  activeLmModel?: string;
  activeLmBackend?: string;
  /** 'loading' | 'unloading' pendant un changement de modèle */
  state?: string;
  connected?: boolean;
  backendDown?: boolean;
  /** VRAM optimisations, as /api/generate/system-info reports them (models.ts: activeOffloadToCpu, activeChunkedFfn, activePinnedMemory). */
  offloadToCpu?: boolean;
  /** Feed-forward chunk size (2 by default): the badge shows when it is above 1. */
  chunkedFfn?: number;
  pinnedMemory?: boolean;
}

/**
 * Couleur du voyant d'état, partagée par les trois indicateurs (widget replié,
 * ligne de connexion, ligne LM) — une seule source de vérité.
 */
const dotColor = (info: SystemInfo): string =>
  info.backendDown || info.stopped === 'failed' ? 'bg-red-500' :
  info.state === 'loading' || info.state === 'unloading' ? 'bg-orange-400 animate-pulse' :
  info.connected ? 'bg-green-600' :
  'bg-yellow-500 animate-pulse';

/** Texte explicatif au survol, cohérent avec dotColor(). */
const stateLabel = (info: SystemInfo, t: (key: TranslationKey) => string): string =>
  info.backendDown ? t('stateBackendStopped') :
  info.state === 'loading' ? t('modelLoading') :
  info.state === 'unloading' ? t('stateModelUnloading') :
  info.connected ? t('stateServiceReady') :
  t(engineAbsence(info.stopped));

const SystemWidget: React.FC<{ isOpen?: boolean }> = ({ isOpen }) => {
  const { t } = useI18n();
  const [machine, setMachine] = useState<SystemInfo>({});
  const [engine, setEngine] = useState<SystemInfo>({});
  const info: SystemInfo = { ...machine, ...engine };
  const [hidden, setHidden] = useState(() => localStorage.getItem('hide-system-widget') === '1');

  useEffect(() => watchEngine((status) => setEngine(status ? { ...status, backendDown: false } : { backendDown: true }), { now: true }), []);
  useEffect(() => {
    const read = () => {
      modelsApi.machine().then(setMachine).catch(() => setMachine({}));
    };
    read();
    const id = setInterval(read, 3000);
    return () => clearInterval(id);
  }, []);

  // AMD or Intel card: no live readings, so no use or load is shown (a dash, not 0).
  const noLiveReadings = info.gpu_backend === 'rocm' || info.gpu_backend === 'xpu';
  const vramPct = info.vram_total && !noLiveReadings ? Math.round(((info.vram_used ?? 0) / info.vram_total) * 100) : 0;
  const ramPct = info.ram_total ? Math.round(((info.ram_used ?? 0) / info.ram_total) * 100) : 0;
  const modelShort = (info.activeModel || '').replace('acestep-v15-', '').replace('marcorez8/', '');
  const lmShort = (info.activeLmModel || '').replace('acestep-5Hz-lm-', '');
  const lmBackend = info.activeLmBackend || '';

  // OpenRouter status — derive on each poll tick (cheap localStorage reads)
  const [orTick, setOrTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setOrTick(t => t + 1), 3000); return () => clearInterval(i); }, []);
  const orEnabled = llmStorage.getUseOpenRouter() === true;
  const orCfg = orEnabled ? llmStorage.getOpenRouter() : null;
  const orReady = !!(orCfg && orCfg.apiKey && orCfg.model);
  const orModelShort = orReady ? (orCfg!.model.length > 24 ? orCfg!.model.split('/').pop()! : orCfg!.model) : '';

  // Local AI cover status (independent of LLM provider): the browser preference read on each tick.
  const imgEnabled = aiCoverStorage.get();
  void orTick; // re-renders only — values come straight from storage

  if (!isOpen) {
    return (
      <button onClick={() => { setHidden(!hidden); localStorage.setItem('hide-system-widget', hidden ? '0' : '1'); }}
        className="flex flex-col items-center gap-1 py-2 w-full hover:bg-zinc-200 dark:hover:bg-white/5 rounded-lg transition-colors"
        title={`${info.gpu || 'GPU'} | VRAM ${vramPct}% | ${modelShort}`}>
        <div className={`w-2 h-2 rounded-full ${dotColor(info)}`}></div>
        <div className="w-6 h-1 bg-zinc-300 dark:bg-zinc-700 rounded-full overflow-hidden">
          <div className="h-full bg-zinc-500 rounded-full" style={{ width: `${vramPct}%` }}></div>
        </div>
      </button>
    );
  }

  if (hidden) {
    return (
      <button onClick={() => { setHidden(false); localStorage.setItem('hide-system-widget', '0'); }}
        className="px-3 py-1.5 text-[9px] text-zinc-600 hover:text-zinc-600 dark:hover:text-zinc-400 transition-colors">
        {t('monitoring') || 'Monitoring'}
      </button>
    );
  }

  const Bar = ({ value }: { value: number }) => (
    <div className="flex-1 h-1 bg-zinc-300 dark:bg-zinc-800 rounded-full overflow-hidden">
      <div className="h-full bg-zinc-500 rounded-full transition-all duration-500" style={{ width: `${value}%` }}></div>
    </div>
  );

  return (
    <div className="px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-900/50 text-[10px] space-y-1.5">
      {/* GPU */}
      <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-500">
        <span className="truncate">{(info.gpu || 'GPU').replace('NVIDIA GeForce ', '')}</span>
        {(info.gpu_temp ?? 0) > 0 && <span className="tabular-nums">{info.gpu_temp}°C</span>}
      </div>

      {/* VRAM */}
      <div className="flex items-center gap-2 text-zinc-600">
        <span className="w-8">VRAM</span>
        <Bar value={vramPct} />
        <span className="tabular-nums text-zinc-600 dark:text-zinc-500 w-14 text-right">{noLiveReadings ? '—' : (info.vram_used || 0).toFixed(1)}/{(info.vram_total || 0).toFixed(0)}</span>
      </div>

      {/* RAM */}
      <div className="flex items-center gap-2 text-zinc-600">
        <span className="w-8">RAM</span>
        <Bar value={ramPct} />
        <span className="tabular-nums text-zinc-600 dark:text-zinc-500 w-14 text-right">{(info.ram_used || 0).toFixed(0)}/{(info.ram_total || 0).toFixed(0)}</span>
      </div>

      {/* GPU Load */}
      <div className="flex items-center gap-2 text-zinc-600">
        <span className="w-8">GPU</span>
        <Bar value={info.gpu_util || 0} />
        <span className="tabular-nums text-zinc-600 dark:text-zinc-500 w-14 text-right">{noLiveReadings ? '—' : `${info.gpu_util || 0}%`}</span>
      </div>

      {/* CPU Load */}
      <div className="flex items-center gap-2 text-zinc-600">
        <span className="w-8">CPU</span>
        <Bar value={info.cpu_util || 0} />
        <span className="tabular-nums text-zinc-600 dark:text-zinc-500 w-14 text-right">{info.cpu_util || 0}%</span>
      </div>

      {/* Connection + Model */}
      <div className="flex items-center justify-between text-zinc-600 pt-1 border-t border-zinc-200 dark:border-zinc-800">
        <span className="flex items-center gap-1">
          <span className={`w-1.5 h-1.5 rounded-full ${dotColor(info)}`}></span>
          <span className="text-[9px]">{
            info.backendDown ? (t('backendOff') || 'Backend off') :
            info.state === 'loading' ? (t('modelLoading') || 'Loading...') :
            info.state === 'unloading' ? (t('modelUnloading') || 'Unloading...') :
            info.connected ? (t('connected') || 'connected') :
            t(engineAbsence(info.stopped))
          }</span>
        </span>
        <span className="truncate text-zinc-600 dark:text-zinc-500">{modelShort || '—'}</span>
      </div>

      {/* Modèle de langue local. Masqué uniquement quand OpenRouter fournit le
          texte (la ligne OR juste en dessous répond alors à la question).
          Sans LM local (INIT_LLM=false) on affiche 'off' en gris plutôt que de
          masquer la ligne : l'absence de LM est une information utile. */}
      {!orReady && (
        <div
          className="flex items-center justify-between text-zinc-600"
          title={lmShort
            ? `${stateLabel(info, t)} — LM ${lmShort}${lmBackend ? ` (${lmBackend})` : ''}`
            : t('noLocalLm')}
        >
          <span className="flex items-center gap-1">
            <span className={`w-1.5 h-1.5 rounded-full ${lmShort ? dotColor(info) : 'bg-zinc-300 dark:bg-zinc-700'}`}></span>
            <span className="text-[9px] text-zinc-600">LM</span>
          </span>
          <span className="text-[9px] truncate text-zinc-600 dark:text-zinc-500">
            {lmShort ? `${lmShort}${lmBackend ? ` (${lmBackend})` : ''}` : t('stateOff')}
          </span>
        </div>
      )}

      {/* OpenRouter status */}
      <div className="flex items-center justify-between text-zinc-600" title={orReady ? `OpenRouter ON · ${orCfg!.model}` : (orEnabled ? t('orNotSet') : 'OpenRouter OFF')}>
        <span className="flex items-center gap-1">
          <span className={`w-1.5 h-1.5 rounded-full ${orReady ? 'bg-green-500' : (orEnabled ? 'bg-yellow-500' : 'bg-zinc-300 dark:bg-zinc-700')}`}></span>
          <span className="text-[9px] text-zinc-600">OR</span>
        </span>
        <span className={`text-[9px] truncate max-w-[120px] ${orReady ? 'text-zinc-600 dark:text-zinc-500' : 'text-zinc-600'}`}>
          {orReady ? orModelShort : (orEnabled ? t('orMissing') : t('stateOff'))}
        </span>
      </div>

      {/* Local AI cover status */}
      <div className="flex items-center justify-between text-zinc-600" title={imgEnabled ? t('aiCoverOnHint') : t('aiCoverOffHint')}>
        <span className="flex items-center gap-1">
          <span className={`w-1.5 h-1.5 rounded-full ${imgEnabled ? 'bg-green-500' : 'bg-zinc-300 dark:bg-zinc-700'}`}></span>
          <span className="text-[9px] text-zinc-600">IMG</span>
        </span>
        <span className={`text-[9px] truncate max-w-[120px] ${imgEnabled ? 'text-zinc-600 dark:text-zinc-500' : 'text-zinc-600'}`}>
          {imgEnabled ? 'SDXL' : t('stateOff')}
        </span>
      </div>

      {/* VRAM optimizations */}
      {(info.offloadToCpu || (info.chunkedFfn ?? 0) > 1 || info.pinnedMemory) && (
        <div className="flex items-center gap-1 text-[8px] text-zinc-600 pt-0.5 border-t border-zinc-200 dark:border-zinc-800/50 flex-wrap">
          {info.offloadToCpu && <span className="bg-zinc-200 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-500 px-1 rounded">offload</span>}
          {(info.chunkedFfn ?? 0) > 1 && <span className="bg-zinc-200 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-500 px-1 rounded">FFN×{info.chunkedFfn}</span>}
          {info.pinnedMemory && <span className="bg-zinc-200 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-500 px-1 rounded">pinned</span>}
        </div>
      )}

      {/* Hide button */}
      <button onClick={() => { setHidden(true); localStorage.setItem('hide-system-widget', '1'); }}
        className="w-full text-center text-[8px] text-zinc-700 hover:text-zinc-500 transition-colors pt-0.5 dark:opacity-50 hover:opacity-100">
        {t('hide') || 'hide'}
      </button>
    </div>
  );
};

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  onNavigate,
  onNavigateHome,
  isGenerating = false,
  theme,
  onToggleTheme,
  user,
  onLogin,
  onLogout,
  onOpenSettings,
  isOpen = true,
  onToggle,
}) => {
  const { t } = useI18n();

  return (
    <>
      {/* Backdrop for mobile - only when expanded */}
      {isOpen && onToggle && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden"
          onClick={onToggle}
        />
      )}

      {/* Sidebar */}
      <div className={`
        flex flex-col h-full bg-white dark:bg-suno-sidebar border-r md:border-r-0 md:rounded-[20px] md:ring-1 ring-zinc-300/70 dark:ring-white/[0.07] border-zinc-200 dark:border-white/5 flex-shrink-0 py-4 overflow-y-auto scrollbar-hide transition-all duration-300
        fixed left-0 top-0 z-50 md:relative
        ${isOpen ? 'w-[200px]' : 'w-[72px] max-md:hidden'}
      `}>
      {/* Logo & Brand */}
      <div className={`px-3 ${isOpen ? 'mb-8' : 'mb-1'} flex items-center justify-between`}>
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl overflow-hidden cursor-pointer shadow-lg flex-shrink-0"
            onClick={() => (onNavigateHome ? onNavigateHome() : onNavigate('create'))}
            title={t('aceStepUI')}
          >
            {/* Joue au lancement, au survol, et en boucle pendant une generation (sans zoom). */}
            <AnimatedLogo size={40} loop={isGenerating} replayOnHover className="block w-full h-full" />
          </div>
          {isOpen && (
            <div className="whitespace-nowrap leading-tight">
              <div className="text-sm font-bold text-zinc-900 dark:text-white">ACE-Step Studio</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">v{version}</div>
            </div>
          )}
        </div>
        {/* Collapse/Expand Button */}
        {onToggle && (
          <button
            onClick={onToggle}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-black dark:hover:text-white transition-colors flex-shrink-0"
            title={isOpen ? t('collapseSidebar') : t('expandSidebar')}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {isOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              )}
            </svg>
          </button>
        )}
      </div>

      {!isOpen && <div className="mb-5 text-center text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">v{version}</div>}

      <nav className="flex-1 flex flex-col gap-2 w-full px-3">
        <NavItem
          icon={<Disc size={20} />}
          label={t('create')}
          active={currentView === 'create'}
          onClick={() => onNavigate('create')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<AudioLines size={20} />}
          label={t('studio')}
          active={currentView === 'studio'}
          onClick={() => onNavigate('studio')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<Library size={20} />}
          label={t('library')}
          active={currentView === 'library'}
          onClick={() => onNavigate('library')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<Search size={20} />}
          label={t('search')}
          active={currentView === 'search'}
          onClick={() => onNavigate('search')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<Wrench size={20} />}
          label={t('tools')}
          active={currentView === 'tools'}
          onClick={() => onNavigate('tools')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<GraduationCap size={20} />}
          label={t('training')}
          active={currentView === 'training'}
          onClick={() => onNavigate('training')}
          isExpanded={isOpen}
        />
        <NavItem
          icon={<Newspaper size={20} />}
          label={t('news')}
          active={currentView === 'news'}
          onClick={() => onNavigate('news')}
          isExpanded={isOpen}
        />

        <div className="mt-auto flex flex-col gap-2">
          {/* System Status Widget */}
          <SystemWidget isOpen={isOpen} />

          {/* Theme Toggle */}
          <button
            onClick={onToggleTheme}
            className={`
              w-full rounded-xl flex items-center gap-3 transition-all duration-200 text-zinc-500 dark:text-zinc-400 hover:text-black dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5
              ${isOpen ? 'px-3 py-2.5 justify-start' : 'aspect-square justify-center'}
            `}
            title={theme === 'dark' ? t('lightMode') : t('darkMode')}
          >
            <div className="flex-shrink-0">{theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}</div>
            {isOpen && (
              <span className="text-sm font-medium whitespace-nowrap">
                {theme === 'dark' ? t('lightMode') : t('darkMode')}
              </span>
            )}
          </button>

          {user ? (
            <>
              {/* User Settings */}
              <button
                onClick={onOpenSettings}
                className={`
                  w-full rounded-xl flex items-center gap-3 transition-all duration-200 text-zinc-500 dark:text-zinc-400 hover:text-black dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5
                  ${isOpen ? 'px-3 py-2.5 justify-start' : 'aspect-square justify-center'}
                `}
                title={`${user.username} - ${t('settings')}`}
              >
                <div className="w-6 h-6 rounded-full bg-gradient-to-br from-pink-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold border border-zinc-200 dark:border-white/20 overflow-hidden flex-shrink-0">
                  {user.avatar_url ? (
                    <img src={user.avatar_url} alt={user.username} className="w-full h-full object-cover" />
                  ) : (
                    user.username.charAt(0).toUpperCase()
                  )}
                </div>
                {isOpen && (
                  <span className="text-sm font-medium whitespace-nowrap truncate flex-1 text-left">
                    {user.username}
                  </span>
                )}
              </button>
              {/* Logout */}
              <button
                onClick={onLogout}
                className={`
                  w-full rounded-xl flex items-center gap-3 transition-all duration-200 text-zinc-500 hover:text-red-500 hover:bg-red-500/10
                  ${isOpen ? 'px-3 py-2.5 justify-start' : 'aspect-square justify-center'}
                `}
                title={t('signOut')}
              >
                <div className="flex-shrink-0"><LogOut size={20} /></div>
                {isOpen && (
                  <span className="text-sm font-medium whitespace-nowrap">{t('signOut')}</span>
                )}
              </button>
            </>
          ) : (
            <button
              onClick={onLogin}
              className={`
                w-full rounded-xl flex items-center gap-3 transition-all duration-200 text-zinc-500 dark:text-zinc-400 hover:text-pink-500 hover:bg-zinc-100 dark:hover:bg-white/5
                ${isOpen ? 'px-3 py-2.5 justify-start' : 'aspect-square justify-center'}
              `}
              title={t('signIn')}
            >
              <div className="flex-shrink-0"><LogIn size={20} /></div>
              {isOpen && (
                <span className="text-sm font-medium whitespace-nowrap">{t('signIn')}</span>
              )}
            </button>
          )}
        </div>
      </nav>
      </div>
    </>
  );
};

interface NavItemProps {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
  isExpanded?: boolean;
}

const NavItem: React.FC<NavItemProps> = ({ icon, label, active, onClick, isExpanded }) => (
  <button
    onClick={onClick}
    className={`
      w-full rounded-xl flex items-center gap-3 transition-all duration-200 group relative overflow-hidden
      ${isExpanded ? 'px-3 py-2.5 justify-start' : 'aspect-square justify-center'}
      ${active ? 'bg-zinc-100 dark:bg-white/10 text-black dark:text-white' : 'text-zinc-500 hover:text-black dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5'}
    `}
    title={label}
  >
    {active && <div className="absolute left-0 top-1/2 -translate-y-1/2 h-8 w-1 bg-pink-500 rounded-r-full"></div>}
    <div className="flex-shrink-0">{icon}</div>
    {isExpanded && (
      <span className="text-sm font-medium whitespace-nowrap">{label}</span>
    )}
  </button>
);
