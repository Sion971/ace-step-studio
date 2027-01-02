import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ShareModal, ModalSlot } from './lazyModals';
import { getModelDisplayName } from '../utils/modelNames';
import { Song } from '../types';
import type { TranslationKey } from '../i18n/translations';
import { Play, MoreHorizontal, ListPlus, Pause, Search, Filter, Check, Globe, Lock, Loader2, ThumbsUp, Share2, Video, Info, Clock, Timer, ImagePlus, Pencil, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { SongDropdownMenu } from './SongDropdownMenu';
import { AlbumCover } from './AlbumCover';
import { songsApi } from '../services/api';

import { parseServerDate } from '../utils/serverDate';
import { isImport, uploadToSong, type UploadTrackLike } from '../services/uploadSong';
import type { AudioAnalysis } from '../services/audioAnalysis';
interface SongListProps {
    songs: Song[];
    currentSong: Song | null;
    selectedSong: Song | null;
    likedSongIds: Set<string>;
    isPlaying: boolean;
    referenceTracks?: { id: string; filename: string; audio_url: string; duration?: number | null; created_at?: string; analysis?: AudioAnalysis | null }[];
    onPlay: (song: Song) => void;
    onSelect: (song: Song) => void;
    onToggleLike: (songId: string) => void;
    onAddToPlaylist: (song: Song) => void;
    onAddToWorkspace: (song: Song) => void;
    onOpenVideo: (song: Song) => void;
    onOpenCoverRegen?: (song: Song) => void;
    onShowDetails?: (song: Song) => void;
    onNavigateToProfile?: (username: string) => void;
    onReusePrompt: (song: Song) => void;
    onDelete: (song: Song) => void;
    onSongUpdate?: (updatedSong: Song) => void;
    onDeleteMany?: (songs: Song[]) => void;
    onUseAsReference: (song: Song) => void;
    onCoverSong: (song: Song) => void;
    onUseUploadAsReference: (track: { audio_url: string; filename: string }) => void;
    onCoverUpload: (track: UploadTrackLike) => void;
    onCancelJob?: (jobId: string) => void;
    onResetJob?: (jobId: string) => void;
    onCancelAll?: () => void;
    onResetAll?: () => void;
    activeJobCount?: number;
    // Filtrage par espace de travail (voir App.tsx) : le filtrage lui-meme se
    // fait EN AMONT, dans `songs` — ce composant n'a jamais besoin de savoir
    // COMMENT filtrer, juste d'afficher le nom actif et de proposer un
    // retour. Les deux sont optionnels : sans eux, le fil d'Ariane retombe
    // sur son comportement d'origine (t('myWorkspace') statique).
    activeWorkspaceName?: string;
    onBackToWorkspaces?: () => void;
    // Distinct de onBackToWorkspaces : efface le filtre SANS quitter
    // l'onglet Creer (celui-ci navigue vers la Bibliotheque pour en
    // choisir un autre). Avant cette prop, le seul retour vers "Mon
    // espace de travail" passait par un aller-retour complet via
    // Bibliotheque > Tous les titres > Creer.
    onClearWorkspaceFilter?: () => void;
    // Renommage de l'espace en cours — absent (undefined) sur la vue par
    // defaut virtuelle "Mon espace de travail" (voir activeWorkspaceName),
    // qui n'a donc jamais de bouton d'edition puisqu'il n'existe rien a
    // renommer en base.
    onRenameWorkspace?: (newName: string) => void;
}

// ... existing code ...



// Define Filter Types
type FilterType = 'liked' | 'public' | 'private' | 'generating';

const createDragPreview = (element: HTMLElement) => {
    const clone = element.cloneNode(true) as HTMLElement;
    clone.style.width = `${element.offsetWidth}px`;
    clone.style.position = 'fixed';
    clone.style.top = '-1000px';
    clone.style.left = '-1000px';
    clone.style.pointerEvents = 'none';
    clone.style.opacity = '0.95';

    const badge = document.createElement('div');
    badge.textContent = '+';
    badge.style.position = 'absolute';
    badge.style.left = '8px';
    badge.style.bottom = '8px';
    badge.style.width = '24px';
    badge.style.height = '24px';
    badge.style.display = 'flex';
    badge.style.alignItems = 'center';
    badge.style.justifyContent = 'center';
    badge.style.borderRadius = '9999px';
    badge.style.background = '#22c55e';
    badge.style.color = 'white';
    badge.style.boxShadow = '0 6px 16px rgba(0,0,0,0.25)';
    badge.style.fontSize = '16px';
    badge.style.lineHeight = '1';
    clone.style.position = 'relative';
    clone.appendChild(badge);

    document.body.appendChild(clone);
    return clone;
};

export const SongList: React.FC<SongListProps> = ({
    songs,
    currentSong,
    selectedSong,
    likedSongIds,
    isPlaying,
    referenceTracks = [],
    onPlay,
    onSelect,
    onToggleLike,
    onAddToPlaylist,
    onAddToWorkspace,
    onOpenVideo,
    onOpenCoverRegen,
    onShowDetails,
    onNavigateToProfile,
    onReusePrompt,
    onDelete,
    onSongUpdate,
    onDeleteMany,
    onUseAsReference,
    onCoverSong,
    onUseUploadAsReference,
    onCoverUpload,
    onCancelJob,
    onCancelAll,
    onResetJob,
    onResetAll,
    activeJobCount = 0,
    activeWorkspaceName,
    onBackToWorkspaces,
    onClearWorkspaceFilter,
    onRenameWorkspace,
}) => {
    const { user } = useAuth();
    const { t } = useI18n();
    const [searchQuery, setSearchQuery] = useState('');
    // Edition en ligne du nom de l'espace de travail actif.
    const [isEditingWorkspaceName, setIsEditingWorkspaceName] = useState(false);
    const [workspaceNameDraft, setWorkspaceNameDraft] = useState('');
    const [activeFilters, setActiveFilters] = useState<Set<FilterType>>(new Set());
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [isSelecting, setIsSelecting] = useState(false);
    const [cancelStage, setCancelStage] = useState<'cancel' | 'reset'>('cancel');
    // Reset cancel stage when no jobs left
    useEffect(() => { if (activeJobCount === 0) setCancelStage('cancel'); }, [activeJobCount]);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const filterRef = useRef<HTMLDivElement>(null);

    const FILTERS: { id: FilterType; label: string; icon: React.ReactNode }[] = [
        { id: 'liked', label: t('liked'), icon: <ThumbsUp size={16} /> },
        { id: 'public', label: t('public'), icon: <Globe size={16} /> },
        { id: 'private', label: t('private'), icon: <Lock size={16} /> },
        { id: 'generating', label: t('generatingStatus'), icon: <Loader2 size={16} /> }
    ];

    // Close filter dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
                setIsFilterOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        setSelectedIds(prev => {
            if (prev.size === 0) return prev;
            const validIds = new Set(songs.map(song => song.id));
            const next = new Set<string>();
            prev.forEach(id => {
                if (validIds.has(id)) next.add(id);
            });
            return next;
        });
    }, [songs]);

    const toggleFilter = (filterId: FilterType) => {
        setActiveFilters(prev => {
            const newFilters = new Set(prev);
            if (newFilters.has(filterId)) {
                newFilters.delete(filterId);
            } else {
                newFilters.add(filterId);
            }
            return newFilters;
        });
    };

    const filteredSongs = useMemo(() => {
        return songs.filter(song => {
            // 1. Search Logic
            // Defensif sur song.tags : meme motif que le crash createdAt
            // corrige precedemment (PlaylistDetail.tsx) — un objet chanson
            // construit ailleurs peut avoir tags manquant/non-tableau, et
            // .some() plantait alors TOUTE la recherche, pas seulement cet
            // element. Source exacte non identifiee avec certitude cette
            // fois ; ce garde-fou evite le plantage quoi qu'il arrive.
            const songTags = Array.isArray(song.tags) ? song.tags : [];
            const matchesSearch =
                (song.title || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                (song.style || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                songTags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));

            if (!matchesSearch) return false;

            // 2. Filter Logic
            if (activeFilters.size === 0) return true;

            if (activeFilters.has('liked') && !likedSongIds.has(song.id)) return false;
            if (activeFilters.has('public') && !song.isPublic) return false;
            if (activeFilters.has('private') && song.isPublic) return false;
            if (activeFilters.has('generating') && !song.isGenerating) return false;

            return true;
        });
    }, [songs, searchQuery, activeFilters, likedSongIds]);

    const filteredUploads = useMemo(() => {
        if (activeFilters.size > 0) return [];
        if (!referenceTracks.length) return [];
        return referenceTracks.filter(track => {
            const title = track.filename.replace(/\.[^/.]+$/, '');
            return title.toLowerCase().includes(searchQuery.toLowerCase());
        });
    }, [referenceTracks, searchQuery, activeFilters]);

    const listItems = useMemo(() => {
        const songItems = filteredSongs.map(song => ({
            type: 'song' as const,
            id: song.id,
            createdAt: song.createdAt,
            song
        }));
        const uploadItems = filteredUploads.map(track => ({
            type: 'upload' as const,
            id: track.id,
            createdAt: parseServerDate(track.created_at || Date.now()),
            track
        }));
        // Defensif : createdAt manquant/invalide ne doit plus jamais faire
        // planter tout le rendu (voir App.tsx, meme correctif applique a
        // refreshSongsList — cause racine identifiee dans PlaylistDetail.tsx).
        const time = (item: { createdAt: Date }) => {
          const t = item.createdAt?.getTime?.();
          return Number.isFinite(t) ? t! : 0;
        };
        return [...songItems, ...uploadItems].sort((a, b) => time(b) - time(a));
    }, [filteredSongs, filteredUploads]);

    const selectableSongs = useMemo(
        () => filteredSongs.filter(song => !song.isGenerating),
        [filteredSongs]
    );

    const allSelected = selectableSongs.length > 0 && selectableSongs.every(song => selectedIds.has(song.id));
    const selectedSongs = selectableSongs.filter(song => selectedIds.has(song.id));

    return (
        <div className="flex-1 bg-white dark:bg-black h-full overflow-y-auto custom-scrollbar p-6 pb-32 transition-colors duration-300">
            <div className="max-w-5xl mx-auto w-full"> {/* Container constraint */}

                {/* Header */}
                <div data-song-list-header className="sticky -top-6 z-20 flex flex-col gap-6 mb-4 -mx-6 -mt-6 px-6 pt-6 pb-4 bg-white dark:bg-black transition-colors duration-300">
                    <div className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
                        <span
                            className="hover:text-black dark:hover:text-white cursor-pointer transition-colors"
                            onClick={onBackToWorkspaces}
                        >
                            {t('workspaces')}
                        </span>
                        <span className="text-zinc-400 dark:text-zinc-600">›</span>
                        {isEditingWorkspaceName ? (
                            <input
                                type="text"
                                value={workspaceNameDraft}
                                maxLength={200}
                                autoFocus
                                onChange={(e) => setWorkspaceNameDraft(e.target.value)}
                                onBlur={() => {
                                    const trimmed = workspaceNameDraft.trim();
                                    if (trimmed && trimmed !== activeWorkspaceName) {
                                        onRenameWorkspace?.(trimmed);
                                    }
                                    setIsEditingWorkspaceName(false);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.currentTarget.blur();
                                    } else if (e.key === 'Escape') {
                                        setWorkspaceNameDraft(activeWorkspaceName || '');
                                        setIsEditingWorkspaceName(false);
                                    }
                                }}
                                className="bg-transparent border-b border-zinc-400 dark:border-zinc-500 text-zinc-900 dark:text-white font-medium focus:outline-none focus:border-pink-500 px-0.5"
                            />
                        ) : (
                            <>
                                <span className="text-zinc-900 dark:text-white font-medium">{activeWorkspaceName || t('myWorkspace')}</span>
                                {/* Renommage disponible uniquement sur un VRAI espace — jamais
                                    sur "Mon espace de travail" (virtuel, aucune ligne en base). */}
                                {activeWorkspaceName && onRenameWorkspace && (
                                    <button
                                        onClick={() => {
                                            setWorkspaceNameDraft(activeWorkspaceName);
                                            setIsEditingWorkspaceName(true);
                                        }}
                                        className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                                        title={t('renameWorkspace')}
                                    >
                                        <Pencil size={12} />
                                    </button>
                                )}
                                {/* Retour direct vers "Mon espace de travail" SANS quitter
                                    l'onglet Creer — visible uniquement si un vrai espace est
                                    actif, meme condition que le bouton de renommage. */}
                                {activeWorkspaceName && onClearWorkspaceFilter && (
                                    <button
                                        onClick={onClearWorkspaceFilter}
                                        className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                                        title={t('myWorkspace')}
                                    >
                                        <X size={12} />
                                    </button>
                                )}
                            </>
                        )}
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="relative group flex-1">
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t('searchYourSongs')}
                                className="w-full bg-zinc-100 dark:bg-[#121214] border border-zinc-200 dark:border-white/10 rounded-lg pl-10 pr-4 py-2.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:border-zinc-400 dark:focus:border-white/20 placeholder-zinc-500 dark:placeholder-zinc-600 transition-colors"
                            />
                            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-3 group-focus-within:text-black dark:group-focus-within:text-white transition-colors" />
                        </div>

                        <div className="relative" ref={filterRef}>
                            <button
                                onClick={() => setIsFilterOpen(!isFilterOpen)}
                                className={`
                        border text-xs font-bold px-4 py-2.5 rounded-lg flex items-center gap-2 transition-all select-none
                        ${isFilterOpen || activeFilters.size > 0
                                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-black border-transparent'
                                        : 'bg-zinc-100 dark:bg-[#121214] hover:bg-zinc-200 dark:hover:bg-white/5 border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-white'
                                    }
                    `}
                            >
                                <Filter size={14} fill={activeFilters.size > 0 ? "currentColor" : "none"} />
                                <span>{t('filters')} {activeFilters.size > 0 && `(${activeFilters.size})`}</span>
                            </button>

                            {/* Filter Dropdown */}
                            {isFilterOpen && (
                                <div className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-[#18181b] border border-zinc-200 dark:border-white/10 rounded-xl shadow-2xl overflow-hidden py-1 z-50 animate-in fade-in zoom-in-95 duration-100 origin-top-right">
                                    <div className="px-3 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
                                        {t('refineBy')}
                                    </div>
                                    {FILTERS.map(filter => (
                                        <button
                                            key={filter.id}
                                            onClick={() => toggleFilter(filter.id)}
                                            className="w-full text-left px-4 py-2.5 flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors group"
                                        >
                                            <div className="flex items-center gap-3 text-sm font-medium text-zinc-700 dark:text-zinc-300 group-hover:text-black dark:group-hover:text-white">
                                                <span className="text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-colors">
                                                    {filter.icon}
                                                </span>
                                                {filter.label}
                                            </div>
                                            <div className={`
                                     w-4 h-4 rounded border flex items-center justify-center transition-all
                                     ${activeFilters.has(filter.id)
                                                    ? 'bg-pink-600 border-pink-600'
                                                    : 'border-zinc-300 dark:border-zinc-600 group-hover:border-zinc-400 dark:group-hover:border-zinc-500'
                                                }
                                 `}>
                                                {activeFilters.has(filter.id) && <Check size={10} className="text-white" strokeWidth={4} />}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <button
                            onClick={() => {
                                setIsSelecting(prev => !prev);
                                setSelectedIds(new Set());
                            }}
                            className={`border text-xs font-bold px-4 py-2.5 rounded-lg flex items-center gap-2 transition-all select-none ${isSelecting
                                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-black border-transparent'
                                    : 'bg-zinc-100 dark:bg-[#121214] hover:bg-zinc-200 dark:hover:bg-white/5 border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-white'
                                }`}
                        >
                            {t('select')}
                        </button>

                        {activeJobCount > 0 && onCancelAll && (
                            <button
                                onClick={() => {
                                    if (cancelStage === 'cancel') {
                                        onCancelAll();
                                        setCancelStage('reset');
                                    } else {
                                        onResetAll?.();
                                        setCancelStage('cancel');
                                    }
                                }}
                                className={`border text-xs font-bold px-4 py-2.5 rounded-lg flex items-center gap-2 transition-all select-none ${
                                    cancelStage === 'reset'
                                        ? 'bg-red-500/20 hover:bg-red-500/30 border-red-500/50 text-red-400 animate-pulse'
                                        : 'bg-red-500/10 hover:bg-red-500/20 border-red-500/30 text-red-500'
                                }`}
                            >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                {cancelStage === 'reset' ? t('resetGeneration') : t('cancelAll')} ({activeJobCount})
                            </button>
                        )}
                    </div>

                    {isSelecting && (
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 px-4 py-3">
                            <div className="text-sm text-zinc-600 dark:text-zinc-300">
                                {selectedSongs.length} {t('nSelected')}
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => {
                                        const next = new Set<string>();
                                        if (!allSelected) {
                                            selectableSongs.forEach(song => next.add(song.id));
                                        }
                                        setSelectedIds(next);
                                    }}
                                    className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-white/20"
                                >
                                    {allSelected ? t('clearAll') : t('selectAll')}
                                </button>
                                <button
                                    onClick={() => {
                                        if (!selectedSongs.length) return;
                                        onDeleteMany?.(selectedSongs);
                                        setSelectedIds(new Set());
                                        setIsSelecting(false);
                                    }}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${selectedSongs.length
                                            ? 'border-red-500 text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10'
                                            : 'border-zinc-200 dark:border-white/10 text-zinc-400 cursor-not-allowed'
                                        }`}
                                    disabled={!selectedSongs.length}
                                >
                                    {t('delete')}
                                </button>
                            </div>
                        </div>
                    )}
                    {/* Soft fade under the sticky header, over the width of the songs (24 px in from each side). */}
                    <div aria-hidden="true" data-song-list-fade className="pointer-events-none absolute top-full left-6 right-6 h-3.5 rounded-b-lg bg-gradient-to-b from-white dark:from-black to-transparent" />
                </div>

                {/* List */}
                <div className="space-y-2"> {/* Reduced vertical spacing */}
                    {listItems.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-64 text-zinc-500 space-y-4 border border-dashed border-zinc-200 dark:border-white/5 rounded-2xl bg-zinc-50 dark:bg-white/[0.02]">
                            <div className="w-16 h-16 rounded-full bg-zinc-100 dark:bg-white/5 flex items-center justify-center">
                                <Filter size={32} />
                            </div>
                            <p className="font-medium">{t('noSongsMatchFilters')}</p>
                            <button
                                onClick={() => { setActiveFilters(new Set()); setSearchQuery(''); }}
                                className="text-pink-600 dark:text-pink-500 text-sm font-bold hover:underline"
                            >
                                {t('clearFilters')}
                            </button>
                        </div>
                    ) : (
                        listItems.map((item) => (
                            item.type === 'song' ? (
                                <SongItem
                                    key={item.id}
                                    song={item.song}
                                    isCurrent={currentSong?.id === item.song.id}
                                    isSelected={selectedSong?.id === item.song.id}
                                    isSelectionMode={isSelecting}
                                    isChecked={selectedIds.has(item.song.id)}
                                    isLiked={likedSongIds.has(item.song.id)}
                                    isPlaying={isPlaying}
                                    isOwner={user?.id === item.song.userId}
                                    onPlay={() => onPlay(item.song)}
                                    onSelect={() => onSelect(item.song)}
                                    onToggleSelect={() => {
                                        if (item.song.isGenerating) return;
                                        setSelectedIds(prev => {
                                            const next = new Set(prev);
                                            if (next.has(item.song.id)) next.delete(item.song.id);
                                            else next.add(item.song.id);
                                            return next;
                                        });
                                    }}
                                    onToggleLike={() => onToggleLike(item.song.id)}
                                    onAddToPlaylist={() => onAddToPlaylist(item.song)}
                                    onAddToWorkspace={() => onAddToWorkspace(item.song)}
                                    onOpenVideo={() => onOpenVideo(item.song)}
                                    onOpenCoverRegen={() => onOpenCoverRegen && onOpenCoverRegen(item.song)}
                                    onShowDetails={() => onShowDetails && onShowDetails(item.song)}
                                    onNavigateToProfile={onNavigateToProfile}
                                    onReusePrompt={() => onReusePrompt(item.song)}
                                    onDelete={() => onDelete(item.song)}
                                    onSongUpdate={onSongUpdate}
                                    onUseAsReference={() => onUseAsReference(item.song)}
                                    onCoverSong={() => onCoverSong(item.song)}
                                    // Cancel button is also available during pre-flight (placeholder
                                    // card with no jobId yet) — pass `song.id` (= tempId) and the
                                    // App.tsx handler routes to the registered AbortController.
                                    onCancelJob={
                                      item.song.isGenerating
                                        ? () => onCancelJob?.(item.song.jobId || item.song.id)
                                        : undefined
                                    }
                                    // Reset works for both real-job and pre-flight cancelled cards
                                    // (pre-flight cancel sets stage='cancelled' too, no jobId needed
                                    // — Reset just removes the placeholder).
                                    onResetJob={
                                      item.song.stage === 'cancelled'
                                        ? () => onResetJob?.(item.song.jobId || item.song.id)
                                        : undefined
                                    }
                                />
                            ) : (
                                <UploadItem
                                    key={`upload_${item.id}`}
                                    track={item.track}
                                    isCurrent={currentSong?.id === uploadToSong(item.track).id}
                                    isPlaying={isPlaying}
                                    onPlay={() => onPlay(uploadToSong(item.track, item.createdAt))}
                                    onUseAsReference={() => onUseUploadAsReference(item.track)}
                                    onCoverSong={() => onCoverUpload(item.track)}
                                    onOpenVideo={() => onOpenVideo(uploadToSong(item.track, item.createdAt))}
                                    onAddToPlaylist={() => onAddToPlaylist(uploadToSong(item.track, item.createdAt))}
                                    onAddToWorkspace={() => onAddToWorkspace(uploadToSong(item.track, item.createdAt))}
                                />
                            )
                        ))
                    )}
                </div>
                {/* Soft fade at the bottom edge while the list scrolls, over the width of the songs, like the one under the header.
                    -bottom-32 cancels the scroll area's pb-32: a sticky offset counts from inside that padding, so bottom-0
                    left the fade 128 px above the edge, over a song. */}
                <div aria-hidden="true" data-song-list-bottom-fade className="pointer-events-none sticky -bottom-32 -mt-3.5 h-3.5 rounded-t-lg bg-gradient-to-t from-white dark:from-black to-transparent" />
            </div> {/* End container */}
        </div>
    );
};

interface SongItemProps {
    song: Song;
    isCurrent: boolean;
    isSelected: boolean;
    isSelectionMode: boolean;
    isChecked: boolean;
    isLiked: boolean;
    isPlaying: boolean;
    isOwner: boolean;
    onPlay: () => void;
    onSelect: () => void;
    onToggleSelect: () => void;
    onToggleLike: () => void;
    onAddToPlaylist: () => void;
    onAddToWorkspace: () => void;
    onOpenVideo: () => void;
    onOpenCoverRegen?: () => void;
    onShowDetails?: () => void;
    onNavigateToProfile?: (username: string) => void;
    /** null for an import: it has no prompt, and is deleted from the Library. */
    onReusePrompt: (() => void) | null;
    onDelete: (() => void) | null;
    onSongUpdate?: (updatedSong: Song) => void;
    onUseAsReference: () => void;
    onCoverSong: () => void;
    onCancelJob?: () => void;
    onResetJob?: () => void;
}

const SongItem: React.FC<SongItemProps> = ({
    song,
    isCurrent,
    isSelected,
    isSelectionMode,
    isChecked,
    isLiked,
    isPlaying,
    isOwner,
    onPlay,
    onSelect,
    onToggleSelect,
    onToggleLike,
    onAddToPlaylist,
    onAddToWorkspace,
    onOpenVideo,
    onOpenCoverRegen,
    onShowDetails,
    onNavigateToProfile,
    onReusePrompt,
    onDelete,
    onSongUpdate,
    onUseAsReference,
    onCoverSong,
    onCancelJob,
    onResetJob,
}) => {
    const { token } = useAuth();
    const { t } = useI18n();
    const [showDropdown, setShowDropdown] = useState(false);
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [imageError, setImageError] = useState(false);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [editedTitle, setEditedTitle] = useState(song.title);
    const titleInputRef = useRef<HTMLInputElement>(null);

    // Firefox émet `dragstart` sur l'élément glissable (la carte), pas sur le
    // nœud réellement sous le curseur — `e.target.closest()` y est donc
    // inutilisable. On note au mousedown, où `e.target` est correct, si le
    // geste a démarré dans une zone marquée `data-no-drag`.
    const noDragRef = useRef(false);

    useEffect(() => {
        if (isEditingTitle && titleInputRef.current) {
            titleInputRef.current.focus();
            titleInputRef.current.select();
        }
    }, [isEditingTitle]);

    const handleSaveTitle = async () => {
        if (!token || !isOwner || !editedTitle.trim() || editedTitle === song.title) {
            setIsEditingTitle(false);
            setEditedTitle(song.title);
            return;
        }

        try {
            const response = await songsApi.updateSong(song.id, { title: editedTitle.trim() }, token);
            setIsEditingTitle(false);
            // Update the parent component's song list
            if (onSongUpdate && response.song) {
                onSongUpdate(response.song);
            }
        } catch (error) {
            console.error('Failed to update title:', error);
            setEditedTitle(song.title);
            setIsEditingTitle(false);
        }
    };

    const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            void handleSaveTitle();
        } else if (e.key === 'Escape') {
            setEditedTitle(song.title);
            setIsEditingTitle(false);
        }
    };

    return (
        <>
        <div
            onClick={onSelect}
            onMouseDownCapture={(e) => {
                noDragRef.current = Boolean((e.target as HTMLElement).closest('[data-no-drag]'));
    }}
            draggable={Boolean(song.audioUrl) && !song.isGenerating}
            onDragStart={(e) => {
                if (noDragRef.current || (e.target as HTMLElement).closest('[data-no-drag]')) {
                    e.preventDefault();
                    return;
                }
                 
               if (!song.audioUrl || song.isGenerating) return;
                e.dataTransfer.effectAllowed = 'copy';
                e.dataTransfer.setData('application/x-ace-audio', JSON.stringify({
                    url: song.audioUrl,
                    title: song.title || t('untitled'),
                    source: 'song',
                }));
                const preview = createDragPreview(e.currentTarget);
                const rect = e.currentTarget.getBoundingClientRect();
                const offsetX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const offsetY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                e.dataTransfer.setDragImage(preview, offsetX, offsetY);
                setTimeout(() => {
                    try {
                        preview.remove();
                    } catch {
                        // ignore
                    }
                }, 0);
            }}
            className={`group flex items-center gap-4 p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-[#18181b] transition-all cursor-pointer border ${isSelected ? 'bg-zinc-100 dark:bg-[#18181b] border-zinc-200 dark:border-white/10' : 'border-transparent bg-transparent'} ${song.audioUrl && !song.isGenerating ? 'cursor-grab active:cursor-grabbing' : ''}`}
        >
            {isSelectionMode && (
                <button aria-label={t('select')}
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelect();
                    }}
                    className={`w-5 h-5 rounded border flex items-center justify-center transition-colors ${isChecked
                            ? 'bg-pink-600 border-pink-600 text-white'
                            : 'border-zinc-300 dark:border-zinc-600 text-transparent hover:border-zinc-400 dark:hover:border-zinc-500'
                        } ${song.isGenerating ? 'opacity-40 cursor-not-allowed' : ''}`}
                    disabled={song.isGenerating}
                    aria-pressed={isChecked}
                >
                    <Check size={12} strokeWidth={3} className={isChecked ? 'text-white' : 'text-transparent'} />
                </button>
            )}

            {/* Cover Art - Reduced size */}
            <div className="relative w-16 h-16 flex-shrink-0 rounded-md bg-zinc-200 dark:bg-zinc-800 overflow-hidden shadow-sm group/image">
                {/* Use gradient fallback if no coverUrl or image fails to load */}
                {(!song.coverUrl || imageError) ? (
                    <AlbumCover seed={song.id || song.title} size="full" className={`w-full h-full ${song.isGenerating ? 'opacity-20 blur-sm' : 'opacity-100'}`} />
                ) : (
                    <img
                        src={song.coverUrl}
                        alt={song.title}
                        className={`w-full h-full object-cover transition-opacity ${song.isGenerating ? 'opacity-20 blur-sm' : 'opacity-100'}`}
                        onError={() => setImageError(true)}
                    />
                )}

                {song.isGenerating ? (
                    <div className="absolute inset-0 bg-black/40 flex flex-col items-center justify-center gap-1">
                        {song.queuePosition ? (
                            /* Queue indicator */
                            <>
                                <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center">
                                    <Clock size={14} className="text-amber-400" />
                                </div>
                                <span className="text-[10px] font-medium text-amber-400 leading-none">#{song.queuePosition}</span>
                            </>
                        ) : (
                            /* Generating - Music Waveform Animation */
                            <div className="flex items-end gap-1 h-6">
                                <div className="w-1 bg-pink-500 rounded-full music-bar-anim" style={{ animationDelay: '0.0s' }}></div>
                                <div className="w-1 bg-pink-500 rounded-full music-bar-anim" style={{ animationDelay: '0.2s' }}></div>
                                <div className="w-1 bg-pink-500 rounded-full music-bar-anim" style={{ animationDelay: '0.4s' }}></div>
                                <div className="w-1 bg-pink-500 rounded-full music-bar-anim" style={{ animationDelay: '0.1s' }}></div>
                            </div>
                        )}
                    </div>
                ) : (
                    <div
                        className={`absolute inset-0 bg-black/40 flex items-center justify-center backdrop-blur-[1px] cursor-pointer transition-opacity duration-200 ${isCurrent ? 'opacity-100' : 'opacity-0 group-hover/image:opacity-100'}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onPlay();
                        }}
                    >
                        <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-lg transform transition-transform hover:scale-105">
                            {isCurrent && isPlaying ? (
                                <Pause fill="black" className="text-black w-5 h-5" />
                            ) : (
                                <Play fill="black" className="text-black ml-1 w-5 h-5" />
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Content */}
            <div className="flex-1 min-w-0 flex flex-col justify-between py-1">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        {isEditingTitle && isOwner ? (
                            <input
                                ref={titleInputRef}
                                type="text"
                                value={editedTitle}
                                maxLength={200}
                                onChange={(e) => setEditedTitle(e.target.value)}
                                onBlur={handleSaveTitle}
                                onKeyDown={handleTitleKeyDown}
                                onClick={(e) => e.stopPropagation()}
                                className="font-bold text-lg bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded border border-pink-500 focus:outline-none text-zinc-900 dark:text-white min-w-0 flex-1"
                            />
                        ) : (
                            <h3
                                className={`font-bold text-lg truncate ${isCurrent ? 'text-pink-600 dark:text-pink-500' : 'text-zinc-900 dark:text-white'} ${isOwner && !song.isGenerating ? 'cursor-pointer hover:underline' : ''}`}
                                onClick={(e) => {
                                    if (isOwner && !song.isGenerating) {
                                        e.stopPropagation();
                                        setEditedTitle(song.title); // the title may have been renamed elsewhere since
                                        setIsEditingTitle(true);
                                    }
                                }}
                            >
                                {song.title || (song.isGenerating ? (song.queuePosition ? t('queued') : (t(song.stage as TranslationKey) || song.stage || t('creating'))) : t('untitled'))}
                            </h3>
                        )}
                        <span
                          className="inline-flex items-center justify-center text-[9px] font-bold text-white bg-gradient-to-r from-pink-500 to-purple-500 px-1.5 py-0.5 rounded-sm shadow-sm"
                          title={[
                            `DiT: ${song.ditModel || '?'}`,
                            // Only show LM line when a real local model was used
                            // for this track. With run-no-lm.bat or when text was
                            // generated through OpenRouter, lmModel is empty/null
                            // and "LM: ? (pt)" is just noise.
                            song.lmModel ? `LM: ${song.lmModel} (${song.lmBackend || '?'})` : null,
                            song.openrouterModel ? `Text: openrouter (${song.openrouterModel})` : null,
                          ].filter(Boolean).join(' | ')}
                        >
                            {getModelDisplayName(song.ditModel)}
                        </span>
                        {song.generationTime != null && song.generationTime > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] text-zinc-400 dark:text-zinc-500" title={t('generationTime') || 'Generation time'}>
                                <Timer size={10} />
                                {song.generationTime}s
                            </span>
                        )}
                        {song.isPublic === false && (
                            <Lock size={12} className="text-zinc-400 dark:text-zinc-500" />
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <div
                            className="flex items-center gap-1.5 cursor-pointer hover:opacity-80 transition-opacity"
                            onClick={(e) => {
                                e.stopPropagation();
                                if (song.creator && onNavigateToProfile) {
                                    onNavigateToProfile(song.creator);
                                }
                            }}
                        >
                            <div className="w-4 h-4 rounded-full bg-purple-500 text-[8px] flex items-center justify-center font-bold text-white">
                                {(song.creator?.[0] || 'U').toUpperCase()}
                            </div>
                            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors hover:underline">
                                {song.creator || t('unknown')}
                            </span>
                        </div>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-500 line-clamp-2 pt-1 font-medium max-w-2xl">
                        {song.style}
                    </p>
                    {song.isGenerating && (
                        <div className="pt-2">
                            <div className="h-1 rounded-full bg-zinc-200/70 dark:bg-white/10 overflow-hidden">
                                <div
                                    className={`h-full bg-gradient-to-r from-pink-500 to-purple-600 transition-all ${song.progress === undefined ? 'opacity-40' : ''}`}
                                    style={{
                                        width: `${Math.min(
                                            100,
                                            Math.max(0, ((song.progress ?? 0) > 1 ? (song.progress ?? 0) / 100 : (song.progress ?? 0)) * 100)
                                        )}%`,
                                    }}
                                />
                            </div>
                            {/* Cancel button removed here — there's already one rendered
                                next to the stage label on the right side of the row, which
                                stays in sync with the Reset state. Two buttons in a single
                                card looked like an accidental duplicate. */}
                        </div>
                    )}
                </div>

                {/* Actions Row - Hidden while generating */}
                {!song.isGenerating && (
                    <div className="flex flex-wrap items-center gap-1 pt-2" data-no-drag>
                        {!isImport(song.id) && (
                            <>
                                <button
                                    aria-label={t('btnLike')}
                                    aria-pressed={isLiked}
                                    className={`flex items-center gap-1 px-3 py-1.5 rounded-full hover:bg-white/5 transition-colors ${isLiked ? 'text-pink-600 dark:text-pink-500 bg-pink-100 dark:bg-pink-500/10' : 'text-zinc-400 hover:text-black dark:hover:text-white'}`}
                                    onClick={(e) => { e.stopPropagation(); onToggleLike(); }}
                                >
                                    <ThumbsUp size={16} fill={isLiked ? "currentColor" : "none"} />
                                    {(song.likeCount || 0) > 0 && (
                                        <span className="text-xs font-bold">{song.likeCount}</span>
                                    )}
                                </button>

                                <button
                                    className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                                    onClick={(e) => { e.stopPropagation(); setShareModalOpen(true); }}
                                    title={t('share')}
                                >
                                    <Share2 size={16} />
                                </button>
                            </>
                        )}

                        <button
                            className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                            onClick={(e) => { e.stopPropagation(); onOpenVideo(); }}
                            title={t('createVideo')}
                        >
                            <Video size={16} />
                        </button>

                        {/* Manual cover regeneration — opens CoverRegenModal where the user can
                            write a prompt and either generate with the local image model
                            (GPU) or upload a custom image from disk. Only shown for owned songs. */}
                        {isOwner && (
                            <button
                                className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                                onClick={(e) => { e.stopPropagation(); if (onOpenCoverRegen) onOpenCoverRegen(); }}
                                title={t('coverRegen.openTooltip') || 'Regenerate cover'}
                            >
                                <ImagePlus size={16} />
                            </button>
                        )}

                        <button
                            className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors ml-auto"
                            onClick={(e) => { e.stopPropagation(); onAddToPlaylist(); }}
                            title={t('addToPlaylist')}
                        >
                            <ListPlus size={16} />
                        </button>

                        {/* Info Button - Visible only on small/medium screens where sidebar is hidden */}
                        <button
                            className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors xl:hidden"
                            onClick={(e) => { e.stopPropagation(); if (onShowDetails) onShowDetails(); }}
                            title={t('songDetails')}
                        >
                            <Info size={16} />
                        </button>

                        <div className="relative">
                            <button aria-label={t('btnMore')}
                                className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setShowDropdown(!showDropdown);
                                }}
                            >
                                <MoreHorizontal size={16} />
                            </button>
                            <SongDropdownMenu
                                song={song}
                                isOpen={showDropdown}
                                onClose={() => setShowDropdown(false)}
                                isOwner={isOwner}
                                onCreateVideo={onOpenVideo}
                                onReusePrompt={onReusePrompt}
                                onAddToPlaylist={onAddToPlaylist}
                                onAddToWorkspace={onAddToWorkspace}
                                onDelete={onDelete}
                                onShare={() => setShareModalOpen(true)}
                                onUseAsReference={onUseAsReference}
                                onCoverSong={onCoverSong}
                            />
                        </div>
                    </div>
                )}
            </div>

            {/* Timestamp / Status */}
            <div className="text-xs font-mono text-zinc-500 dark:text-zinc-600 self-start pt-1 text-right">
                {song.isGenerating ? (
                    <div className="flex flex-col items-end gap-0.5">
                        <span className={song.queuePosition ? 'text-amber-500' : 'text-pink-500'}>
                            {song.queuePosition ? `#${song.queuePosition}` : (t(song.stage as TranslationKey) || song.stage || t('creating'))}
                        </span>
                        {onCancelJob && (
                            <button
                                onClick={(e) => { e.stopPropagation(); onCancelJob(); }}
                                className="text-[10px] text-zinc-500 hover:text-red-400 transition-colors font-sans"
                            >
                                {t('cancelGeneration')}
                            </button>
                        )}
                    </div>
                ) : song.stage === 'cancelled' && onResetJob ? (
                    <div className="flex flex-col items-end gap-0.5">
                        <span className="text-red-400 text-[10px] font-sans">{t('cancelGeneration')}</span>
                        <button
                            onClick={(e) => { e.stopPropagation(); onResetJob(); }}
                            className="text-[10px] text-red-400 hover:text-red-300 transition-colors font-sans animate-pulse font-bold"
                        >
                            {t('resetGeneration')}
                        </button>
                    </div>
                ) : song.duration}
            </div>
        </div>

        {shareModalOpen && (
            <ModalSlot>
                <ShareModal
                    isOpen={shareModalOpen}
                    onClose={() => setShareModalOpen(false)}
                    song={song}
                />
            </ModalSlot>
        )}
        </>
    );
};

const UploadItem: React.FC<{
    track: { id: string; filename: string; audio_url: string; cover_url?: string | null; duration?: number | null; analysis?: AudioAnalysis | null };
    onPlay: () => void;
    onUseAsReference: () => void;
    onCoverSong: () => void;
    /** Video Studio for the import (its cover and its timed lyrics from the analysis). */
    onOpenVideo: () => void;
    /** Playlists and workspaces take imports too (the server keeps them apart from the created songs). */
    onAddToPlaylist: () => void;
    onAddToWorkspace: () => void;
    /** The import is the song in the player (drawn as such, like a created song). */
    isCurrent?: boolean;
    isPlaying?: boolean;
}> = ({ track, onPlay, onUseAsReference, onCoverSong, onOpenVideo, onAddToPlaylist, onAddToWorkspace, isCurrent = false, isPlaying = false }) => {
    return (
        <SongItem
            song={uploadToSong(track)}
            isCurrent={isCurrent}
            isSelected={false}
            isSelectionMode={false}
            isChecked={false}
            isLiked={false}
            isPlaying={isPlaying}
            isOwner={false}
            onPlay={() => onPlay()}
            onSelect={() => onPlay()}
            onToggleSelect={() => undefined}
            onToggleLike={() => undefined}
            onAddToPlaylist={onAddToPlaylist}
            onAddToWorkspace={onAddToWorkspace}
            onOpenVideo={onOpenVideo}
            onShowDetails={() => undefined}
            onNavigateToProfile={() => undefined}
            onReusePrompt={null}
            onDelete={null}
            onUseAsReference={onUseAsReference}
            onCoverSong={onCoverSong}
        />
    );
};
