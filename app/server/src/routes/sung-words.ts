import { existsSync } from 'node:fs';
import { Router, Response } from 'express';
import { config } from '../config/index.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { blockWhileTraining } from '../middleware/training-busy.js';
import { localAudioFile } from '../services/local-audio.js';
import { sungWords } from '../services/sung-words.js';
import { findHeardWords } from '../services/video-words.js';
import { findWhisperExecutable } from '../services/whisper.js';

const router = Router();

/** Under this share of lyric words heard, their times cannot be trusted (as for the synchronised lyrics). */
const MIN_HEARD_SHARE = 0.25;

// POST /api/sung-words  { audioUrl, lyrics }  ->  { words: [{ text, time }], matched, total, heard: [time] }
// For the score (components/ScoreView.tsx) and the instrumental (`heard`: every word heard, an "oh" outside the lyrics too). Whisper hears a song once; its words are kept beside the audio, as for the videos.
router.post('/', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  const audioUrl = typeof req.body?.audioUrl === 'string' ? req.body.audioUrl : '';
  const lyrics = typeof req.body?.lyrics === 'string' ? req.body.lyrics : '';
  const file = localAudioFile(audioUrl, config.storage.audioDir);
  if (!file || !existsSync(file)) {
    res.status(422).json({ error: 'The audio file of this song cannot be read here.', code: 'NO_AUDIO' });
    return;
  }
  // The window closed: Whisper is stopped.
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  try {
    const started = Date.now();
    const heard = await findHeardWords(audioUrl, file, { whisper: true, signal: controller.signal });
    if (controller.signal.aborted) return;
    if (heard.source === 'none' && !(await findWhisperExecutable())) {
      res.status(503).json({ error: 'Whisper is not installed: run the installer again, or pip install openai-whisper in the Studio environment.', code: 'NO_WHISPER' });
      return;
    }
    const found = sungWords(lyrics, heard.words);
    console.log(`[Score] words of ${audioUrl}: ${found.matched}/${found.total} heard (${heard.source}, ${((Date.now() - started) / 1000).toFixed(1)} s)`);
    if (found.words.length === 0 || found.matched < found.total * MIN_HEARD_SHARE) {
      res.status(422).json({ error: `Whisper recognised only ${found.matched} of ${found.total} words of the lyrics.`, code: 'TOO_FEW_WORDS' });
      return;
    }
    res.json({ ...found, heard: heard.words.filter(w => /\p{L}/u.test(w.word)).map(w => Math.round(w.start * 100) / 100) });
  } catch (error) {
    console.error('[Score] words:', error);
    if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
