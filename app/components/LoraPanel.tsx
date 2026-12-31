/* ============================================================================
 * LoraPanel.tsx — panneau de contrôle des adaptateurs LoRA
 *
 * Extrait de CreatePanel.tsx (étape 1 du découpage).
 * Gère 6 de ses 7 états en interne ; seul `loraLoaded` remonte au parent,
 * qui en a besoin pour deux choses :
 *   - l'inclure dans les paramètres de génération
 *   - désactiver `thinking` et `useAdg` quand un LoRA est actif
 *
 * Le déchargement automatique au changement de modèle est géré ici : le
 * composant surveille la prop `selectedModel`.
 * ==========================================================================*/

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { LoraCatalogModal, ModalSlot } from './lazyModals';
import { Sliders, ChevronDown, Library, Check, Copy, Trash2 } from 'lucide-react';
import { generateApi } from '../services/api';
import { failureText, RequestError } from '../services/request';
import { ConfirmDialog } from './ConfirmDialog';
import { EditableSlider } from './EditableSlider';
import { fillTemplate } from '../utils/fillTemplate';
import { isTurboModel } from '../utils/modelNames';
import { loraHubApi, recommendedParts, scaleFor, trainedParts, type InstalledLoraDto } from '../services/loraHub';
import type { TranslationKey } from '../i18n/translations';

interface LoraPanelProps {
  token: string | null;
  t: (key: TranslationKey) => string;
  /** Modèle actif — un changement déclenche le déchargement du LoRA. */
  selectedModel: string;
  /** État remonté au parent (paramètres de génération + arbitrages). */
  loraLoaded: boolean;
  onLoadedChange: (loaded: boolean) => void;
  /** Une génération est en cours : l'intensité est verrouillée (elle ne serait prise qu'à mi-morceau). */
  isGenerating?: boolean;
  /** The engine answers. When it comes back (a crash), it may have lost its LoRA. */
  isEngineUp?: boolean;
}

/** The chosen path when the list has it, else the first LoRA of the list; unchanged while the list is empty. */
export function pathInList(list: ReadonlyArray<{ path: string }>, current: string): string {
  if (list.length === 0 || list.some((l) => l.path === current)) return current;
  return list[0].path;
}

/** Without a move of the strength slider for this long, its value is sent. */
const SCALE_PAUSE_MS = 150;

export const LoraPanel: React.FC<LoraPanelProps> = ({
  token,
  t,
  selectedModel,
  loraLoaded,
  onLoadedChange,
  isGenerating = false,
  isEngineUp = true,
}) => {
  /* -- État local --------------------------------------------------------- */
  const [showPanel, setShowPanel] = useState(false);
  // Chemin par defaut reellement valide (pas un simple exemple) pour qui
  // vient de terminer un entrainement : training-runner.ts sauvegarde
  // directement dans lora_output/final/ (adapter_config.json +
  // .safetensors a la racine de ce dossier), sans sous-dossier "adapter"
  // supplementaire — confirme par le message de fin d'entrainement lui-
  // meme ("LoRA saved to lora_output/final"). L'ancien defaut
  // ('./lora_output/final/adapter') ne correspondait a aucune structure
  // reelle, faisant systematiquement echouer quiconque l'acceptait tel
  // quel sans le modifier.
  const [loraPath, setLoraPath] = useState('./lora_output/final');
  const [availableLoras, setAvailableLoras] = useState<Array<{ name: string; path: string }>>([]);
  const [loraEnabled, setLoraEnabled] = useState(true);
  const [loraScale, setLoraScale] = useState(1.0);
  const [loraError, setLoraError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Etat REEL de la quantification (pas une supposition basee sur la VRAM),
  // lu via /api/lora/quantization-status a l'ouverture du panneau — voir
  // toggle-quantization cote serveur. null = pas encore verifie.
  const [quantizationEnabled, setQuantizationEnabled] = useState<boolean | null>(null);
  const [isTogglingQuantization, setIsTogglingQuantization] = useState(false);
  // Mode petite carte (HW_MODE=stream) : le DiT passe bloc par bloc dans la carte, aucun LoRA ne peut etre charge. Lu a l'ouverture du panneau ;
  // faux tant qu'on ne sait pas (un serveur qui ne repond pas ne doit pas bloquer le bouton : le serveur refuse de toute facon).
  const [smallGpu, setSmallGpu] = useState(false);
  // Catalogue de LoRA (hub) : la fenetre, et ce que le moteur d'installation a note de chaque LoRA qu'il a installe
  // (mot declencheur, reglages recommandes). Un LoRA entraine ici n'a pas ce fichier : il n'apparait pas dans la liste.
  const [showCatalog, setShowCatalog] = useState(false);
  const [installedInfo, setInstalledInfo] = useState<InstalledLoraDto[]>([]);
  const [triggerCopied, setTriggerCopied] = useState(false);

  const previousModelRef = useRef(selectedModel);

  /* -- Handlers API -------------------------------------------------------- */

  // The strength chosen with the slider, sent once it stops: each step on the way used to be a request to the engine.
  const waitingScaleRef = useRef<{ scale: number; token: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const handleUnload = useCallback(async () => {
    if (!token) return;
    clearTimeout(waitingScaleRef.current?.timer);
    waitingScaleRef.current = null;
    setIsLoading(true);
    setLoraError(null);
    try {
      const result = await generateApi.unloadLora(token);
      onLoadedChange(false);
      console.log('LoRA unloaded:', result?.message);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to unload LoRA';
      setLoraError(message);
      console.error('Unload error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [token, onLoadedChange]);

  const handleToggle = useCallback(async () => {
    if (!token) {
      setLoraError(t('loraSignIn'));
      return;
    }
    if (!loraPath.trim()) {
      setLoraError(t('loraEnterPath'));
      return;
    }

    if (loraLoaded) {
      await handleUnload();
      return;
    }

    setIsLoading(true);
    setLoraError(null);
    try {
      const result = await generateApi.loadLora({ lora_path: loraPath, scale: loraScale }, token);
      onLoadedChange(true);
      setLoraEnabled(true);
      if (typeof result?.scale === 'number') setLoraScale(result.scale);
      console.log('LoRA loaded:', result?.message);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'LoRA operation failed';
      // Le moteur l'a deja : l'interface s'etait desynchronisee (autre onglet du navigateur, page rechargee). On se remet d'accord avec lui.
      if (/already in use/i.test(message)) {
        onLoadedChange(true);
        return;
      }
      setLoraError(message);
      console.error('LoRA error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [token, loraPath, loraScale, loraLoaded, handleUnload, onLoadedChange, t]);

  const sendScale = useCallback(() => {
    const waiting = waitingScaleRef.current;
    if (!waiting) return;
    waitingScaleRef.current = null;
    clearTimeout(waiting.timer);
    generateApi.setLoraScale({ scale: waiting.scale }, waiting.token).catch(async (err) => {
      console.error('Failed to set LoRA scale:', err);
      // Refused (a song has just started): the strength shown goes back to the one in use.
      const status = await generateApi.getLoraStatus(waiting.token).catch(() => null);
      if (status?.loaded && !waitingScaleRef.current) setLoraScale(status.scale);
    });
  }, []);

  const handleScaleChange = useCallback((newScale: number) => {
    setLoraScale(newScale);
    if (!token || !loraLoaded) return;
    clearTimeout(waitingScaleRef.current?.timer);
    waitingScaleRef.current = { scale: newScale, token, timer: setTimeout(sendScale, SCALE_PAUSE_MS) };
  }, [token, loraLoaded, sendScale]);
  useEffect(() => sendScale, [sendScale]); // the panel goes away: what waits is sent

  const handleEnabledToggle = useCallback(async () => {
    if (!token || !loraLoaded) return;
    const newEnabled = !loraEnabled;
    setLoraEnabled(newEnabled);
    try {
      await generateApi.toggleLora({ enabled: newEnabled }, token);
    } catch (err) {
      console.error('Failed to toggle LoRA:', err);
      setLoraEnabled(!newEnabled); // annulation en cas d'échec
    }
  }, [token, loraLoaded, loraEnabled]);

  const handleToggleQuantization = useCallback(async (targetEnabled: boolean) => {
    if (!token) return;
    setIsTogglingQuantization(true);
    setLoraError(null);
    try {
      const result = await generateApi.toggleQuantization({ enabled: targetEnabled }, token);
      setQuantizationEnabled(result.quantization_enabled);
      // Securite cote serveur : un LoRA charge est automatiquement
      // decharge si la quantification s'active (incompatibilite
      // structurelle) — repercuter ce changement ici, sinon l'interface
      // continuerait d'afficher le LoRA comme charge alors qu'il ne
      // l'est plus reellement.
      if (result.lora_auto_unloaded) {
        onLoadedChange(false);
        setLoraError(t('quantizationAutoUnloadedLora') || 'LoRA decharge automatiquement (incompatible avec la quantification).');
      }
      console.log('Quantization toggled:', result?.message);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Echec du changement de quantification';
      setLoraError(message);
      console.error('Quantization toggle error:', err);
    } finally {
      setIsTogglingQuantization(false);
    }
  }, [token, onLoadedChange, t]);

  const isBusyRef = useRef(isLoading);
  isBusyRef.current = isLoading;
  const loraLoadedRef = useRef(loraLoaded);
  loraLoadedRef.current = loraLoaded;

  /* -- Reprend l'etat reel du moteur au montage : la page Creer est demontee quand on change d'onglet (Bibliotheque, Entrainement...), -- */
  /* -- son etat local repart de zero alors que le LoRA reste charge dans le moteur ; sans cela « Charger » renvoyait 422 « already in use ». -- */
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    generateApi.getLoraStatus(token)
      .then((result) => {
        if (cancelled) return;
        if (!result.loaded) {
          // Said too: the page holds back what a LoRA switched off until it knows. Not over a LoRA loaded meanwhile.
          if (!loraLoadedRef.current && !isBusyRef.current) onLoadedChange(false);
          return;
        }
        onLoadedChange(true);
        if (result.path) setLoraPath(result.path);
        if (typeof result.scale === 'number') setLoraScale(result.scale);
        setLoraEnabled(result.active !== false);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
    // Une seule fois par montage (et par connexion) : onLoadedChange vient du parent et change a chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /* -- The engine came back while this page was open: a LoRA it no longer has is not shown as loaded -- */
  const wasUpRef = useRef(isEngineUp);
  useEffect(() => {
    const isBack = isEngineUp && !wasUpRef.current;
    wasUpRef.current = isEngineUp;
    if (!isBack || !token || !loraLoaded) return;
    generateApi.getLoraStatus(token)
      .then((result) => { if (!result.loaded && !isBusyRef.current) onLoadedChange(false); })
      .catch(() => undefined);
  }, [isEngineUp, token, loraLoaded, onLoadedChange]);

  /* -- Verifie l'etat reel de la quantification a l'ouverture du panneau --- */
  useEffect(() => {
    if (!showPanel || !token) return;
    let cancelled = false;
    generateApi.getQuantizationStatus(token)
      .then((result) => {
        if (!cancelled) setQuantizationEnabled(result.quantization_enabled);
      })
      .catch((err) => {
        console.error('Failed to check quantization status:', err);
      });
    return () => { cancelled = true; };
  }, [showPanel, token]);

  /* -- Mode petite carte : lu a l'ouverture du panneau -------------------------------------------------------------- */
  useEffect(() => {
    if (!showPanel || !token) return;
    let cancelled = false;
    generateApi.getLoraStatus(token)
      .then((result) => {
        if (!cancelled) setSmallGpu(result.small_gpu === true);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [showPanel, token]);

  /* -- Charge la liste des LoRA disponibles a l'ouverture du panneau -------- */
  useEffect(() => {
    if (!showPanel || !token) return;
    let cancelled = false;
    generateApi.getAvailableLoras(token)
      .then((result) => {
        if (cancelled) return;
        setAvailableLoras(result.loras);
        // Si la valeur actuelle ne correspond a aucun LoRA reellement
        // disponible (ex: le defaut "./lora_output/final" qui n'existe
        // pas forcement chez tout le monde), bascule sur le premier de
        // la liste plutot que de laisser un menu deroulant sans
        // correspondance visible.
        setLoraPath((current) => pathInList(result.loras, current));
      })
      .catch((err) => {
        console.error('Failed to load available LoRAs:', err);
      });
    return () => { cancelled = true; };
  }, [showPanel, token]);

  /* -- LoRA installes par le catalogue : mot declencheur et reglages recommandes -------------------------------------- */
  const refreshInstalledInfo = useCallback(() => {
    if (!token) return;
    loraHubApi.installed(token).then((result) => setInstalledInfo(result.installed)).catch(() => undefined);
  }, [token]);

  useEffect(() => {
    if (showPanel) refreshInstalledInfo();
  }, [showPanel, refreshInstalledInfo]);

  const refreshAvailableLoras = useCallback(() => {
    if (!token) return;
    generateApi.getAvailableLoras(token).then((result) => {
      setAvailableLoras(result.loras);
      // La liste vient de changer (un LoRA du catalogue vient d'arriver) : si le chemin choisi n'y figure pas (le defaut
      // "./lora_output/final" n'existe pas sur une installation neuve), le menu AFFICHAIT deja le premier LoRA de la liste
      // alors que "Charger" envoyait encore l'ancien chemin (erreur 422 "LoRA path not found"). Forme fonctionnelle : un
      // choix fait entre-temps (« Utiliser ») est garde.
      setLoraPath((current) => pathInList(result.loras, current));
    }).catch(() => undefined);
  }, [token]);

  /** « Utiliser » dans le catalogue : on selectionne ce LoRA et on regle l'intensite recommandee. Le chargement reste un geste explicite (Charger). */
  const handleUseInstalled = useCallback(
    (installed: InstalledLoraDto) => {
      refreshAvailableLoras();
      refreshInstalledInfo();
      setLoraPath(installed.path);
      const scale = scaleFor(installed);
      // Avec un LoRA deja charge, le curseur agit sur CE LoRA : on n'y touche pas avant qu'il soit decharge.
      if (scale !== null && !loraLoaded) setLoraScale(scale);
    },
    [refreshAvailableLoras, refreshInstalledInfo, loraLoaded],
  );

  /** The LoRA whose deletion waits for its yes. */
  const [toDelete, setToDelete] = useState<{ name: string; isFromCatalog: boolean } | null>(null);
  const handleDelete = async () => {
    if (!toDelete || !token) return;
    setToDelete(null);
    setIsLoading(true);
    setLoraError(null);
    try {
      await generateApi.deleteLora(toDelete.name, token);
    } catch (err) {
      const code = err instanceof RequestError ? err.code : (err as { code?: string }).code;
      setLoraError(code === 'lora_loaded' ? t('loraDeleteLoaded') : code === 'lora_busy' ? t('loraDeleteBusy') : failureText(err, t, t('loraDeleteFailed')));
      setIsLoading(false);
      return;
    }
    try {
      const { loras } = await generateApi.getAvailableLoras(token);
      setAvailableLoras(loras);
      setLoraPath((current) => (loras.length === 0 ? '' : pathInList(loras, current)));
    } catch {
      setAvailableLoras((list) => list.filter((l) => l.name !== toDelete.name));
    }
    refreshInstalledInfo();
    setIsLoading(false);
  };
  const chosen = availableLoras.find((l) => l.path === loraPath);

  const selectedInfo = installedInfo.find((i) => i.path === loraPath) ?? null;
  // The "Copied" mark goes away after 1.5 s; stopped if the panel closes first.
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current); }, []);
  const copyTrigger = useCallback(async (word: string) => {
    try {
      await navigator.clipboard.writeText(word);
      setTriggerCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setTriggerCopied(false), 1500);
    } catch {
      /* pas de presse-papiers (contexte non securise) : le mot est affiche et peut etre selectionne */
    }
  }, []);

  /* -- Déchargement automatique au changement de modèle -------------------- */
  useEffect(() => {
    if (previousModelRef.current !== selectedModel && loraLoaded) {
      // While a song is made, the change of model waits for its end, and the server then forgets the LoRA by itself.
      if (isGenerating) onLoadedChange(false);
      else void handleUnload();
    }
    previousModelRef.current = selectedModel;
  }, [selectedModel, loraLoaded, handleUnload, isGenerating, onLoadedChange]);

  /* -- Rendu --------------------------------------------------------------- */
  return (
    <>
      <button
        type="button"
        onClick={() => setShowPanel(!showPanel)}
        className="w-full flex items-center justify-between px-4 py-3 bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/5 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Sliders size={16} className="text-zinc-500" />
          <span>LoRA</span>
        </div>
        <ChevronDown size={16} className={`text-zinc-500 transition-transform ${showPanel ? 'rotate-180' : ''}`} />
      </button>

      {showPanel && (
        <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 p-4 space-y-4">

          {/* Chemin de l'adaptateur */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{t('loraPath')}</label>
            <div className="flex gap-2">
              <select aria-label={t('loraPath')}
                value={loraPath}
                onChange={(e) => setLoraPath(e.target.value)}
                className="flex-1 min-w-0 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-white focus:outline-none focus:border-pink-500 dark:focus:border-pink-500 transition-colors"
              >
                {availableLoras.length === 0 && (
                  <option value={loraPath}>{loraPath}</option>
                )}
                {availableLoras.map((lora) => (
                  <option key={lora.path} value={lora.path}>{lora.name}</option>
                ))}
              </select>
              <button
                type="button"
                data-testid="lora-delete"
                onClick={() => chosen && setToDelete({ name: chosen.name, isFromCatalog: !!selectedInfo?.repo })}
                disabled={!chosen || isLoading}
                aria-label={t('loraDelete')}
                title={t('loraDelete')}
                className="px-2 rounded-lg text-zinc-500 hover:text-red-600 hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors disabled:opacity-40"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {/* Catalogue de LoRA */}
          <button
            type="button"
            data-testid="lora-open-catalog"
            onClick={() => setShowCatalog(true)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
          >
            <Library size={14} className="text-pink-500" />
            {t('loraHubBrowse')}
          </button>

          {/* Mot declencheur et reglages du LoRA choisi, quand le catalogue les a notes */}
          {selectedInfo && (selectedInfo.triggerWord || selectedInfo.training || recommendedParts(selectedInfo.recommended, t, isTurboModel(selectedModel)).length > 0) && (
            <div data-testid="lora-selected-info" className="rounded-lg bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 p-2.5 space-y-1.5 text-[11px]">
              {selectedInfo.triggerWord && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-zinc-500">{t('loraHubTrigger')}</span>
                    <code className="rounded bg-zinc-100 dark:bg-white/10 px-1.5 py-0.5 font-mono text-zinc-800 dark:text-zinc-200 select-all">{selectedInfo.triggerWord}</code>
                    <button
                      type="button"
                      onClick={() => void copyTrigger(selectedInfo.triggerWord as string)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-500 hover:text-zinc-800 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors"
                    >
                      {triggerCopied ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                      {triggerCopied ? t('loraHubCopied') : t('loraHubCopy')}
                    </button>
                  </div>
                  <div className="text-zinc-500">{t('loraHubTriggerHint')}</div>
                </div>
              )}
              {recommendedParts(selectedInfo.recommended, t, isTurboModel(selectedModel)).length > 0 && (
                <div className="text-zinc-500">
                  <span className="font-medium">{t('loraHubRecommended')} — </span>
                  {recommendedParts(selectedInfo.recommended, t, isTurboModel(selectedModel)).join(' · ')}
                </div>
              )}
              {selectedInfo.training && (
                <div data-testid="lora-trained-info" className="text-zinc-500">
                  <span className="font-medium">{t('loraHubTrainedHere')} — </span>
                  {trainedParts(selectedInfo, t).join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Chargement / déchargement */}
          <div className="space-y-2">
            <div className="flex items-center justify-between py-2 border-t border-zinc-100 dark:border-white/5">
              <div className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full ${loraLoaded ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></div>
                <span className={`text-xs font-medium ${loraLoaded ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                  {loraLoaded ? t('loraLoaded') : t('loraUnloaded')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleToggle}
                disabled={!loraPath.trim() || isLoading || isGenerating || (!loraLoaded && quantizationEnabled === true)}
                title={isGenerating ? t('loraLockedGenerating') : (!loraLoaded && quantizationEnabled === true) ? (t('quantizationBlocksLora') || 'Quantification active — desactivez-la pour charger un LoRA.') : undefined}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  loraLoaded
                    ? 'bg-gradient-to-r from-green-500 to-emerald-600 text-white shadow-lg shadow-green-500/20 hover:from-green-600 hover:to-emerald-700'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                }`}
              >
                {isLoading ? '...' : (loraLoaded ? t('loraUnload') : t('loraLoad'))}
              </button>
            </div>
            {loraError && (
              <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-2 py-1 rounded">
                {loraError}
              </div>
            )}
            {quantizationEnabled !== null && !smallGpu && (
              <div className="flex items-center justify-between py-1">
                <span
                  className="text-xs font-medium text-amber-700 dark:text-amber-400"
                  title={t('quantizationToggleHint') || 'Desactiver pour pouvoir charger un LoRA (conflit connu entre quantification et LoRA) — chaque changement prend environ 1 minute (reinitialisation du service, sans redemarrage complet).'}
                >
                  {t('quantizationToggleLabel') || 'Quantification INT8'}
                  {isTogglingQuantization && '…'}
                </span>
                <button
                  type="button"
                  onClick={() => handleToggleQuantization(!quantizationEnabled)}
                  disabled={isTogglingQuantization || isGenerating}
                  className={`w-10 h-5 rounded-full flex items-center transition-colors duration-200 px-0.5 border border-zinc-200 dark:border-white/5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${quantizationEnabled ? 'bg-amber-600' : 'bg-zinc-300 dark:bg-black/40'}`}
                  aria-pressed={quantizationEnabled}
                  aria-label={t('quantizationToggleLabel') || 'Quantification INT8'}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transform transition-transform duration-200 shadow-sm ${quantizationEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            )}
            {quantizationEnabled === true && !smallGpu && (
              <div className="text-[11px] text-amber-600 dark:text-amber-500">
                {t('quantizationBlocksLora') || 'Quantification active — desactivez-la pour charger un LoRA.'}
              </div>
            )}
          </div>

          {/* Activation sans déchargement */}
          <div className={`flex items-center justify-between py-2 border-t border-zinc-100 dark:border-white/5 ${!loraLoaded ? 'opacity-40 pointer-events-none' : ''}`}>
            <label className="flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={loraEnabled}
                onChange={handleEnabledToggle}
                disabled={!loraLoaded || isGenerating}
                className="accent-pink-600"
              />
              {t('useLora') || 'Use LoRA'}
            </label>
          </div>

          {/* Intensité */}
          <div className={!loraLoaded || !loraEnabled ? 'opacity-40 pointer-events-none' : ''}>
            <EditableSlider
              label={t('loraScale')}
              value={loraScale}
              min={0}
              max={1}
              step={0.05}
              onChange={handleScaleChange}
              formatDisplay={(val) => val.toFixed(2)}
              helpText={isGenerating ? t('loraScaleLocked') : t('loraScaleDescription')}
              disabled={isGenerating}
            />
          </div>
        </div>
      )}

      {createPortal( // over the whole page: the panel would keep it under the sidebar and the list
        <ConfirmDialog
          isOpen={toDelete !== null}
          title={t('loraDelete')}
          message={fillTemplate(t(toDelete?.isFromCatalog ? 'loraDeleteCatalogConfirm' : 'loraDeleteConfirm'), { name: toDelete?.name ?? '' })}
          confirmLabel={t('delete')}
          onConfirm={() => void handleDelete()}
          onCancel={() => setToDelete(null)}
        />,
        document.body,
      )}

      {showCatalog && (
        <ModalSlot>
          <LoraCatalogModal
            token={token}
            onClose={() => setShowCatalog(false)}
            onUse={handleUseInstalled}
            onInstalled={() => {
              refreshAvailableLoras();
              refreshInstalledInfo();
            }}
          />
        </ModalSlot>
      )}
    </>
  );
};
