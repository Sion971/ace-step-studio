import React, { useState, useEffect, useRef } from 'react';
import { ShareModal, StemSeparationModal, ModalSlot } from './lazyModals';
import { Song } from '../types';
import { Heart, Share2, Play, Pause, X, Copy, MoreVertical, Download, Repeat, Video, Music, Link as LinkIcon, Edit3, Layers, ChevronDown, ClipboardCopy, ImagePlus, AudioLines, Bookmark, BookmarkCheck } from 'lucide-react';
import { songsApi, savedStylesApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { SongDropdownMenu } from './SongDropdownMenu';
import { saveSongAudio } from '../utils/downloadSong';
import { isImport } from '../services/uploadSong';
import { AlbumCover } from './AlbumCover';
import { formatTimeSignature } from '../services/timeSignature';
import { openInStudio, songItem } from './openInStudio';

interface RightSidebarProps {
    song: Song | null;
    onClose?: () => void;
    onOpenVideo: () => void;
    onOpenCoverRegen?: () => void;
    onReuse: (song: Song) => void;
    onUseAsReference: (song: Song) => void;
    onCoverSong: (song: Song) => void;
    onSongUpdate?: (song: Song) => void;
    onNavigateToProfile?: (username: string) => void;
    onNavigateToSong?: (songId: string) => void;
    isLiked?: boolean;
    onToggleLike?: (songId: string) => void;
    onDelete: (song: Song) => void;
    onAddToPlaylist: (song: Song) => void;
    onAddToWorkspace: (song: Song) => void;
    onPlay?: (song: Song) => void;
    isPlaying?: boolean;
    currentSong?: Song | null;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({ song, onClose, onOpenVideo, onOpenCoverRegen, onReuse, onUseAsReference, onCoverSong, onSongUpdate, onNavigateToProfile, onNavigateToSong, isLiked, onToggleLike, onDelete, onAddToPlaylist, onAddToWorkspace, onPlay, isPlaying, currentSong }) => {
    const { token, user } = useAuth();
    const { t } = useI18n();
    const [showMenu, setShowMenu] = useState(false);
    // Realigning the synchronised lyrics with Whisper: running, then the result line under the button.
    const [realignNote, setRealignNote] = useState<{ ok: boolean; text: string } | null>(null);
    const [tagsExpanded, setTagsExpanded] = useState(false);
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [showStemModal, setShowStemModal] = useState(false);
    const [copiedStyle, setCopiedStyle] = useState(false);
    const [savedStyle, setSavedStyle] = useState(false);
    const [copiedLyrics, setCopiedLyrics] = useState(false);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [titleDraft, setTitleDraft] = useState('');
    const [titleError, setTitleError] = useState<string | null>(null);
    const [isSavingTitle, setIsSavingTitle] = useState(false);

    // Read at each render: a song from someone else never shows the owner's buttons, not even for one render.
    const isOwner = !!song && !!user && user.id === song.userId;

    // The result line of a realignment belongs to the song it was made for: another song opened meanwhile gets neither
    // the line nor a disabled button, and the realigned song is updated from its latest version.
    const openSongRef = useRef(song);
    openSongRef.current = song;
    const [realigningId, setRealigningId] = useState<string | null>(null);
    const realigning = realigningId !== null && realigningId === song?.id;
    useEffect(() => { setRealignNote(null); }, [song?.id]);

    useEffect(() => {
        if (song) {
            setTitleDraft(song.title || '');
            setIsEditingTitle(false);
            setTitleError(null);
            setIsSavingTitle(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new song resets the title editor; an edit of the same song keeps the draft
    }, [song?.id]);

    const startTitleEdit = () => {
        if (!song || !isOwner) return;
        setTitleDraft(song.title || '');
        setTitleError(null);
        setIsEditingTitle(true);
    };

    const cancelTitleEdit = () => {
        if (!song) return;
        setTitleDraft(song.title || '');
        setTitleError(null);
        setIsEditingTitle(false);
    };

    const saveTitleEdit = async () => {
        if (!song) return;
        if (!token) {
            setTitleError(t('renameNeedsSignIn'));
            return;
        }
        const trimmed = titleDraft.trim();
        if (!trimmed) {
            setTitleError(t('renameEmptyTitle'));
            return;
        }
        if (trimmed === song.title) {
            setIsEditingTitle(false);
            return;
        }
        setIsSavingTitle(true);
        setTitleError(null);
        try {
            await songsApi.updateSong(song.id, { title: trimmed }, token);
            onSongUpdate?.({ ...song, title: trimmed });
            setIsEditingTitle(false);
        } catch (err) {
            setTitleError(err instanceof Error && err.message ? `${t('renameFailed')} ${err.message}` : t('renameFailed'));
        } finally {
            setIsSavingTitle(false);
        }
    };

    const getSourceLabel = (url?: string) => {
        if (!url) return 'None';
        try {
            const parsed = new URL(url, window.location.origin);
            const name = decodeURIComponent(parsed.pathname.split('/').pop() || url);
            return name.replace(/\.[^/.]+$/, '') || name;
        } catch {
            const parts = url.split('/');
            const name = decodeURIComponent(parts[parts.length - 1] || url);
            return name.replace(/\.[^/.]+$/, '') || name;
        }
    };

    if (!song) return (
        <div className="w-full h-full bg-zinc-50 dark:bg-suno-panel flex items-center justify-center text-zinc-400 dark:text-zinc-500 text-sm transition-colors duration-300">
            <div className="flex flex-col items-center gap-2">
                <Music size={40} className="text-zinc-300 dark:text-zinc-700" />
                <p>{t('selectSongToView')}</p>
            </div>
        </div>
    );

    return (
        <div className="w-full h-full bg-zinc-50 dark:bg-suno-panel flex flex-col relative transition-colors duration-300">

            {/* Header */}
            <div className="relative h-14 flex items-center justify-between px-4 flex-shrink-0 bg-zinc-50/50 dark:bg-suno-panel/50 backdrop-blur-md z-10">
                <span className="font-semibold text-sm text-zinc-900 dark:text-white">{t('songDetails')}</span>
                <button aria-label={t('btnClose')}
                    onClick={onClose}
                    className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded-full text-zinc-500 dark:text-zinc-400 transition-colors"
                >
                    <X size={18} />
                </button>
                {/* Soft fade instead of a separator line, over the width of the content (20 px in from each side). */}
                <div aria-hidden="true" className="pointer-events-none absolute top-full left-5 right-5 h-3.5 rounded-b-lg bg-gradient-to-b from-zinc-50 dark:from-suno-panel to-transparent" />
            </div>

            {/* Soft fade on the bottom edge of the panel, over the width of the content (20 px in from each side), like the
                one under the title. It sits on the panel, outside the scrolling area, so its padding cannot lift it. */}
            <div aria-hidden="true" data-song-details-bottom-fade className="pointer-events-none absolute bottom-0 left-5 right-5 h-3.5 z-10 rounded-t-lg bg-gradient-to-t from-zinc-50 dark:from-suno-panel to-transparent" />

            <div className="flex-1 overflow-y-auto custom-scrollbar">
                <div className="p-5 pb-24 lg:pb-32 space-y-6">

                    {/* Cover Art */}
                    <div
                        className="group relative aspect-square w-full rounded-[14px] overflow-hidden shadow-2xl bg-zinc-200 dark:bg-zinc-800 ring-1 ring-black/5 dark:ring-white/10 cursor-pointer"
                        onClick={() => onPlay?.(song)}
                    >
                        {song.coverUrl ? (
                            <img src={song.coverUrl} alt={song.title} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        ) : null}
                        {!song.coverUrl && <AlbumCover seed={song.id || song.title} size="full" className="w-full h-full" />}

                        {/* Overlay Gradient */}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-60"></div>

                        {/* Play Button Overlay */}
                        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onPlay?.(song);
                                }}
                                className="w-16 h-16 rounded-full bg-white/95 dark:bg-white text-black flex items-center justify-center shadow-2xl hover:scale-110 transition-transform"
                            >
                                {isPlaying && currentSong?.id === song.id ? (
                                    <Pause size={28} fill="currentColor" />
                                ) : (
                                    <Play size={28} fill="currentColor" className="ml-1" />
                                )}
                            </button>
                        </div>

                        <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between">
                            <div className="flex items-center gap-2 text-white">
                                <Play size={16} fill="currentColor" />
                                <span className="text-xs font-bold font-mono">{song.viewCount || 0}</span>
                            </div>
                            <span className="text-[10px] font-bold text-black bg-white/90 px-1.5 py-0.5 rounded backdrop-blur-sm">
                                {song.duration}
                            </span>
                        </div>
                    </div>

                    {/* Title & Artist Block */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-start gap-2">
                            <div className="flex items-center gap-2 flex-1">
                                {!isEditingTitle ? (
                                    <h2
                                        onClick={isImport(song.id) ? undefined : () => onNavigateToSong?.(song.id)}
                                        className={`text-2xl font-bold text-zinc-900 dark:text-white leading-tight tracking-tight ${isImport(song.id) ? '' : 'cursor-pointer hover:underline'}`}
                                    >
                                        {song.title}
                                    </h2>
                                ) : (
                                    <div className="w-full">
                                        <input
                                            value={titleDraft}
                                            onChange={(e) => setTitleDraft(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    void saveTitleEdit();
                                                }
                                                if (e.key === 'Escape') {
                                                    e.preventDefault();
                                                    cancelTitleEdit();
                                                }
                                            }}
                                            className="w-full text-xl font-bold text-zinc-900 dark:text-white bg-white dark:bg-black/30 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-pink-500/40"
                                            maxLength={120}
                                            autoFocus
                                        />
                                        <div className="flex items-center gap-2 mt-2">
                                            <button
                                                onClick={() => void saveTitleEdit()}
                                                disabled={isSavingTitle}
                                                className="px-3 py-1.5 rounded-md text-xs font-semibold bg-pink-600 text-white hover:bg-pink-700 disabled:opacity-60"
                                            >
                                                {isSavingTitle ? t('saving') : t('save')}
                                            </button>
                                            <button
                                                onClick={cancelTitleEdit}
                                                disabled={isSavingTitle}
                                                className="px-3 py-1.5 rounded-md text-xs font-semibold bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/20 disabled:opacity-60"
                                            >
                                                {t('cancel')}
                                            </button>
                                            {titleError && (
                                                <span className="text-xs text-red-500">{titleError}</span>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="relative">
                                {isOwner && !isEditingTitle && (
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            startTitleEdit();
                                        }}
                                        className="text-zinc-400 hover:text-black dark:hover:text-white p-1 mr-1"
                                        title={t('renameSong')}
                                    >
                                        <Edit3 size={18} />
                                    </button>
                                )}
                                <button aria-label={t('btnMore')}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setShowMenu(!showMenu);
                                    }}
                                    className="text-zinc-400 hover:text-black dark:hover:text-white p-1"
                                >
                                    <MoreVertical size={20} />
                                </button>
                                <SongDropdownMenu
                                    song={song}
                                    isOpen={showMenu}
                                    onClose={() => setShowMenu(false)}
                                    isOwner={isOwner}
                                    onCreateVideo={onOpenVideo}
                                    onReusePrompt={() => onReuse(song)}
                                    onUseAsReference={() => onUseAsReference(song)}
                                    onCoverSong={() => onCoverSong(song)}
                                    onDelete={() => onDelete(song)}
                                    onAddToPlaylist={() => onAddToPlaylist(song)}
                                    onAddToWorkspace={() => onAddToWorkspace(song)}
                                    onShare={() => setShareModalOpen(true)}
                                />
                            </div>
                        </div>

                        <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-xs font-bold text-white shadow-sm ring-2 ring-white dark:ring-black">
                                {song.creator ? song.creator[0].toUpperCase() : 'A'}
                            </div>
                            <div className="flex flex-col">
                                <span
                                    onClick={() => song.creator && onNavigateToProfile?.(song.creator)}
                                    className="text-sm font-semibold text-zinc-900 dark:text-white hover:underline cursor-pointer"
                                >
                                    {song.creator || t('anonymous')}
                                </span>
                                <p className="text-xs text-zinc-500">{t('created')} {new Date(song.createdAt).toLocaleDateString()}</p>
                            </div>
                        </div>
                    </div>

                    {/* Main Actions */}
                    <div className="flex items-center justify-between px-3 py-2.5 bg-zinc-200/80 dark:bg-black/40 backdrop-blur-sm rounded-2xl border border-zinc-300/50 dark:border-white/5">
                        <button
                            onClick={onOpenVideo}
                            title={t('createVideo')}
                            className="p-3 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-300/50 dark:hover:bg-white/10 rounded-xl transition-all duration-200"
                        >
                            <Video size={18} strokeWidth={1.5} />
                        </button>
                        {/* Cover regen — only meaningful for owner; backend would 403 anyway */}
                        {isOwner && (
                            <button
                                onClick={onOpenCoverRegen}
                                title={t('coverRegen.openTooltip') || 'Regenerate cover'}
                                className="p-3 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-300/50 dark:hover:bg-white/10 rounded-xl transition-all duration-200"
                            >
                                <ImagePlus size={18} strokeWidth={1.5} />
                            </button>
                        )}
                        <button
                            onClick={() => {
                                const item = song ? songItem(song) : null;
                                if (item) openInStudio([item]);
                            }}
                            title={t('openInEditor')}
                            className="p-3 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-300/50 dark:hover:bg-white/10 rounded-xl transition-all duration-200"
                        >
                            <Edit3 size={18} strokeWidth={1.5} />
                        </button>
                        <button
                            onClick={() => onReuse(song)}
                            title={t('reusePrompt')}
                            className="p-3 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-300/50 dark:hover:bg-white/10 rounded-xl transition-all duration-200"
                        >
                            <Repeat size={18} strokeWidth={1.5} />
                        </button>
                        <button
                            onClick={() => {
                                if (!song?.audioUrl) return;
                                setShowStemModal(true);
                            }}
                            title={t('extractStems')}
                            className="p-3 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-300/50 dark:hover:bg-white/10 rounded-xl transition-all duration-200"
                        >
                            <Layers size={18} strokeWidth={1.5} />
                        </button>
                    </div>

                    {/* Icon Actions Row */}
                    <div className="flex items-center justify-between px-2 py-2">
                        <div className="flex items-center gap-6">
                            {!isImport(song.id) && (
                                <>
                                    <ActionButton
                                        icon={<Heart size={22} fill={isLiked ? 'currentColor' : 'none'} />}
                                        label={String(song.likeCount || 0)}
                                        active={isLiked}
                                        onClick={() => onToggleLike?.(song.id)}
                                    />
                                    <ActionButton icon={<Share2 size={22} />} onClick={() => setShareModalOpen(true)} />
                                </>
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                className="p-2 text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                                title={t('downloadAudio')}
                                onClick={() => void saveSongAudio(song)}
                            >
                                <Download size={20} />
                            </button>
                        </div>
                    </div>

                    {(song.generationParams?.referenceAudioUrl || song.generationParams?.sourceAudioUrl) && (
                        <div className="space-y-3">
                            <div className="flex items-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">
                                <LinkIcon size={14} />
                                {t('sources') || 'Sources'}
                            </div>
                            <div className="space-y-2">
                                {song.generationParams?.referenceAudioUrl && (
                                    <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/40 px-3 py-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <Music size={14} className="text-zinc-400" />
                                            <div className="min-w-0">
                                                <div className="text-xs text-zinc-500">{t('reference')}</div>
                                                <div className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                                                    {song.generationParams?.referenceAudioTitle || getSourceLabel(song.generationParams?.referenceAudioUrl)}
                                                </div>
                                            </div>
                                        </div>
                                            <button
                                                className="text-xs px-2 py-1 rounded-full border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors"
                                                onClick={() => {
                                                    if (!song.generationParams?.referenceAudioUrl || !onPlay) return;
                                                    const previewSong = {
                                                        id: `ref_${song.id}`,
                                                        title: song.generationParams?.referenceAudioTitle || getSourceLabel(song.generationParams?.referenceAudioUrl),
                                                        lyrics: '',
                                                        style: 'Reference',
                                                        coverUrl: song.coverUrl,
                                                        duration: '0:00',
                                                        createdAt: new Date(),
                                                        tags: [],
                                                        audioUrl: song.generationParams?.referenceAudioUrl,
                                                        isPublic: false,
                                                        userId: song.userId,
                                                        creator: song.creator,
                                                    };
                                                    onPlay(previewSong);
                                                }}
                                            >
                                                {t('play')}
                                            </button>
                                    </div>
                                )}
                                {song.generationParams?.sourceAudioUrl && (
                                    <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/40 px-3 py-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <Layers size={14} className="text-zinc-400" />
                                            <div className="min-w-0">
                                                <div className="text-xs text-zinc-500">
                                                    {song.generationParams?.taskType === 'repaint' ? t('repaintTask') : t('cover')}
                                                    <span className="ml-1 text-zinc-400">
                                                        · {t('audioCoverStrength') || 'influence'} {Math.round((song.generationParams?.audioCoverStrength ?? 1) * 100)}%
                                                        {/* Songs made before the fidelity was saved have none: nothing shown for them. */}
                                                        {song.generationParams?.taskType !== 'repaint' && typeof song.generationParams?.coverNoiseStrength === 'number' &&
                                                            ` · ${t('coverNoiseStrength')} ${Math.round(song.generationParams.coverNoiseStrength * 100)}%`}
                                                        {song.generationParams?.taskType === 'repaint' && (
                                                            <>
                                                                {song.generationParams?.repaintStrength !== undefined && ` · ${t('strength') || 'force'} ${Math.round((song.generationParams.repaintStrength ?? 0.5) * 100)}%`}
                                                                {(song.generationParams?.repaintingStart > 0 || (song.generationParams?.repaintingEnd > 0)) && ` · ${song.generationParams?.repaintingStart || 0}s—${song.generationParams?.repaintingEnd > 0 ? `${song.generationParams.repaintingEnd}s` : 'end'}`}
                                                            </>
                                                        )}
                                                    </span>
                                                </div>
                                                <div className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                                                    {song.generationParams?.sourceAudioTitle || getSourceLabel(song.generationParams?.sourceAudioUrl)}
                                                </div>
                                            </div>
                                        </div>
                                            <button
                                                className="text-xs px-2 py-1 rounded-full border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors"
                                                onClick={() => {
                                                    if (!song.generationParams?.sourceAudioUrl || !onPlay) return;
                                                    const previewSong = {
                                                        id: `cover_${song.id}`,
                                                        title: song.generationParams?.sourceAudioTitle || getSourceLabel(song.generationParams?.sourceAudioUrl),
                                                        lyrics: '',
                                                        style: 'Cover',
                                                        coverUrl: song.coverUrl,
                                                        duration: '0:00',
                                                        createdAt: new Date(),
                                                        tags: [],
                                                        audioUrl: song.generationParams?.sourceAudioUrl,
                                                        isPublic: false,
                                                        userId: song.userId,
                                                        creator: song.creator,
                                                    };
                                                    onPlay(previewSong);
                                                }}
                                            >
                                                {t('play')}
                                            </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="h-px bg-zinc-200 dark:bg-white/5 w-full"></div>

                    {/* Tags / Style */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <h2 className="text-sm font-bold text-zinc-900 dark:text-white uppercase tracking-wide">{t('songDetails')}</h2>
                            <div className="flex items-center gap-3">
                            {/* "My styles": keep this song's style, to put it back in the Style box of the Create tab later. */}
                            <button
                                type="button"
                                disabled={!token || !(song.style || (Array.isArray(song.tags) && song.tags.length > 0))}
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    const text = song.style?.trim() || (Array.isArray(song.tags) ? song.tags.join(', ') : '');
                                    if (!token || !text) return;
                                    try {
                                        await savedStylesApi.save(text, token, song.title || undefined);
                                        setSavedStyle(true);
                                        setTimeout(() => setSavedStyle(false), 2000);
                                    } catch (error) {
                                        console.error('Failed to save the style:', error);
                                    }
                                }}
                                className={`relative z-10 flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${savedStyle ? 'text-green-500' : 'text-zinc-500 hover:text-black dark:hover:text-white'}`}
                                title={t('saveStyle')}
                                data-save-song-style
                            >
                                {savedStyle ? <BookmarkCheck size={12} /> : <Bookmark size={12} />} {savedStyle ? t('styleSavedShort') : t('saveStyleShort')}
                            </button>
                            <button
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                        const allTags = Array.isArray(song.tags) && song.tags.length > 0
                                            ? song.tags.join(', ')
                                            : (song.style ?? '');
                                        if (!allTags) return;
                                        await navigator.clipboard.writeText(allTags);
                                        setCopiedStyle(true);
                                        setTimeout(() => setCopiedStyle(false), 2000);
                                    } catch (error) {
                                        console.error('Failed to copy style tags:', error);
                                    }
                                }}
                                className={`relative z-10 flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${copiedStyle ? 'text-green-500' : 'text-zinc-500 hover:text-black dark:hover:text-white'}`}
                                title={t('copyAllTags')}
                            >
                                <Copy size={12} /> {copiedStyle ? t('copied') : t('copy')}
                            </button>
                            </div>
                        </div>
                        <div
                            onClick={() => setTagsExpanded(!tagsExpanded)}
                            className={`flex flex-wrap gap-1.5 cursor-pointer relative ${!tagsExpanded ? 'max-h-[22px] overflow-hidden' : ''}`}
                        >
                            {Array.isArray(song.tags) && song.tags.length > 0 ? (
                                song.tags.map(tag => (
                                    <span key={tag} className="px-2 py-0.5 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 border border-zinc-200 dark:border-white/10 rounded text-[11px] font-medium text-zinc-600 dark:text-zinc-300 transition-colors">
                                        {tag}
                                    </span>
                                ))
                            ) : (
                                (song.style || '').split(',').filter(Boolean).map((tag, idx) => (
                                    <span key={idx} className="px-2 py-0.5 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 border border-zinc-200 dark:border-white/10 rounded text-[11px] font-medium text-zinc-600 dark:text-zinc-300 transition-colors">
                                        {tag.trim()}
                                    </span>
                                ))
                            )}
                            {!tagsExpanded && (
                                <span className="absolute right-0 top-0 px-2 py-0.5 bg-zinc-200 dark:bg-zinc-700 rounded text-[11px] font-medium text-zinc-600 dark:text-zinc-300 pointer-events-none">
                                    +{t('more')}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Generation Parameters Accordion */}
                    {(() => {
                        const p = song.generationParams || {};
                        const hasParams = song.bpm || song.keyScale || song.ditModel || p.inferenceSteps;
                        if (!hasParams) return null;

                        const paramRows: [string, string | number | undefined][] = [
                            ['Model', song.ditModel?.replace('acestep-v15-', '')],
                            ['LM', song.lmModel ? `${song.lmModel.replace('acestep-5Hz-lm-', '')} (${song.lmBackend || 'pt'})` : undefined],
                            ['BPM', song.bpm && song.bpm > 0 ? song.bpm : undefined],
                            ['Key', song.keyScale],
                            ['Time', formatTimeSignature(song.timeSignature) || undefined],
                            ['Duration', song.duration && song.duration !== '0:00' ? song.duration : undefined],
                            ['Steps', p.inferenceSteps],
                            ['Guidance', p.guidanceScale != null ? p.guidanceScale : undefined],
                            ['Sampler', p.samplerMode],
                            ['Scheduler', p.schedulerType],
                            ['Method', p.inferMethod?.toUpperCase()],
                            ['Shift', p.shift],
                            ['Seed', p.seed],
                            ['Thinking', p.thinking ? 'ON' : undefined],
                            ['ADG', p.useAdg ? 'ON' : undefined],
                            ['CFG Interval', p.cfgIntervalStart != null && p.cfgIntervalEnd != null && (p.cfgIntervalStart > 0 || p.cfgIntervalEnd < 1) ? `${p.cfgIntervalStart}–${p.cfgIntervalEnd}` : undefined],
                            ['Vel. Clamp', p.velocityNormThreshold > 0 ? p.velocityNormThreshold : undefined],
                            ['Vel. EMA', p.velocityEmaFactor > 0 ? p.velocityEmaFactor : undefined],
                            [t('coverStrength'), p.audioCoverStrength != null && p.audioCoverStrength < 1 ? p.audioCoverStrength : undefined],
                            ['Task', p.taskType && p.taskType !== 'text2music' ? p.taskType : undefined],
                            ['Format', p.audioFormat?.toUpperCase()],
                            [t('genTime'), song.generationTime ? `${song.generationTime.toFixed(1)}s` : undefined],
                        ];
                        const visibleRows = paramRows.filter(([, v]) => v !== undefined && v !== null && v !== '');

                        const copyText = visibleRows.map(([k, v]) => `${k}: ${v}`).join('\n');

                        return (
                            <details className="group">
                                <summary className="flex items-center justify-between cursor-pointer px-3 py-2 rounded-[14px] bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 transition-colors">
                                    <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
                                        {song.ditModel && (
                                            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-200 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 font-medium">
                                                {song.ditModel.replace('acestep-v15-', '')}
                                            </span>
                                        )}
                                        {p.inferenceSteps && (
                                            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-200 dark:bg-white/10 text-zinc-600 dark:text-zinc-400">
                                                {p.inferenceSteps} {t('steps')}
                                            </span>
                                        )}
                                        {p.samplerMode && p.samplerMode !== 'euler' && (
                                            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-200 dark:bg-white/10 text-zinc-700 dark:text-zinc-300">
                                                {p.samplerMode}
                                            </span>
                                        )}
                                        {p.schedulerType && p.schedulerType !== 'linear' && (
                                            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-200 dark:bg-white/10 text-zinc-700 dark:text-zinc-300">
                                                {p.schedulerType}
                                            </span>
                                        )}
                                    </div>
                                    <ChevronDown size={14} className="text-zinc-400 transition-transform group-open:rotate-180 flex-shrink-0 ml-2" />
                                </summary>
                                <div className="mt-2 space-y-1">
                                    <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] px-1">
                                        {visibleRows.map(([label, value]) => (
                                            <React.Fragment key={label}>
                                                <span className="text-zinc-500 dark:text-zinc-500 text-right whitespace-nowrap">{label}</span>
                                                <span className="text-zinc-800 dark:text-zinc-200 font-mono truncate">{String(value)}</span>
                                            </React.Fragment>
                                        ))}
                                    </div>
                                    <button
                                        onClick={async () => {
                                            await navigator.clipboard.writeText(copyText);
                                        }}
                                        className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-200 dark:bg-white/5 hover:bg-zinc-300 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-400 text-[11px] font-medium transition-colors mt-2"
                                    >
                                        <ClipboardCopy size={12} />
                                        {t('copyParams')}
                                    </button>
                                </div>
                            </details>
                        );
                    })()}

                    {/* Download LRC */}
                    {song.lrcContent && song.lrcContent.trim().length > 0 && (
                        <button
                            onClick={() => {
                                const blob = new Blob([song.lrcContent!], { type: 'text/plain;charset=utf-8' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `${song.title || 'song'}.lrc`;
                                a.click();
                                URL.revokeObjectURL(url);
                            }}
                            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[14px] bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-400 text-xs font-medium transition-colors"
                        >
                            <Download size={14} />
                            {t('downloadLrc') || 'Download LRC'}
                        </button>
                    )}

                    {/* Realign the synchronised lyrics with Whisper (the engine's LRC is often wrong at the start) */}
                    {isOwner && song.lyrics && song.lyrics.trim().length > 0 && !/^\[instrumental\]$/i.test(song.lyrics.trim()) && (
                        <div className="space-y-1">
                            <button
                                disabled={realigning || !token}
                                title={t('realignLyricsHint')}
                                onClick={async () => {
                                    if (!token) return;
                                    const id = song.id;
                                    const stillOpen = () => openSongRef.current?.id === id;
                                    setRealigningId(id);
                                    setRealignNote(null);
                                    try {
                                        const r = await songsApi.realignLyrics(id, token);
                                        onSongUpdate?.({ ...(stillOpen() ? openSongRef.current! : song), lrcContent: r.lrcContent });
                                        if (stillOpen()) setRealignNote({ ok: true, text: t('realignLyricsDone').replace('{heard}', String(r.heardLines)).replace('{total}', String(r.totalLines)) });
                                    } catch (e) {
                                        const code = (e as { code?: string })?.code;
                                        const reason = e instanceof Error ? e.message.replace(/^\d{3}:\s*/, '') : '';
                                        if (stillOpen()) setRealignNote({
                                            ok: false,
                                            text: code === 'NO_WHISPER' ? t('realignLyricsNoWhisper')
                                                : code === 'TOO_FEW_WORDS' ? t('realignLyricsTooFew')
                                                : code === 'training_running' ? t('trainingRunningBusy')
                                                : code === 'benchmark_running' ? t('benchmarkRunningBusy')
                                                : `${t('realignLyricsFailed')} ${reason}`,
                                        });
                                    } finally {
                                        setRealigningId(cur => (cur === id ? null : cur));
                                    }
                                }}
                                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[14px] bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-400 text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-wait"
                            >
                                <AudioLines size={14} className={realigning ? 'animate-pulse' : ''} />
                                {realigning ? t('realignLyricsRunning') : t('realignLyrics')}
                            </button>
                            {realignNote && (
                                <p className={`text-[11px] px-1 ${realignNote.ok ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>{realignNote.text}</p>
                            )}
                        </div>
                    )}

                    {/* Lyrics Section */}
                    <div className="bg-white dark:bg-black/20 rounded-[14px] border border-zinc-200 dark:border-white/5 overflow-hidden">
                        <div className="px-4 py-3 border-b border-zinc-100 dark:border-white/5 flex items-center justify-between bg-zinc-50 dark:bg-white/5">
                            <h3 className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider mb-2 flex items-center justify-between">{t('lyricsSection')}</h3>
                            <button
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                        if (song.lyrics) {
                                            await navigator.clipboard.writeText(song.lyrics);
                                            setCopiedLyrics(true);
                                            setTimeout(() => setCopiedLyrics(false), 2000);
                                        }
                                    } catch (error) {
                                        console.error('Failed to copy lyrics:', error);
                                    }
                                }}
                                className={`flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${copiedLyrics ? 'text-green-500' : 'text-zinc-500 hover:text-black dark:hover:text-white'}`}
                            >
                                <Copy size={12} /> {copiedLyrics ? t('copied') : t('copy')}
                            </button>
                        </div>
                        <div className="p-4 max-h-[300px] overflow-y-auto custom-scrollbar">
                            <div className="text-sm text-zinc-700 dark:text-zinc-300 font-mono whitespace-pre-wrap leading-relaxed opacity-90">
                                {song.lyrics || <div className="text-zinc-400 dark:text-zinc-600 italic text-center py-8">{t('instrumental')}<br /><span className="text-xs not-italic">{t('noLyricsGenerated')}</span></div>}
                            </div>
                        </div>
                    </div>

                </div>
            </div>

            {song && shareModalOpen && (
                <ModalSlot>
                    <ShareModal
                        isOpen={shareModalOpen}
                        onClose={() => setShareModalOpen(false)}
                        song={song}
                    />
                </ModalSlot>
            )}
            {showStemModal && song?.audioUrl && (
                <ModalSlot>
                    <StemSeparationModal
                        audioUrl={song.audioUrl}
                        song={song}
                        onClose={() => setShowStemModal(false)}
                    />
                </ModalSlot>
            )}
        </div>
    );
};

const ActionButton: React.FC<{ icon: React.ReactNode; label?: string; active?: boolean; onClick?: () => void }> = ({ icon, label, active, onClick }) => (
    <button
        onClick={onClick}
        className={`flex items-center gap-1.5 ${active ? 'text-pink-600 dark:text-pink-500' : 'text-zinc-400'} hover:text-black dark:hover:text-white transition-colors`}
    >
        {icon}
        {label && <span className="text-xs font-semibold">{label}</span>}
    </button>
);
