import { cleanTitle } from '../services/song-title.js';
import { Router, Response } from 'express';
import { pool } from '../db/pool.js';
import { SONG_COLUMNS } from '../db/song-columns.js';
import { authMiddleware, optionalAuthMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { getStorageProvider } from '../services/storage/factory.js';
import { importTrackId, importRowsAsSongs } from '../services/playlist-imports.js';

const router = Router();

async function resolveAccessibleAudioUrl(audioUrl: string | null, isPublic: boolean): Promise<string | null> {
    if (!audioUrl) return null;
    if (audioUrl.startsWith('s3://')) {
        const storageKey = audioUrl.replace('s3://', '');
        const storage = getStorageProvider();
        return isPublic ? storage.getPublicUrl(storageKey) : storage.getUrl(storageKey, 3600);
    }
    return audioUrl;
}

// Create playlist
router.post('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { description, isPublic, coverUrl, kind } = req.body;
        const name = cleanTitle(req.body.name);

        if (!name) {
            res.status(400).json({ error: 'Name is required' });
            return;
        }

        const result = await pool.query(
            `INSERT INTO playlists (user_id, name, description, is_public, cover_url, kind)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING *`,
            [req.user!.id, name, description, isPublic || false, coverUrl, kind === 'workspace' ? 'workspace' : 'playlist']
        );

        res.status(201).json({ playlist: result.rows[0] });
    } catch (error) {
        console.error('Create playlist error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get my playlists
router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT p.*,
                    (SELECT COUNT(*) FROM library_playlist_songs ps WHERE ps.playlist_id = p.id)
                  + (SELECT COUNT(*) FROM library_playlist_tracks pt WHERE pt.playlist_id = p.id) as song_count
             FROM playlists p
             WHERE p.user_id = $1
             ORDER BY p.created_at DESC`,
            [req.user!.id]
        );

        res.json({ playlists: result.rows });
    } catch (error) {
        console.error('Get playlists error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get featured public playlists (for search/explore page)
router.get('/public/featured', async (_req, res: Response) => {
    try {
        // First try to get playlists with songs
        let result = await pool.query(
            `SELECT p.id, p.name, p.description, p.cover_url, p.created_at,
                    u.username as creator, u.avatar_url as creator_avatar,
                    COUNT(ps.song_id) as song_count
             FROM playlists p
             JOIN users u ON p.user_id = u.id
             LEFT JOIN library_playlist_songs ps ON p.id = ps.playlist_id
             WHERE p.is_public = true
             GROUP BY p.id, u.username, u.avatar_url
             HAVING COUNT(ps.song_id) > 0
             ORDER BY COUNT(ps.song_id) DESC
             LIMIT 20`
        );

        // Fallback: if no playlists with songs, get any public playlists
        if (result.rows.length === 0) {
            result = await pool.query(
                `SELECT p.id, p.name, p.description, p.cover_url, p.created_at,
                        u.username as creator, u.avatar_url as creator_avatar,
                        0 as song_count
                 FROM playlists p
                 JOIN users u ON p.user_id = u.id
                 WHERE p.is_public = true
                 ORDER BY p.created_at DESC
                 LIMIT 20`
            );
        }

        res.json({ playlists: result.rows });
    } catch (error) {
        console.error('Get featured playlists error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Union des identifiants de chansons a travers TOUS les espaces de travail
// (kind='workspace') d'un utilisateur — sert a calculer la vue par defaut
// "Mon espace de travail" cote client : tout SAUF ce qui appartient
// explicitement a un espace nomme. Une seule requete plutot que N appels
// (un par espace), qui deviendrait lent a mesure que la liste grandit.
//
// IMPORTANT : doit rester déclarée AVANT `GET /:id` ci-dessous — sinon
// Express interpreterait "workspace-song-ids" comme une valeur de :id.
router.get('/workspace-song-ids', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT DISTINCT ps.song_id
             FROM library_playlist_songs ps
             JOIN playlists p ON p.id = ps.playlist_id
             WHERE p.user_id = $1 AND p.kind = 'workspace'`,
            [req.user!.id]
        );
        // Imported audio in a workspace, under the id the interface gives them ("upload_<id>").
        const tracks = await pool.query(
            `SELECT DISTINCT pt.track_id
             FROM library_playlist_tracks pt
             JOIN playlists p ON p.id = pt.playlist_id
             WHERE p.user_id = $1 AND p.kind = 'workspace'`,
            [req.user!.id]
        );
        res.json({ songIds: [
            ...result.rows.map((r: { song_id: string }) => r.song_id),
            ...tracks.rows.map((r: { track_id: string }) => `upload_${r.track_id}`),
        ] });
    } catch (error) {
        console.error('Get workspace song ids error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Retire une chanson de TOUS les espaces de travail (kind='workspace') d'un
// utilisateur en une seule requete — sert a garantir l'exclusivite
// d'appartenance : un morceau ne doit vivre que dans UN SEUL espace a la
// fois, contrairement aux playlists classiques qui restent many-to-many.
// Appele par le client AVANT d'ajouter le morceau au nouvel espace, pour
// simuler un vrai deplacement plutot qu'une duplication.
//
// Volontairement une route DELETE distincte, jamais un simple appel a
// DELETE /:id/songs/:songId (qui ne cible qu'UN espace precis) : le client
// ne connait pas forcement l'identifiant de l'ancien espace au moment du
// clic, seulement que le morceau appartient DEJA a quelque chose.
router.delete('/remove-song-from-workspaces/:songId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { songId } = req.params;
        const trackId = importTrackId(songId);
        await pool.query(
            trackId
                ? `DELETE FROM playlist_tracks
                   WHERE track_id = $1
                     AND playlist_id IN (SELECT id FROM playlists WHERE user_id = $2 AND kind = 'workspace')`
                : `DELETE FROM playlist_songs
                   WHERE song_id = $1
                     AND playlist_id IN (
                       SELECT id FROM playlists WHERE user_id = $2 AND kind = 'workspace'
                     )`,
            [trackId || songId, req.user!.id]
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Remove song from workspaces error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get playlist by ID
router.get('/:id', optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const playlistResult = await pool.query(
            `SELECT p.*, u.username as creator, u.avatar_url as creator_avatar
             FROM playlists p
             JOIN users u ON p.user_id = u.id
             WHERE p.id = $1`,
            [req.params.id]
        );

        if (playlistResult.rows.length === 0) {
            res.status(404).json({ error: 'Playlist not found' });
            return;
        }

        const playlist = playlistResult.rows[0];

        // Access control
        if (!playlist.is_public && (!req.user || req.user.id !== playlist.user_id)) {
            res.status(403).json({ error: 'Access denied' });
            return;
        }

        // Get songs
        const songsResult = await pool.query(
            `SELECT ${SONG_COLUMNS}, u.username as creator, ps.added_at, ps.position
             FROM library_playlist_songs ps
             JOIN library_songs s ON ps.song_id = s.id
             JOIN users u ON s.user_id = u.id
             WHERE ps.playlist_id = $1
             ORDER BY ps.position ASC`,
            [req.params.id]
        );

        const created = await Promise.all(
            songsResult.rows.map(async (row) => ({
                ...row,
                audio_url: await resolveAccessibleAudioUrl(row.audio_url, row.is_public),
            }))
        );
        // Imported audio stays private: shown only to the playlist's owner.
        let imports: any[] = [];
        if (req.user && req.user.id === playlist.user_id) {
            const tracksResult = await pool.query(
                `SELECT rt.id, rt.filename, rt.storage_key, rt.duration, rt.analysis, rt.cover_key, rt.user_id, rt.created_at,
                        u.username as creator, pt.added_at, pt.position
                 FROM library_playlist_tracks pt
                 JOIN library_reference_tracks rt ON pt.track_id = rt.id
                 JOIN users u ON rt.user_id = u.id
                 WHERE pt.playlist_id = $1`,
                [req.params.id]
            );
            imports = importRowsAsSongs(tracksResult.rows, getStorageProvider());
        }
        const songs = [...created, ...imports].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

        res.json({
            playlist,
            songs
        });
    } catch (error) {
        console.error('Get playlist details error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Add song to playlist
router.post('/:id/songs', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { songId } = req.body;

        // Verify playlist ownership
        const playlistCheck = await pool.query('SELECT user_id FROM playlists WHERE id = $1', [req.params.id]);
        if (playlistCheck.rows.length === 0) return res.status(404).json({ error: 'Playlist not found' });
        if (playlistCheck.rows[0].user_id !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

        // Get max position (songs and imports share them)
        const positionResult = await pool.query(
            `SELECT MAX(pos) as max_pos FROM (
               SELECT MAX(position) as pos FROM playlist_songs WHERE playlist_id = $1
               UNION ALL SELECT MAX(position) FROM playlist_tracks WHERE playlist_id = $2
             )`,
            // Two placeholders: the SQLite pool turns each $n into a "?" in order (a repeated $1 would lack a value).
            [req.params.id, req.params.id]
        );
        const position = (positionResult.rows[0].max_pos || 0) + 1;

        // An imported audio ("upload_<id>"): only its owner can file it.
        const trackId = importTrackId(String(songId || ''));
        if (trackId) {
            const own = await pool.query('SELECT user_id FROM library_reference_tracks WHERE id = $1', [trackId]);
            if (own.rows.length === 0) return res.status(404).json({ error: 'Track not found' });
            if (own.rows[0].user_id !== req.user!.id) return res.status(403).json({ error: 'Access denied' });
            await pool.query(
                `INSERT INTO playlist_tracks (playlist_id, track_id, position)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (playlist_id, track_id) DO NOTHING`,
                [req.params.id, trackId, position]
            );
            return res.json({ success: true });
        }

        const song = await pool.query('SELECT 1 FROM library_songs WHERE id = $1', [String(songId || '')]);
        if (song.rows.length === 0) return res.status(404).json({ error: 'Song not found' });
        await pool.query(
            `INSERT INTO playlist_songs (playlist_id, song_id, position)
             VALUES ($1, $2, $3)
             ON CONFLICT (playlist_id, song_id) DO NOTHING`,
            [req.params.id, songId, position]
        );

        res.json({ success: true });
    } catch (error) {
        console.error('Add song to playlist error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Remove song from playlist
router.delete('/:id/songs/:songId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Verify playlist ownership
        const playlistCheck = await pool.query('SELECT user_id FROM playlists WHERE id = $1', [req.params.id]);
        if (playlistCheck.rows.length === 0) return res.status(404).json({ error: 'Playlist not found' });
        if (playlistCheck.rows[0].user_id !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

        const trackId = importTrackId(req.params.songId);
        await pool.query(
            trackId
                ? 'DELETE FROM playlist_tracks WHERE playlist_id = $1 AND track_id = $2'
                : 'DELETE FROM playlist_songs WHERE playlist_id = $1 AND song_id = $2',
            [req.params.id, trackId || req.params.songId]
        );

        res.json({ success: true });
    } catch (error) {
        console.error('Remove song from playlist error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Update playlist
router.patch('/:id', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Verify playlist ownership
        const playlistCheck = await pool.query('SELECT user_id FROM playlists WHERE id = $1', [req.params.id]);
        if (playlistCheck.rows.length === 0) return res.status(404).json({ error: 'Playlist not found' });
        if (playlistCheck.rows[0].user_id !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

        const { description, isPublic, coverUrl } = req.body;
        const name = req.body.name === undefined ? undefined : cleanTitle(req.body.name);
        if (name === null) return res.status(400).json({ error: 'Name is required' });
        const updates: string[] = [];
        const values: unknown[] = [];
        let paramCount = 1;

        if (name !== undefined) { updates.push(`name = $${paramCount}`); values.push(name); paramCount++; }
        if (description !== undefined) { updates.push(`description = $${paramCount}`); values.push(description); paramCount++; }
        if (isPublic !== undefined) { updates.push(`is_public = $${paramCount}`); values.push(isPublic); paramCount++; }
        if (coverUrl !== undefined) { updates.push(`cover_url = $${paramCount}`); values.push(coverUrl); paramCount++; }

        if (updates.length > 0) {
            updates.push(`updated_at = CURRENT_TIMESTAMP`);
            values.push(req.params.id);
            await pool.query(
                `UPDATE playlists SET ${updates.join(', ')} WHERE id = $${paramCount}`,
                values
            );
        }

        const updated = await pool.query('SELECT * FROM playlists WHERE id = $1', [req.params.id]);
        res.json({ playlist: updated.rows[0] });
    } catch (error) {
        console.error('Update playlist error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete playlist
router.delete('/:id', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Verify playlist ownership
        const playlistCheck = await pool.query('SELECT user_id, kind FROM playlists WHERE id = $1', [req.params.id]);
        if (playlistCheck.rows.length === 0) return res.status(404).json({ error: 'Playlist not found' });
        if (playlistCheck.rows[0].user_id !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

        // Emptied first, so that no song changes place without its owner knowing.
        if (playlistCheck.rows[0].kind === 'workspace') {
            const { rows } = await pool.query(
                `SELECT (SELECT COUNT(*) FROM library_playlist_songs WHERE playlist_id = $1)
                      + (SELECT COUNT(*) FROM library_playlist_tracks WHERE playlist_id = $2) AS held`,
                [req.params.id, req.params.id]
            );
            if (Number(rows[0].held) > 0) return res.status(409).json({ error: 'This workspace still holds songs', code: 'workspace_not_empty' });
        }

        await pool.query('DELETE FROM playlists WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        console.error('Delete playlist error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router;
