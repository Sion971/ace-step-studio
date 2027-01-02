import { diskFullText } from '../../utils/diskFull';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { Upload, FileAudio, X, Search, Loader2, FolderOpen, Wand2, Volume2, Edit3, Save, Zap } from 'lucide-react';
import { trainingApi, getTrainingAudioUrl, TrainingSample, DatasetSettings } from '../../services/api';
import { Section, FieldRow } from './TrainingUIComponents';
import { fillTemplate } from '../../utils/fillTemplate';
import { savePathForName } from './datasetPaths';
import { initialTensorFolder, rememberTensorFolder } from './tensorFolder';
import { formatTimeSignature } from '../../services/timeSignature';
import type { TranslationKey } from '../../i18n/translations';
import { VOCAL_LANGUAGE_KEYS } from '../VocalSettings';
import { failureText } from '../../services/request';

type PipelineStepKey = 'upload' | 'edit' | 'save' | 'preprocess' | 'train' | 'export';

interface DataframeRow {
  [key: string]: unknown;
}

/** The languages of the Create tab: a LoRA learns the lyrics with theirs. */
const LANGUAGES: Array<{ value: string; labelKey: TranslationKey }> = [
  { value: 'instrumental', labelKey: 'instrumental' },
  { value: 'unknown', labelKey: 'unknown' },
  ...VOCAL_LANGUAGE_KEYS.filter((l) => l.value !== 'unknown').map((l) => ({ value: l.value, labelKey: l.key })),
];

/** A tempo nobody gave stays unknown: 120 was written in its place, and learned. */
const tempoOf = (value: unknown): number | null => parseInt(safeString(value)) || null;

/** The editable fields of a sample as one string, to tell whether they were changed since loading or saving. */
const fieldsKey = (f: { caption: string; genre: string; promptOverride: string; lyrics: string; bpm: number | null; key: string; timeSig: string; language: string; instrumental: boolean }) => JSON.stringify(f);

const TIME_SIGS = ['', '2', '3', '4', '6', 'N/A'];

/**
 * Extrait proprement une chaîne de caractères de n'importe quel type de retour Gradio ou API,
 * évitant ainsi le crash React Error #31 (objet avec clés {value, __type__}).
 */
const safeString = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('value' in obj) {
      return safeString(obj.value);
    }
    if ('label' in obj) {
      return safeString(obj.label);
    }
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
};

interface DatasetTabProps {
  token: string | null;
  t: (key: TranslationKey) => string;
  markStep: (step: PipelineStepKey) => void;
}

export const DatasetTab: React.FC<DatasetTabProps> = ({ token, t, markStep }) => {
  // Upload state
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [uploadDatasetName, setUploadDatasetName] = useState('my_lora_dataset');
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Scan dir state
  const [scanDir, setScanDir] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');

  // Dataset state
  const [datasetPath, setDatasetPath] = useState('./datasets/my_lora_dataset.json');
  const [datasetLoaded, setDatasetLoaded] = useState(false);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [sampleCount, setSampleCount] = useState(0);
  // Each move to a sample is numbered: an answer that comes back after a later move (two quick clicks on Next, answers in
  // the other order) is dropped. It used to fill the fields of the sample shown with another one's, and Save wrote them.
  // A newly loaded dataset counts as a move too.
  const sampleRequestRef = useRef(0);
  const [currentSampleIdx, setCurrentSampleIdx] = useState(0);
  const [currentSample, setCurrentSample] = useState<TrainingSample | null>(null);
  // The sample whose fields are on screen: the number shown goes back to it if the next one fails to load.
  const shownSampleIdxRef = useRef(0);
  const [loadingSample, setLoadingSample] = useState(false);
  const [datasetSettings, setDatasetSettings] = useState<DatasetSettings>({
    datasetName: 'my_lora_dataset',
    customTag: '',
    tagPosition: 'prepend',
    allInstrumental: false,
    genreRatio: 0,
  });
  const [datasetStatus, setDatasetStatus] = useState('');
  const [settingsStatus, setSettingsStatus] = useState('');

  // Table state
  const [dataframeHeaders, setDataframeHeaders] = useState<string[]>([]);
  const [dataframeRows, setDataframeRows] = useState<DataframeRow[]>([]);

  // Auto-label state
  const [autoLabeling, setAutoLabeling] = useState(false);
  const [autoLabelStatus, setAutoLabelStatus] = useState('');
  const [skipMetas, setSkipMetas] = useState(false);
  const [formatLyrics, setFormatLyrics] = useState(false);
  const [transcribeLyrics, setTranscribeLyrics] = useState(false);
  const [onlyUnlabeled, setOnlyUnlabeled] = useState(false);

  // Editing sample state
  const [editCaption, setEditCaption] = useState('');
  const [editGenre, setEditGenre] = useState('');
  const [editPromptOverride, setEditPromptOverride] = useState('Use Global Ratio');
  const [editLyrics, setEditLyrics] = useState('');
  const [editBpm, setEditBpm] = useState<number | null>(null);
  const [editKey, setEditKey] = useState('');
  const [editTimeSig, setEditTimeSig] = useState('');
  const [editDuration, setEditDuration] = useState(0);
  const [editLanguage, setEditLanguage] = useState('instrumental');
  const [editInstrumental, setEditInstrumental] = useState(true);
  const [editRawLyrics, setEditRawLyrics] = useState('');

  // Save state
  const [savePath, setSavePath] = useState('./datasets/my_lora_dataset.json');
  const [saveStatus, setSaveStatus] = useState('');
  const [editSaveStatus, setEditSaveStatus] = useState('');
  const [saving, setSaving] = useState(false);

  // Preprocess state
  const [preprocessDatasetPath, setPreprocessDatasetPath] = useState('./datasets/my_lora_dataset.json');
  const [preprocessDatasetLoading, setPreprocessDatasetLoading] = useState(false);
  const [preprocessDatasetStatus, setPreprocessDatasetStatus] = useState('');
  const [preprocessOutputDir, setPreprocessOutputDir] = useState(initialTensorFolder);
  const [preprocessing, setPreprocessing] = useState(false);
  const [preprocessStatus, setPreprocessStatus] = useState('');
  /** What to know of the songs just preprocessed: a text and the names it is about. */
  const [songNotes, setSongNotes] = useState<Array<{ text: 'preprocessLeftOut' | 'preprocessCut' | 'preprocessUndescribed' | 'preprocessNoLanguage' | 'preprocessWordless'; names: string[] }>>([]);

  const audioPreviewUrl = useMemo(() => {
    if (!currentSample?.audio) return undefined;
    return getTrainingAudioUrl(currentSample.audio, token ?? undefined);
  }, [currentSample?.audio, token]);

  // The fields as the sample was loaded or last saved: leaving a sample whose fields differ asks first (they were lost
  // without a word).
  const savedFieldsRef = useRef('');
  const populateSampleFields = (sample?: TrainingSample | null) => {
    if (!sample) return;
    savedFieldsRef.current = fieldsKey({
      caption: safeString(sample.caption),
      genre: safeString(sample.genre),
      promptOverride: safeString(sample.promptOverride || 'Use Global Ratio'),
      lyrics: safeString(sample.lyrics),
      bpm: tempoOf(sample.bpm),
      key: safeString(sample.key),
      timeSig: safeString(sample.timeSignature),
      language: safeString(sample.language || 'instrumental'),
      instrumental: Boolean(sample.instrumental),
    });
    setEditCaption(safeString(sample.caption));
    setEditGenre(safeString(sample.genre));
    setEditPromptOverride(safeString(sample.promptOverride || 'Use Global Ratio'));
    setEditLyrics(safeString(sample.lyrics));
    setEditBpm(tempoOf(sample.bpm));
    setEditKey(safeString(sample.key));
    setEditTimeSig(safeString(sample.timeSignature));
    setEditDuration(typeof sample.duration === 'number' ? sample.duration : (parseFloat(safeString(sample.duration)) || 0));
    setEditLanguage(safeString(sample.language || 'instrumental'));
    setEditInstrumental(Boolean(sample.instrumental));
    setEditRawLyrics(safeString(sample.rawLyrics));
  };

  const sanitizeSettings = (settings?: Partial<DatasetSettings>): DatasetSettings => {
    return {
      datasetName: typeof settings?.datasetName === 'string' ? settings.datasetName : safeString(settings?.datasetName) || 'my_lora_dataset',
      customTag: typeof settings?.customTag === 'string' ? settings.customTag : safeString(settings?.customTag),
      tagPosition: ['prepend', 'append', 'replace'].includes(settings?.tagPosition as string)
        ? (settings?.tagPosition as DatasetSettings['tagPosition'])
        : 'prepend',
      allInstrumental: Boolean(settings?.allInstrumental ?? false),
      genreRatio: typeof settings?.genreRatio === 'number' && !isNaN(settings.genreRatio) ? settings.genreRatio : 0,
    };
  };

  const parseDataframe = (df: unknown) => {
    if (!df || typeof df !== 'object') return;
    const dfObj = df as { headers?: string[]; data?: unknown[][] };
    if (dfObj.headers && Array.isArray(dfObj.data)) {
      setDataframeHeaders(dfObj.headers);
      setDataframeRows(dfObj.data.map(row => {
        const obj: DataframeRow = {};
        dfObj.headers!.forEach((h, i) => {
          const cell = row[i];
          if (cell && typeof cell === 'object' && 'value' in (cell as Record<string, unknown>)) {
            obj[h] = (cell as Record<string, unknown>).value;
          } else {
            obj[h] = cell;
          }
        });
        return obj;
      }));
    }
  };

  const handleFormatLyricsToggle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const checked = e.target.checked;
    setFormatLyrics(checked);
    if (checked) setTranscribeLyrics(false);
  };

  const handleTranscribeLyricsToggle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const checked = e.target.checked;
    setTranscribeLyrics(checked);
    if (checked) setFormatLyrics(false);
  };

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files).filter((f: File) => {
      const ext = f.name.toLowerCase().split('.').pop();
      return ['wav', 'mp3', 'flac', 'ogg', 'opus'].includes(ext || '');
    });
    if (files.length > 0) setQueuedFiles(prev => [...prev, ...files]);
  }, []);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    // Copy the list BEFORE resetting the input: React may run the state updater after the reset, when the live
    // FileList is already empty - the files then silently never appeared in the queue.
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) setQueuedFiles(prev => [...prev, ...picked]);
  }, []);

  // The dataset the engine holds for this tab: its file, and the "instrumental" box as last applied to it.
  const heldRef = useRef({ path: '', allInstrumental: false });
  const showDataset = useCallback((result: { sampleCount: number; sample?: TrainingSample; settings?: DatasetSettings; dataframe?: unknown }, path: string) => {
    sampleRequestRef.current++;
    setLoadingSample(false);
    heldRef.current = { path, allInstrumental: Boolean(result.settings?.allInstrumental) };
    setDatasetLoaded(true);
    setSampleCount(result.sampleCount || 0);
    setCurrentSampleIdx(0);
    shownSampleIdxRef.current = 0;
    if (result.sample) {
      setCurrentSample(result.sample);
      populateSampleFields(result.sample);
    } else {
      setCurrentSample(null);
    }
    if (result.settings) setDatasetSettings(sanitizeSettings(result.settings));
    parseDataframe(result.dataframe);
    setSavePath(path);
    setPreprocessDatasetPath(path);
  }, []);

  const handleUploadAndBuild = useCallback(async () => {
    if (!token || queuedFiles.length === 0) return;
    datasetAskedRef.current = true;
    setUploading(true);
    setUploadStatus(t('uploadingFiles') || 'Envoi des fichiers en cours...');
    try {
      await trainingApi.uploadAudio(queuedFiles, uploadDatasetName, token);
      setUploadStatus(fillTemplate(t('datasetFilesUploaded'), { count: queuedFiles.length }));
      const result = await trainingApi.buildDataset({
        datasetName: uploadDatasetName,
        customTag: datasetSettings.customTag,
        tagPosition: datasetSettings.tagPosition,
        allInstrumental: datasetSettings.allInstrumental,
      }, token);
      const dp = result.datasetPath || `./datasets/${uploadDatasetName || 'my_lora_dataset'}.json`;
      setDatasetPath(dp);
      showDataset(result, dp);
      setDatasetStatus(safeString(result.status));
      setQueuedFiles([]);
      markStep('upload');
      setUploadStatus('');
    } catch (error) {
      setUploadStatus(fillTemplate(t('errorWith'), { message: failureText(error, t, (status) => `HTTP ${status}`) }));
    } finally {
      setUploading(false);
    }
  }, [token, queuedFiles, uploadDatasetName, datasetSettings, showDataset, markStep, t]);

  const handleScanDirectory = useCallback(async () => {
    if (!token || !scanDir) return;
    datasetAskedRef.current = true;
    setScanning(true);
    setScanStatus(t('scanning'));
    try {
      const result = await trainingApi.scanDirectory({
        audioDir: scanDir,
        datasetName: datasetSettings.datasetName,
        customTag: datasetSettings.customTag,
        tagPosition: datasetSettings.tagPosition,
        allInstrumental: datasetSettings.allInstrumental,
      }, token);
      setScanStatus(safeString(result.status));
      setSampleCount(result.sampleCount || 0);
      if (result.dataframe) parseDataframe(result.dataframe);
    // Le scan n'affiche qu'un tableau : on enchaîne sur buildDataset pour
      // écrire réellement le JSON, comme le fait le parcours d'import.
      const built = await trainingApi.buildDataset({
        datasetName: datasetSettings.datasetName || 'my_lora_dataset',
        customTag: datasetSettings.customTag,
        tagPosition: datasetSettings.tagPosition,
        allInstrumental: datasetSettings.allInstrumental,
        sourceDir: result.audioDir,
      }, token);
      const dp = built.datasetPath || `./datasets/${datasetSettings.datasetName || 'my_lora_dataset'}.json`;
      setDatasetPath(dp);
      showDataset(built, dp);
      setScanStatus(safeString(built.status));
      markStep('upload');
    } catch (error) {
      setScanStatus(fillTemplate(t('errorWith'), { message: error instanceof Error ? error.message : safeString(error) }));
    } finally {
      setScanning(false);
    }
  }, [token, scanDir, datasetSettings, showDataset, markStep, t]);

  // Leaving the tab (for Create, or for "Train the LoRA") unmounts it, while the engine keeps the dataset: it is shown again,
  // with the labels and edits not saved yet, unless another one was asked for before the answer.
  const datasetAskedRef = useRef(false);
  useEffect(() => {
    if (!token) return;
    let left = false;
    trainingApi.currentDataset(token).then((held) => {
      if (left || datasetAskedRef.current || !held?.sampleCount) return;
      showDataset(held, held.datasetPath);
      setDatasetPath(held.datasetPath);
      setDatasetStatus(fillTemplate(t('datasetSamplesLoaded'), { count: held.sampleCount }));
    }).catch(() => { /* engine stopped: the tab stays empty */ });
    return () => { left = true; };
    // When the tab opens only: a new `t` or a render must not put the first sample back on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const currentFieldsKey = fieldsKey({ caption: editCaption, genre: editGenre, promptOverride: editPromptOverride, lyrics: editLyrics, bpm: editBpm, key: editKey, timeSig: editTimeSig, language: editLanguage, instrumental: editInstrumental });
  const handleSampleNavigate = useCallback(async (idx: number) => {
    if (!token || idx < 0 || idx >= sampleCount) return;
    if (savedFieldsRef.current && currentFieldsKey !== savedFieldsRef.current && !window.confirm(t('unsavedSampleConfirm'))) return;
    const request = ++sampleRequestRef.current;
    setCurrentSampleIdx(idx);
    // Until the answer comes, the number is the new one and the fields the old ones: saving would mix them.
    setLoadingSample(true);
    setEditSaveStatus(''); // it names the sample just left
    let loaded = false;
    try {
      const sample = await trainingApi.getSamplePreview(idx, token);
      if (request !== sampleRequestRef.current) return;
      if (sample) {
        setCurrentSample(sample);
        populateSampleFields(sample);
        shownSampleIdxRef.current = idx;
        loaded = true;
      }
    } catch (error) {
      console.error('Failed to load sample:', error);
    } finally {
      if (request === sampleRequestRef.current) {
        if (!loaded) setCurrentSampleIdx(shownSampleIdxRef.current);
        setLoadingSample(false);
      }
    }
  }, [token, sampleCount, currentFieldsKey, t]);

  /** Writes the fields on screen in the dataset the engine holds; returns its answer in words. */
  const sendSample = useCallback(async (): Promise<string> => {
    const result = await trainingApi.saveSample({
      sampleIdx: currentSampleIdx,
      caption: editCaption,
      genre: editGenre,
      promptOverride: editPromptOverride,
      lyrics: editLyrics,
      bpm: editBpm,
      key: editKey,
      timeSignature: editTimeSig,
      language: editLanguage,
      instrumental: editInstrumental,
    }, token!);
    const status = safeString(result.status);
    if (status.startsWith('❌')) throw new Error(status);
    if (result.dataframe) parseDataframe(result.dataframe);
    savedFieldsRef.current = currentFieldsKey;
    return status;
  }, [token, currentSampleIdx, editCaption, editGenre, editPromptOverride, editLyrics, editBpm, editKey, editTimeSig, editLanguage, editInstrumental, currentFieldsKey]);

  const fieldsPending = () => !loadingSample && savedFieldsRef.current !== '' && currentFieldsKey !== savedFieldsRef.current;

  /**
   * Gives the engine the settings on screen: it only learns them this way, and writes and trains with what it holds. The
   * "instrumental" box, once changed, rewrites the words of the songs: the one shown is then read again.
   */
  const sendSettings = async (): Promise<void> => {
    const { customTag, tagPosition, allInstrumental, genreRatio } = datasetSettings;
    await trainingApi.updateSettings({ customTag, tagPosition, allInstrumental, genreRatio }, token!);
    if (allInstrumental === heldRef.current.allInstrumental) return;
    heldRef.current.allInstrumental = allInstrumental;
    if (loadingSample || fieldsPending() || !sampleCount) return;
    const request = ++sampleRequestRef.current;
    const sample = await trainingApi.getSamplePreview(currentSampleIdx, token!);
    if (!sample || request !== sampleRequestRef.current) return;
    setCurrentSample(sample);
    populateSampleFields(sample);
  };

  /** Everything on screen and not in the engine yet: the settings, then the fields of the song shown. */
  const sendEdits = async (): Promise<void> => {
    await sendSettings();
    if (fieldsPending()) setEditSaveStatus(await sendSample());
  };

  /** Another dataset takes the place of the one in hand: asks first when something of it is not in its file. */
  const mayDropEdits = async (): Promise<boolean> => {
    const isUnsaved = fieldsPending() || await trainingApi.currentDataset(token!).then((held) => Boolean(held?.unsaved), () => false);
    return !isUnsaved || window.confirm(t('datasetUnsavedConfirm'));
  };

  const handleLoadDataset = async () => {
    if (!token || !datasetPath || !(await mayDropEdits())) return;
    datasetAskedRef.current = true;
    setDatasetLoading(true);
    setDatasetStatus(t('loadingDataset'));
    try {
      const result = await trainingApi.loadDataset(datasetPath, token);
      showDataset(result, datasetPath);
      setDatasetStatus(safeString(result.status));
      markStep('upload');
    } catch (error) {
      setDatasetStatus(`${t('error')}: ${error instanceof Error ? error.message : safeString(error)}`);
    } finally {
      setDatasetLoading(false);
    }
  };

  const handleAutoLabel = async () => {
    if (!token) return;
    setAutoLabeling(true);
    setAutoLabelStatus(t('autoLabeling'));
    try {
      await sendEdits(); // typed and not saved, it was lost, and the box just changed was not the one the engine used
      const result = await trainingApi.autoLabel({ skipMetas, formatLyrics, transcribeLyrics, onlyUnlabeled }, token);
      if (result.dataframe) parseDataframe(result.dataframe);
      
      const statusMsg = safeString(result.status) || safeString(result.hint) || t('autoLabelCompleted');
      setAutoLabelStatus(statusMsg);

      if (sampleCount > 0) {
        const request = ++sampleRequestRef.current;
        const sample = await trainingApi.getSamplePreview(currentSampleIdx, token);
        if (sample && request === sampleRequestRef.current) {
          setCurrentSample(sample);
          populateSampleFields(sample);
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : safeString(error);
      setAutoLabelStatus(msg.includes('501') ? t('autoLabelNeedsModel') : msg);
    } finally {
      setAutoLabeling(false);
    }
  };

  const handleSaveSample = useCallback(async () => {
    if (!token) return;
    setSaving(true);
    try {
      setEditSaveStatus(await sendSample());
      markStep('edit');
    } catch (error) {
      setEditSaveStatus(`${t('error')}: ${error instanceof Error ? error.message : safeString(error)}`);
    } finally {
      setSaving(false);
    }
  }, [token, sendSample, t, markStep]);

  const handleUpdateSettings = async () => {
    if (!token) return;
    try {
      await sendSettings();
      const tag = datasetSettings.customTag.trim() || t('settingsNoTag');
      // The summary line under "Scan the folder" still showed the tag read at load time.
      setScanStatus(prev => prev.replace(/(Custom Tag:[ \t]*)[^\r\n]*?(?=[ \t]*(?:\r?\n|✅|$))/, `$1${tag}`));
      setSettingsStatus(fillTemplate(t('settingsApplied'), { tag }));
    } catch (error) {
      setSettingsStatus(`${t('error')}: ${error instanceof Error ? error.message : safeString(error)}`);
    }
  };

  const handleSaveDataset = async () => {
    if (!token) return;
    setSaving(true);
    setSaveStatus(t('savingDataset'));
    const safeName = datasetSettings.datasetName?.trim() || 'my_lora_dataset';
    try {
      await sendEdits();
      const result = await trainingApi.saveDataset({
        savePath: savePath || `./datasets/${safeName}.json`,
        datasetName: safeName,
        customTag: datasetSettings.customTag,
        tagPosition: datasetSettings.tagPosition,
        allInstrumental: datasetSettings.allInstrumental,
        genreRatio: datasetSettings.genreRatio,
      }, token);
      setSaveStatus(safeString(result.status));
      if (safeString(result.status).startsWith('❌')) return; // nothing written: the file is still the one before
      const savedPath = result.path || savePath || `./datasets/${safeName}.json`;
      heldRef.current.path = savedPath;
      setSavePath(savedPath);
      setPreprocessDatasetPath(savedPath);
      markStep('save');
    } catch (error) {
      setSaveStatus(`${t('error')}: ${error instanceof Error ? error.message : safeString(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleLoadDatasetForPreprocess = async () => {
    if (!token) return;
    if (heldRef.current.path && preprocessDatasetPath === heldRef.current.path) { // in hand: read again, it would lose what is not saved
      setPreprocessDatasetStatus(fillTemplate(t('datasetSamplesLoaded'), { count: sampleCount }));
      return;
    }
    if (!(await mayDropEdits())) return;
    setPreprocessDatasetLoading(true);
    setPreprocessDatasetStatus(t('loadingForPreprocess') || 'Chargement du jeu de données pour le prétraitement...');
    try {
      const result = await trainingApi.loadDataset(preprocessDatasetPath, token);
      setPreprocessDatasetStatus(safeString(result.status) || fillTemplate(t('datasetSamplesLoaded'), { count: result.sampleCount || 0 }));
      if (result.sampleCount) showDataset(result, preprocessDatasetPath); // the engine holds this one now
    } catch (error) {
      setPreprocessDatasetStatus(fillTemplate(t('errorWith'), { message: error instanceof Error ? error.message : safeString(error) }));
    } finally {
      setPreprocessDatasetLoading(false);
    }
  };

  const handlePreprocess = async () => {
    if (!token) return;
    const path = preprocessDatasetPath || savePath || datasetPath;
    setPreprocessing(true);
    setPreprocessStatus(t('preprocessing') || 'Prétraitement en cours...');
    setSongNotes([]);
    try {
      if (path === heldRef.current.path) await sendEdits(); // the engine then writes the file before it reads it
      const result = await trainingApi.preprocess({
        datasetPath: path,
        outputDir: preprocessOutputDir,
      }, token);
      setPreprocessStatus(safeString(result.message || result.status));
      setSongNotes([
        { text: 'preprocessLeftOut' as const, names: result.leftOut ?? [] },
        { text: 'preprocessCut' as const, names: result.cut ?? [] },
        { text: 'preprocessUndescribed' as const, names: result.undescribed ?? [] },
        { text: 'preprocessNoLanguage' as const, names: result.noLanguage ?? [] },
        { text: 'preprocessWordless' as const, names: result.wordless ?? [] },
      ].filter(({ names }) => names.length > 0));
      markStep('preprocess');
    } catch (error) {
      setPreprocessStatus(diskFullText(error, t) ?? fillTemplate(t('errorWith'), { message: error instanceof Error ? error.message : safeString(error) }));
    } finally {
      setPreprocessing(false);
    }
  };

  // Words typed for a song say that it is sung: with its box still ticked, the engine wrote [Instrumental] in their place.
  const handleLyricsTyped = (text: string) => {
    setEditLyrics(text);
    if (!text.trim() || text.trim() === '[Instrumental]') return;
    setEditInstrumental(false);
    if (editLanguage === 'instrumental') setEditLanguage('unknown');
  };

  const shownHeaders = dataframeHeaders.filter((h) => h !== '#').slice(0, 5); // the table numbers its rows itself, from 1

  return (
    <>
      {/* Drop Zone */}
      <Section title={t('uploadAudio')}>
        <div
          onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${isDragOver ? 'border-pink-500 bg-pink-500/10' : 'border-zinc-200 dark:border-white/10 hover:border-zinc-200 dark:hover:border-white/20 hover:bg-zinc-200 dark:hover:bg-white/[0.02]'}`}
        >
          <Upload size={24} className={`mx-auto mb-2 ${isDragOver ? 'text-pink-600 dark:text-pink-400' : 'text-zinc-500'}`} />
          <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('dropAudioFiles')}</p>
          <p className="text-[10px] text-zinc-600 mt-1">.wav, .mp3, .flac, .ogg, .opus</p>
          <input ref={fileInputRef} type="file" multiple accept=".wav,.mp3,.flac,.ogg,.opus" onClick={(e) => e.stopPropagation()} onChange={handleFileSelect} className="hidden" />
        </div>
        {queuedFiles.length > 0 && (
          <div className="mt-2 space-y-1 max-h-32 overflow-y-auto">
            {queuedFiles.map((f, i) => (
              <div key={`${f.name}-${i}`} className="flex items-center gap-2 bg-zinc-100 dark:bg-white/5 rounded-lg px-2 py-1">
                <FileAudio size={12} className="text-zinc-600 dark:text-zinc-400 flex-shrink-0" />
                <span className="text-[11px] text-zinc-700 dark:text-zinc-300 truncate flex-1">{f.name}</span>
                <span className="text-[10px] text-zinc-500">{(f.size / 1024 / 1024).toFixed(1)}MB</span>
                <button aria-label={t('delete')} onClick={() => setQueuedFiles(prev => prev.filter((_, idx) => idx !== i))} className="text-zinc-500 hover:text-red-600 dark:hover:text-red-400"><X size={12} /></button>
              </div>
            ))}
          </div>
        )}
        {queuedFiles.length > 0 && (
          <div className="mt-2 space-y-2">
            <FieldRow label={t('datasetName')}>
              <input type="text" value={uploadDatasetName} onChange={e => setUploadDatasetName(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" placeholder="my_lora_dataset" />
            </FieldRow>
            <button onClick={handleUploadAndBuild} disabled={uploading || !uploadDatasetName.trim()} className="w-full py-2 bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-600 hover:to-purple-700 text-white rounded-lg text-xs font-medium flex items-center justify-center gap-2 disabled:opacity-50">
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {fillTemplate(t('datasetUploadAndCreate'), { count: queuedFiles.length })}
            </button>
          </div>
        )}
        {uploadStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{uploadStatus}</p>}
      </Section>

      {/* Scan Dir + Load Dataset */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title={t('scanDirectory')}>
          <div className="flex gap-2">
            <input type="text" value={scanDir} onChange={e => setScanDir(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" placeholder="./path/to/audio/folder" />
            <button onClick={handleScanDirectory} disabled={scanning || !scanDir} className="px-3 py-1.5 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50">
              {scanning ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
              {t('scan')}
            </button>
          </div>
          {scanStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{scanStatus}</p>}
        </Section>

        <Section title={t('loadExistingDataset')}>
          <div className="flex gap-2">
            <input type="text" value={datasetPath} onChange={e => setDatasetPath(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" placeholder="./datasets/my_dataset.json" />
            <button onClick={handleLoadDataset} disabled={datasetLoading} className="px-3 py-1.5 bg-pink-500/20 hover:bg-pink-500/30 text-pink-600 dark:text-pink-400 rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50">
              {datasetLoading ? <Loader2 size={14} className="animate-spin" /> : <FolderOpen size={14} />}
              {t('loadDataset')}
            </button>
          </div>
          {datasetStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{datasetStatus}</p>}
        </Section>
      </div>

      {/* Dataframe Table */}
      {dataframeRows.length > 0 && (
        <Section title={fillTemplate(t('datasetTitle'), { count: dataframeRows.length })}>
          <div className="overflow-x-auto max-h-48 overflow-y-auto rounded-lg border border-zinc-200 dark:border-white/5">
            <table className="w-full text-[10px]">
              <thead>
                <tr>
                  <th className="text-left px-2 py-1 text-zinc-600 dark:text-zinc-400 font-medium sticky top-0 z-10 bg-zinc-100 dark:bg-zinc-900">#</th>
                  {shownHeaders.map(h => (
                    <th key={h} className="text-left px-2 py-1 text-zinc-600 dark:text-zinc-400 font-medium truncate max-w-[80px] sticky top-0 z-10 bg-zinc-100 dark:bg-zinc-900">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataframeRows.map((row, i) => (
                  <tr key={i} onClick={() => handleSampleNavigate(i)} className={`cursor-pointer transition-colors ${i === currentSampleIdx ? 'bg-pink-500/10 text-pink-600 dark:text-pink-300' : 'hover:bg-zinc-200 dark:hover:bg-white/5 text-zinc-700 dark:text-zinc-300'}`}>
                    <td className="px-2 py-0.5 text-zinc-500">{i + 1}</td>
                    {shownHeaders.map(h => (
                      <td key={h} className="px-2 py-0.5 truncate max-w-[80px]">
                        {typeof row[h] === 'object' && row[h] !== null
                          ? JSON.stringify(row[h])
                          : safeString(row[h])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {/* Dataset Settings + Auto-label + Sample Editor + Save/Preprocess */}
      {datasetLoaded && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Section title={t('datasetSettings')}>
              <div className="space-y-2">
                <FieldRow label={t('datasetName')}>
                  <input
                    type="text"
                    value={typeof datasetSettings.datasetName === 'string' ? datasetSettings.datasetName : ''}
                    onChange={e => {
                      const val = e.target.value;
                      setDatasetSettings(s => ({ ...s, datasetName: val }));
                      setSavePath(p => savePathForName(p, val));
                    }}
                    className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200"
                  />
                </FieldRow>
                <FieldRow label={t('customActivationTag')}>
                  <input
                    type="text"
                    value={typeof datasetSettings.customTag === 'string' ? datasetSettings.customTag : ''}
                    onChange={e => {
                      const val = e.target.value;
                      setDatasetSettings(s => ({ ...s, customTag: val }));
                    }}
                    className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200"
                    placeholder="my_style"
                  />
                </FieldRow>
                <FieldRow label={t('tagPosition')}>
                  <select
                    value={typeof datasetSettings.tagPosition === 'string' ? datasetSettings.tagPosition : 'prepend'}
                    onChange={e => {
                      const val = e.target.value as DatasetSettings['tagPosition'];
                      setDatasetSettings(s => ({ ...s, tagPosition: val }));
                    }}
                    className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200"
                  >
                    <option value="prepend">{t('tagPrepend')}</option>
                    <option value="append">{t('tagAppend')}</option>
                    <option value="replace">{t('tagReplace')}</option>
                  </select>
                </FieldRow>
                <FieldRow label={t('allInstrumental')}>
                  <input type="checkbox" checked={datasetSettings.allInstrumental} onChange={e => setDatasetSettings(s => ({ ...s, allInstrumental: e.target.checked }))} className="w-4 h-4 accent-pink-500" />
                </FieldRow>
                <FieldRow label={`${t('genreRatio')} (${datasetSettings.genreRatio}%)`}>
                  <input type="range" min={0} max={100} value={datasetSettings.genreRatio} onChange={e => setDatasetSettings(s => ({ ...s, genreRatio: parseInt(e.target.value) || 0 }))} className="flex-1 accent-pink-500" />
                </FieldRow>
                <p className="text-[10px] text-zinc-500">{t('genreRatioHint')}</p>
                <button onClick={handleUpdateSettings} className="w-full py-1.5 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 rounded-lg text-xs font-medium">
                  {t('applySettings')}
                </button>
                {settingsStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 break-words">{settingsStatus}</p>}
              </div>
            </Section>

            <Section title={t('autoLabelWithAI')}>
              <p className="text-[10px] text-zinc-500 mb-2">{t('autoLabelDescription')}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2">
                <label className="flex items-center gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                  <input type="checkbox" checked={skipMetas} onChange={e => setSkipMetas(e.target.checked)} className="w-3 h-3 accent-pink-500" />
                  {t('skipMetas')}
                </label>
                <label className="flex items-center gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                  <input type="checkbox" checked={formatLyrics} onChange={handleFormatLyricsToggle} className="w-3 h-3 accent-pink-500" />
                 {t('formatLyrics')}
                </label>
                <label className="flex items-center gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                  <input type="checkbox" checked={transcribeLyrics} onChange={handleTranscribeLyricsToggle} className="w-3 h-3 accent-pink-500" />
                  {t('transcribeLyrics')}
                </label>
                <label className="flex items-center gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                  <input type="checkbox" checked={onlyUnlabeled} onChange={e => setOnlyUnlabeled(e.target.checked)} className="w-3 h-3 accent-pink-500" />
                  {t('onlyUnlabeled')}
                </label>
              </div>
              <button onClick={handleAutoLabel} disabled={autoLabeling} className="w-full py-1.5 bg-purple-500/20 hover:bg-purple-500/30 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50">
                {autoLabeling ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                {t('autoLabelAll')}
              </button>
              {autoLabelStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{autoLabelStatus}</p>}
            </Section>
          </div>

          <Section title={`${t('editSample')} (${currentSampleIdx + 1}/${sampleCount})`}>
            <div className="flex items-center gap-2 mb-2">
              <button onClick={() => handleSampleNavigate(currentSampleIdx - 1)} disabled={currentSampleIdx <= 0} className="px-2 py-1 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 rounded text-xs disabled:opacity-30">{t('previous')}</button>
              <input type="number" min={1} max={sampleCount} value={currentSampleIdx + 1} onChange={e => { const v = parseInt(e.target.value) - 1; if (v >= 0 && v < sampleCount) void handleSampleNavigate(v); }} className="w-16 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded px-2 py-1 text-xs text-center text-zinc-900 dark:text-zinc-200" />
              <button onClick={() => handleSampleNavigate(currentSampleIdx + 1)} disabled={currentSampleIdx >= sampleCount - 1} className="px-2 py-1 bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 rounded text-xs disabled:opacity-30">{t('next')}</button>
              <span className="text-[10px] text-zinc-500 ml-auto truncate max-w-[100px]">{currentSample?.filename || ''}</span>
            </div>

            {audioPreviewUrl && (
              <div className="mb-2 flex items-center gap-2 bg-zinc-100 dark:bg-white/5 rounded-lg px-2 py-1.5">
                <Volume2 size={14} className="text-pink-600 dark:text-pink-400 flex-shrink-0" />
                <audio 
                  key={audioPreviewUrl}
                  controls 
                  src={audioPreviewUrl} 
                  className="w-full h-7 [&::-webkit-media-controls-panel]:bg-transparent" 
                  preload="metadata" 
                />
              </div>
            )}

            <div className="space-y-2">
              <FieldRow label={t('caption')}>
                <input type="text" value={editCaption} onChange={e => setEditCaption(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" placeholder={t('musicDescription')} />
              </FieldRow>
              <FieldRow label={t('genre')}>
                <input type="text" value={editGenre} onChange={e => setEditGenre(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" />
              </FieldRow>
              <FieldRow label={t('promptOverride')}>
                <select value={editPromptOverride} onChange={e => setEditPromptOverride(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200">
                  <option value="Use Global Ratio">{t('useGlobalRatio')}</option>
                  <option value="Caption">{t('caption')}</option>
                  <option value="Genre">{t('genre')}</option>
                </select>
              </FieldRow>
              <div>
                <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('analysisLyrics')} ({t('editableUsedForTraining')})</label>
                <textarea value={editLyrics} onChange={e => handleLyricsTyped(e.target.value)} rows={3} className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200 resize-none" />
              </div>
              {editRawLyrics && (
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('rawLyrics')}</label>
                  <textarea value={editRawLyrics} readOnly rows={3} className="w-full bg-zinc-100 dark:bg-black/10 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-500 dark:text-zinc-400 resize-none opacity-60" />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">BPM</label>
                  <input type="number" aria-label="BPM" value={editBpm ?? ''} placeholder={t('auto')} onChange={e => setEditBpm(tempoOf(e.target.value))} className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('key')}</label>
                  <input type="text" value={editKey} onChange={e => setEditKey(e.target.value)} className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" placeholder="C major" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('timeSignature')}</label>
                  <select value={editTimeSig} onChange={e => setEditTimeSig(e.target.value)} className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200">
                    {TIME_SIGS.map(ts => <option key={ts} value={ts}>{ts ? formatTimeSignature(ts) : t('auto')}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('duration')}</label>
                  <input type="number" value={editDuration} readOnly className="w-full bg-zinc-100 dark:bg-black/10 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-500 dark:text-zinc-400 opacity-60" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500 mb-0.5 block">{t('language')}</label>
                  <select value={editLanguage} onChange={e => setEditLanguage(e.target.value)} className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200">
                    {!LANGUAGES.some((l) => l.value === editLanguage) && <option value={editLanguage}>{editLanguage}</option>}
                    {LANGUAGES.map(l => <option key={l.value} value={l.value}>{t(l.labelKey)}</option>)}
                  </select>
                </div>
              </div>
              <FieldRow label={t('instrumental')}>
                <input type="checkbox" checked={editInstrumental} onChange={e => setEditInstrumental(e.target.checked)} className="w-4 h-4 accent-pink-500" />
              </FieldRow>
              <button onClick={handleSaveSample} disabled={saving || loadingSample} className="w-full py-1.5 bg-pink-500/20 hover:bg-pink-500/30 text-pink-600 dark:text-pink-400 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Edit3 size={14} />}
                {t('saveSample')}
              </button>
              {editSaveStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{editSaveStatus}</p>}
            </div>
          </Section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Section title={t('saveDataset')}>
              <FieldRow label={t('savePath')}>
                <input type="text" value={savePath} onChange={e => setSavePath(e.target.value)} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" />
              </FieldRow>
              <button onClick={handleSaveDataset} disabled={saving} className="w-full mt-2 py-2 bg-green-500/20 hover:bg-green-500/30 text-green-700 dark:text-green-400 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {t('saveDataset')}
              </button>
              {saveStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{saveStatus}</p>}
            </Section>

            <Section title={t('preprocessToTensors')}>
              <p className="text-[10px] text-zinc-500 mb-2">{t('preprocessDescription')}</p>
              <div className="mb-3 p-2 bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-lg space-y-2">
                <label className="text-[10px] text-zinc-500 font-medium">{t('loadExistingDatasetForPreprocess')}</label>
                <div className="flex gap-2">
                  <input type="text" value={preprocessDatasetPath} onChange={e => setPreprocessDatasetPath(e.target.value)} placeholder="./datasets/my_lora_dataset.json" className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" />
                  <button onClick={handleLoadDatasetForPreprocess} disabled={preprocessDatasetLoading} className="px-3 py-1.5 bg-blue-500/20 hover:bg-blue-500/30 text-blue-600 dark:text-blue-400 rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50">
                    {preprocessDatasetLoading ? <Loader2 size={14} className="animate-spin" /> : <FolderOpen size={14} />}
                    {t('load')}
                  </button>
                </div>
                {preprocessDatasetStatus && <p className="text-[10px] text-zinc-600 dark:text-zinc-400 break-words">{preprocessDatasetStatus}</p>}
              </div>
              <FieldRow label={t('outputDir')}>
                <input type="text" value={preprocessOutputDir} onChange={e => { setPreprocessOutputDir(e.target.value); rememberTensorFolder(e.target.value); }} className="flex-1 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200" />
              </FieldRow>
              <button onClick={handlePreprocess} disabled={preprocessing} className="w-full mt-2 py-2 bg-purple-500/20 hover:bg-purple-500/30 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50">
                {preprocessing ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                {preprocessing ? (t('preprocessing') || 'Prétraitement...') : (t('preprocess') || 'Prétraiter')}
              </button>
              {preprocessStatus && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 break-words">{preprocessStatus}</p>}
              {songNotes.map(({ text, names }) => (
                <p key={text} role="alert" className="text-xs text-amber-600 dark:text-amber-400 mt-1.5 break-words">
                  {fillTemplate(t(text), { count: names.length, names: names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '') })}
                </p>
              ))}
            </Section>
          </div>
        </>
      )}
    </>
  );
};
