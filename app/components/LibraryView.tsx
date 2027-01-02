import React, { useState } from 'react';
import { ShareModal, ModalSlot } from './lazyModals';
import { Song, Playlist } from '../types';
import { Heart, Plus, Music, Play, MoreHorizontal, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SongDropdownMenu } from './SongDropdownMenu';
import { AlbumCover } from './AlbumCover';
import { TrashTab } from './TrashTab';
import { useI18n } from '../context/I18nContext';

import { parseServerDate } from '../utils/serverDate';
interface LibraryViewProps {
  allSongs: Song[];
  likedSongs: Song[];
  playlists: Playlist[];
  // Distinctes depuis la separation par `kind` (voir migration_playlists_kind.sql) :
  // `playlists` ne contient plus que les vraies playlists, `workspaces` les
  // espaces de travail. Les deux etaient auparavant le MEME tableau.
  workspaces: Playlist[];
  // Sur quel onglet s'ouvrir — permet a App.tsx de "viser" un onglet
  // precis avant de naviguer ici (ex: retour vers Espaces de travail
  // apres consultation d'un espace, plutot que de retomber sur "Tous").
  initialTab?: 'all' | 'workspaces' | 'playlists' | 'liked' | 'uploads' | 'trash';
  referenceTracks: ReferenceTrack[];
  onPlaySong: (song: Song, list?: Song[]) => void;
  onCreatePlaylist: () => void;
  // Distinct de onCreatePlaylist : ouvre le meme modal, mais marque le type
  // a creer comme 'workspace' cote App.tsx (voir creatingPlaylistKind).
  onCreateWorkspace: () => void;
  onSelectPlaylist: (playlist: Playlist) => void;
  // Distinct de onSelectPlaylist : le clic sur une carte "Espace de travail"
  // bascule vers l'onglet Creer avec la liste filtree, plutot que d'ouvrir
  // la page PlaylistDetail separee (voir App.tsx, handleSelectWorkspace).
  onSelectWorkspace: (workspace: Playlist) => void;
  onDeleteWorkspace: (workspace: Playlist) => void;
  onAddToPlaylist: (song: Song) => void;
  // Manquaient completement — les actions correspondantes du menu
  // deroulant etaient silencieusement muettes depuis la Bibliotheque.
  onAddToWorkspace: (song: Song) => void;
  onCoverSong: (song: Song) => void;
  onUseAsReference: (song: Song) => void;
  onOpenVideo: (song: Song) => void;
  onReusePrompt: (song: Song) => void;
  onDeleteSong: (song: Song) => void;
  onDeleteReferenceTrack: (trackId: string) => void;
  /** Songs came back from the bin. */
  onSongsRestored: () => void;
  /** For the songs listened to in the bin. */
  player: { isPlaying: boolean; volume: number; pause: () => void };
}

interface ReferenceTrack {
    id: string;
    filename: string;
    storage_key: string;
    duration: number | null;
    file_size_bytes: number | null;
    tags: string[] | null;
    created_at: string;
    audio_url: string;
}

export const LibraryView: React.FC<LibraryViewProps> = ({ 
    allSongs,
    likedSongs, 
    playlists, 
    workspaces,
    initialTab,
    referenceTracks,
    onPlaySong, 
    onCreatePlaylist,
    onCreateWorkspace,
    onSelectPlaylist,
    onSelectWorkspace,
    onDeleteWorkspace,
    onAddToPlaylist,
    onAddToWorkspace,
    onCoverSong,
    onUseAsReference,
    onOpenVideo,
    onReusePrompt,
    onDeleteSong,
    onDeleteReferenceTrack,
    onSongsRestored,
    player
}) => {
    const { t } = useI18n();
    const { user } = useAuth();
    const [activeTab, setActiveTab] = useState<'all' | 'workspaces' | 'playlists' | 'liked' | 'uploads' | 'trash'>(initialTab || 'all');
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [shareSong, setShareSong] = useState<Song | null>(null);

    const formatBytes = (bytes?: number | null) => {
        if (!bytes || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        let size = bytes;
        let unit = 0;
        while (size >= 1024 && unit < units.length - 1) {
            size /= 1024;
            unit += 1;
        }
        return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
    };

    return (
        <>
        <div className="flex-1 bg-white dark:bg-black overflow-y-auto custom-scrollbar p-6 lg:p-10 pb-32 transition-colors duration-300">
             {/* Titre et onglets : restent en haut quand la liste defile */}
             <div data-library-tabs className="sticky -top-6 lg:-top-10 z-20 -mx-6 lg:-mx-10 -mt-6 lg:-mt-10 px-6 lg:px-10 pt-6 lg:pt-10 pb-4 mb-2 bg-white dark:bg-black transition-colors duration-300">
             <div className="flex items-center justify-between mb-8">
                <h1 className="text-3xl font-bold text-zinc-900 dark:text-white">{t('yourLibrary')}</h1>
             </div>

             {/* On a phone the tabs slide in their own row, not the page with them. */}
             <div className="flex items-center gap-4 border-b border-zinc-200 dark:border-white/10 pb-1 overflow-x-auto scrollbar-hide">
                 <button 
                    onClick={() => setActiveTab('all')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'all' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('allSongs')}
                    {activeTab === 'all' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
                 <button 
                    onClick={() => setActiveTab('liked')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'liked' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('likedSongs')}
                    {activeTab === 'liked' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
                 {/* Nouvel onglet Espace de travail */}
                 <button 
                    onClick={() => setActiveTab('workspaces')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'workspaces' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('workspaces')}
                    {activeTab === 'workspaces' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
                 <button 
                    onClick={() => setActiveTab('playlists')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'playlists' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('playlists')}
                    {activeTab === 'playlists' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
                 <button 
                    onClick={() => setActiveTab('uploads')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'uploads' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('uploads')}
                    {activeTab === 'uploads' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
                 <button 
                    onClick={() => setActiveTab('trash')}
                    className={`flex-shrink-0 whitespace-nowrap pb-3 text-sm font-bold transition-colors relative ${activeTab === 'trash' ? 'text-zinc-900 dark:text-white' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'}`}
                 >
                    {t('trash')}
                    {activeTab === 'trash' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 rounded-full"></div>}
                 </button>
             </div>
             </div>

             {/* Content */}
             {activeTab === 'all' && (
                 <div className="space-y-1">
                    {allSongs.length === 0 ? (
                        <div className="text-sm text-zinc-500 dark:text-zinc-400">{t('noSongsYet')}</div>
                    ) : (
                        allSongs.map((song, idx) => (
                            <div key={song.id} className="group flex items-center gap-4 p-2 rounded hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors" onClick={() => onPlaySong(song, allSongs)}>
                                <span className="text-zinc-400 dark:text-zinc-500 w-6 text-center group-hover:hidden">{idx + 1}</span>
                                <span className="text-zinc-900 dark:text-white w-6 text-center hidden group-hover:block"><Play size={14} fill="currentColor" /></span>
                                
                                {song.coverUrl ? (
                                    <img src={song.coverUrl} className="w-10 h-10 rounded object-cover shadow-sm" alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                                ) : (
                                    <AlbumCover seed={song.id || song.title} size="sm" className="w-10 h-10" />
                                )}
                                
                                <div className="flex-1 min-w-0">
                                    <div className="text-zinc-900 dark:text-white font-medium truncate">{song.title}</div>
                                    <div className="text-zinc-500 dark:text-zinc-400 text-xs">{song.style}</div>
                                </div>
                                
                                <div className="text-zinc-500 dark:text-zinc-400 text-sm font-mono">{song.duration}</div>
                                <div className="relative ml-2">
                                    <button aria-label={t('btnMore')}
                                        className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setShareSong(prev => prev?.id === song.id ? null : song);
                                        }}
                                    >
                                        <MoreHorizontal size={16} />
                                    </button>
                                    <SongDropdownMenu
                                        song={song}
                                        isOpen={shareSong?.id === song.id}
                                        onClose={() => setShareSong(null)}
                                        isOwner={user ? song.userId === user.id : false}
                                        onCreateVideo={() => onOpenVideo(song)}
                                        onReusePrompt={() => onReusePrompt(song)}
                                        onAddToPlaylist={() => onAddToPlaylist(song)}
                                        onAddToWorkspace={() => onAddToWorkspace(song)}
                                        onCoverSong={() => onCoverSong(song)}
                                        onUseAsReference={() => onUseAsReference(song)}
                                        onDelete={() => onDeleteSong(song)}
                                        onShare={() => {
                                            setShareModalOpen(true);
                                        }}
                                    />
                                </div>
                            </div>
                        ))
                    )}
                 </div>
             )}
             {activeTab === 'liked' && (
                 <div>
                    <div className="bg-gradient-to-b from-indigo-500/10 to-zinc-50 dark:from-indigo-800/50 dark:to-zinc-900/50 p-6 rounded-xl flex items-end gap-6 mb-8 cursor-pointer hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors group border border-zinc-200 dark:border-white/5" onClick={() => likedSongs.length > 0 && onPlaySong(likedSongs[0], likedSongs)}>
                         <div className="w-40 h-40 bg-gradient-to-br from-indigo-500 to-purple-400 rounded shadow-2xl flex items-center justify-center">
                            <Heart fill="white" size={64} className="text-white" />
                         </div>
                         <div className="mb-2">
                             <h2 className="text-sm font-bold uppercase text-zinc-500 dark:text-white mb-2">{t('playlist')}</h2>
                             <h1 className="text-5xl font-extrabold text-zinc-900 dark:text-white mb-4">{t('likedSongs')}</h1>
                             <div className="text-sm text-zinc-500 dark:text-zinc-300 font-medium">
                                 {likedSongs.length} {t('songs')}
                             </div>
                         </div>
                         <div className="ml-auto mb-2 opacity-0 group-hover:opacity-100 transition-opacity">
                             <div className="w-14 h-14 rounded-full bg-green-500 flex items-center justify-center shadow-lg hover:scale-105 transition-transform">
                                <Play fill="black" className="text-black ml-1" size={28} />
                             </div>
                         </div>
                    </div>

                    <div className="space-y-1">
                        {likedSongs.map((song, idx) => (
                            <div key={song.id} className="group flex items-center gap-4 p-2 rounded hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors" onClick={() => onPlaySong(song, likedSongs)}>
                                <span className="text-zinc-400 dark:text-zinc-500 w-6 text-center group-hover:hidden">{idx + 1}</span>
                                <span className="text-zinc-900 dark:text-white w-6 text-center hidden group-hover:block"><Play size={14} fill="currentColor" /></span>
                                
                                {song.coverUrl ? (
                                    <img src={song.coverUrl} className="w-10 h-10 rounded object-cover shadow-sm" alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                                ) : (
                                    <AlbumCover seed={song.id || song.title} size="sm" className="w-10 h-10" />
                                )}
                                
                                <div className="flex-1 min-w-0">
                                    <div className="text-zinc-900 dark:text-white font-medium truncate">{song.title}</div>
                                    <div className="text-zinc-500 dark:text-zinc-400 text-xs">{song.style}</div>
                                </div>
                                
                                <div className="text-zinc-500 dark:text-zinc-400 text-sm font-mono">{song.duration}</div>
                                <div className="text-green-500"><Heart fill="#22c55e" size={16} /></div>
                                <div className="relative ml-2">
                                    <button aria-label={t('btnMore')}
                                        className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setShareSong(prev => prev?.id === song.id ? null : song);
                                        }}
                                    >
                                        <MoreHorizontal size={16} />
                                    </button>
                                    <SongDropdownMenu
                                        song={song}
                                        isOpen={shareSong?.id === song.id}
                                        onClose={() => setShareSong(null)}
                                        isOwner={user ? song.userId === user.id : false}
                                        onCreateVideo={() => onOpenVideo(song)}
                                        onReusePrompt={() => onReusePrompt(song)}
                                        onAddToPlaylist={() => onAddToPlaylist(song)}
                                        onAddToWorkspace={() => onAddToWorkspace(song)}
                                        onCoverSong={() => onCoverSong(song)}
                                        onUseAsReference={() => onUseAsReference(song)}
                                        onDelete={() => onDeleteSong(song)}
                                        onShare={() => {
                                            setShareModalOpen(true);
                                        }}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>
                 </div>
             )}
             {activeTab === 'workspaces' && (
                 <div className="space-y-6">
        {/* Bouton pour créer un espace de travail — meme style que le bouton
            "Nouvelle playlist" (onglet Playlists), harmonise sur demande. */}
        <button
            onClick={onCreateWorkspace}
            className="flex items-center gap-2 bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-white px-4 py-2 rounded-full font-medium transition-colors shadow-lg shadow-zinc-900/10 dark:shadow-none"
        >
            <Plus size={18} />
            <span>{t('createNewWorkspace') || 'Créer un nouvel espace de travail'}</span>
        </button>

        {/* Liste des espaces de travail — reutilise `playlists` (voir plus
            bas, onglet Playlists) : il n'existe pas de concept "workspace"
            distinct cote serveur ni cote app, seulement des Playlist. Les
            deux onglets affichent donc actuellement les MEMES elements,
            juste via un point d'entree/etiquette differents. A revoir si un
            jour un vrai marqueur de distinction est souhaite. */}
        <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-4">
            {workspaces.map((workspace) => (
                <div key={workspace.id} className="bg-white dark:bg-zinc-900/40 p-4 rounded-lg border border-zinc-200 dark:border-white/5 hover:border-zinc-300 dark:hover:border-white/10 hover:shadow-lg dark:hover:bg-zinc-900 transition-all group cursor-pointer" onClick={() => onSelectWorkspace(workspace)}>
                    <div className="relative aspect-square mb-4 rounded-md overflow-hidden bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                        {workspace.coverUrl ? (
                            <img src={workspace.coverUrl} className="w-full h-full object-cover" alt={workspace.name} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        ) : (
                            <AlbumCover seed={workspace.id || workspace.name} size="full" className="w-full h-full" />
                        )}
                        <button
                            aria-label={t('deleteWorkspace')}
                            title={t('deleteWorkspace')}
                            onClick={(e) => { e.stopPropagation(); onDeleteWorkspace(workspace); }}
                            className="absolute top-1 right-1 p-1.5 rounded-full bg-black/60 text-white hover:bg-red-600 transition-colors lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100"
                        >
                            <Trash2 size={14} />
                        </button>
                    </div>
                    <h3 className="font-bold text-zinc-900 dark:text-white truncate">{workspace.name}</h3>
                    <p className="text-sm text-zinc-500 dark:text-zinc-400 line-clamp-2">{workspace.description || t('byYou')}</p>
                </div>
            ))}
        </div>
    </div>
)}
             {activeTab === 'playlists' && (
                 <div className="space-y-6">
                     <button
                        onClick={onCreatePlaylist}
                        className="flex items-center gap-2 bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-white px-4 py-2 rounded-full font-medium transition-colors shadow-lg shadow-zinc-900/10 dark:shadow-none"
                     >
                        <Plus size={18} />
                        <span>{t('newPlaylist')}</span>
                     </button>
                     <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-4">
                     {playlists.map((playlist) => (
                         <div key={playlist.id} className="bg-white dark:bg-zinc-900/40 p-4 rounded-lg border border-zinc-200 dark:border-white/5 hover:border-zinc-300 dark:hover:border-white/10 hover:shadow-lg dark:hover:bg-zinc-900 transition-all group cursor-pointer" onClick={() => onSelectPlaylist(playlist)}>
                             <div className="relative aspect-square mb-4 rounded-md overflow-hidden bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                                 {playlist.coverUrl ? (
                                     <img src={playlist.coverUrl} className="w-full h-full object-cover" alt={playlist.name} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                                 ) : (
                                     <AlbumCover seed={playlist.id || playlist.name} size="full" className="w-full h-full" />
                                 )}
                             </div>
                             <h3 className="font-bold text-zinc-900 dark:text-white truncate">{playlist.name}</h3>
                             <p className="text-sm text-zinc-500 dark:text-zinc-400 line-clamp-2">{playlist.description || t('byYou')}</p>
                         </div>
                     ))}
                     </div>
                 </div>
             )}
             {activeTab === 'uploads' && (
                 <div className="space-y-2">
                    {referenceTracks.length === 0 ? (
                        <div className="text-sm text-zinc-500 dark:text-zinc-400">{t('noUploadsYet')}</div>
                    ) : (
                        referenceTracks.map((track) => (
                            <div key={track.id} className="flex items-center gap-4 p-3 rounded-lg border border-zinc-200 dark:border-white/5 bg-white dark:bg-zinc-900/40">
                                <div className="w-10 h-10 rounded bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                                    <Music size={18} className="text-zinc-500 dark:text-zinc-400" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-sm font-medium text-zinc-900 dark:text-white truncate">{track.filename}</div>
                                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                                        {formatBytes(track.file_size_bytes)} • {parseServerDate(track.created_at).toLocaleDateString()}
                                    </div>
                                </div>
                                <button
                                    className="p-2 rounded-full hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-500 hover:text-red-600 transition-colors"
                                    onClick={() => onDeleteReferenceTrack(track.id)}
                                    title={t('deleteUpload')}
                                >
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        ))
                    )}
                 </div>
             )}
             {activeTab === 'trash' && <TrashTab onRestored={onSongsRestored} player={player} />}
        </div>
        {shareSong && shareModalOpen && (
            <ModalSlot>
                <ShareModal
                    isOpen={shareModalOpen}
                    onClose={() => { setShareModalOpen(false); setShareSong(null); }}
                    song={shareSong}
                />
            </ModalSlot>
        )}
        </>
    );
};
