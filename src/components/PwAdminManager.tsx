import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Unlock,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  classifyPwClass9Or10,
  normalizeExternalUrl,
  normalizeMediaUrl,
  type PwBatch,
  type PwChapter,
  type PwContent,
  type PwContentType,
  type PwSubject,
} from '../types/portal';
import { auth } from '../lib/firebase';
import { readAndCompressImage } from '../lib/imageUpload';
import {
  deletePwBatchCascade,
  deletePwChapterCascade,
  deletePwContentItem,
  deletePwSubjectCascade,
  reorderPwChapters,
  reorderPwContents,
  reorderPwSubjects,
  savePwBatchRecord,
  savePwChapterRecord,
  savePwContentRecord,
  savePwSubjectRecord,
  uploadPwAssetFile,
} from '../lib/portalStore';

interface PwAdminManagerProps {
  adminPin: string;
  pwBatches: PwBatch[];
  pwSubjects: PwSubject[];
  pwChapters: PwChapter[];
  pwContents: PwContent[];
  externalOpenBatchId?: string | null;
  onClearExternalOpenBatch?: () => void;
}

type ManagerNotice = { kind: 'ok' | 'err'; text: string } | null;

export const PwAdminManager: React.FC<PwAdminManagerProps> = ({
  adminPin,
  pwBatches,
  pwSubjects,
  pwChapters,
  pwContents,
  externalOpenBatchId,
  onClearExternalOpenBatch,
}) => {
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [chapterSubTab, setChapterSubTab] = useState<'lectures' | 'notes'>('lectures');

  const [batchSearch, setBatchSearch] = useState('');
  const [notice, setNotice] = useState<ManagerNotice>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'batch' | 'subject' | 'chapter' | 'content';
    id: string;
    label: string;
    extra?: { batchId?: string; subjectId?: string; chapterId?: string };
  } | null>(null);

  // --- Batch Form State ---
  const [batchFormOpen, setBatchFormOpen] = useState(false);
  const [editingBatchId, setEditingBatchId] = useState<string | null>(null);
  const [batchName, setBatchName] = useState('');
  const [batchByName, setBatchByName] = useState('');
  const [batchClassPreset, setBatchClassPreset] = useState('Class 10th');
  const [batchCustomClass, setBatchCustomClass] = useState('');
  const [batchLanguage, setBatchLanguage] = useState('Hinglish');
  const [batchStartDate, setBatchStartDate] = useState('');
  const [batchEndDate, setBatchEndDate] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [batchImage, setBatchImage] = useState('');
  const [batchPublished, setBatchPublished] = useState(true);
  const [batchSaving, setBatchSaving] = useState(false);

  // --- Subject Form State ---
  const [subjectFormOpen, setSubjectFormOpen] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subName, setSubName] = useState('');
  const [subTeacher, setSubTeacher] = useState('');
  const [subImage, setSubImage] = useState('');
  const [subFileUrl, setSubFileUrl] = useState('');
  const [subPublished, setSubPublished] = useState(true);
  const [subSaving, setSubSaving] = useState(false);

  // --- Chapter Form State ---
  const [chapterFormOpen, setChapterFormOpen] = useState(false);
  const [editingChapter, setEditingChapter] = useState<PwChapter | null>(null);
  const [chapName, setChapName] = useState('');
  const [chapPublished, setChapPublished] = useState(true);
  const [chapSaving, setChapSaving] = useState(false);

  // --- Lecture Form State ---
  const [lectureFormOpen, setLectureFormOpen] = useState(false);
  const [editingLecture, setEditingLecture] = useState<PwContent | null>(null);
  const [lecNumber, setLecNumber] = useState(1);
  const [lecTitle, setLecTitle] = useState('');
  const [lecVideoUrl, setLecVideoUrl] = useState('');
  const [lecThumbUrl, setLecThumbUrl] = useState('');
  const [lecDuration, setLecDuration] = useState('');
  const [lecDescription, setLecDescription] = useState('');
  const [lecNotesTitle, setLecNotesTitle] = useState('');
  const [lecNotesUrl, setLecNotesUrl] = useState('');
  const [lecPublished, setLecPublished] = useState(true);
  const [lecLocked, setLecLocked] = useState(false);
  const [lecSaving, setLecSaving] = useState(false);

  // --- Chapter Note / DPP Form State ---
  const [noteFormOpen, setNoteFormOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<PwContent | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteType, setNoteType] = useState<PwContentType>('note');
  const [noteUrl, setNoteUrl] = useState('');
  const [noteDesc, setNoteDesc] = useState('');
  const [notePublished, setNotePublished] = useState(true);
  const [noteLocked, setNoteLocked] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);

  const [uploadingField, setUploadingField] = useState<string | null>(null);

  // Open a specific batch when triggered from Catalog/Synced section outside
  useEffect(() => {
    if (externalOpenBatchId) {
      setSelectedBatchId(externalOpenBatchId);
      setSelectedSubjectId(null);
      setSelectedChapterId(null);
      setBatchFormOpen(false);
      onClearExternalOpenBatch?.();
    }
  }, [externalOpenBatchId, onClearExternalOpenBatch]);

  const activeBatch = useMemo(
    () => pwBatches.find((b) => b.id === selectedBatchId) || null,
    [pwBatches, selectedBatchId]
  );

  const batchSubjects = useMemo(() => {
    if (!activeBatch) return [];
    return pwSubjects
      .filter((s) => s.batchId === activeBatch.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [activeBatch, pwSubjects]);

  const activeSubject = useMemo(
    () => batchSubjects.find((s) => s.subjectId === selectedSubjectId) || null,
    [batchSubjects, selectedSubjectId]
  );

  const subjectChaptersList = useMemo(() => {
    if (!activeBatch || !activeSubject) return [];
    const saved = pwChapters.filter(
      (ch) => ch.batchId === activeBatch.id && ch.subjectId === activeSubject.subjectId
    );
    const knownChIds = new Set(saved.map((c) => c.chapterId || 'general'));
    // Include synthetic chapters derived from orphaned contents so admin can manage them too
    const extras: PwChapter[] = [];
    for (const c of pwContents) {
      if (c.batchId !== activeBatch.id || c.subjectId !== activeSubject.subjectId) continue;
      const cid = c.chapterId || 'general';
      if (!knownChIds.has(cid)) {
        knownChIds.add(cid);
        extras.push({
          id: `${activeBatch.id}__${activeSubject.subjectId}__${cid}`,
          batchId: activeBatch.id,
          subjectId: activeSubject.subjectId,
          chapterId: cid,
          name: c.chapterName || (cid === 'general' ? 'Core Lectures' : cid),
          orderIndex: saved.length + extras.length,
          published: true,
          source: 'manual',
        });
      }
    }
    return [...saved, ...extras].sort((a, b) => a.orderIndex - b.orderIndex);
  }, [activeBatch, activeSubject, pwChapters, pwContents]);

  const activeChapter = useMemo(
    () => subjectChaptersList.find((ch) => ch.chapterId === selectedChapterId) || null,
    [subjectChaptersList, selectedChapterId]
  );

  const chapterLectures = useMemo(() => {
    if (!activeBatch || !activeSubject || !activeChapter) return [];
    const targetChId = activeChapter.chapterId || 'general';
    return pwContents
      .filter(
        (c) =>
          c.batchId === activeBatch.id &&
          c.subjectId === activeSubject.subjectId &&
          (c.chapterId || 'general') === targetChId &&
          c.contentType === 'video'
      )
      .sort(
        (a, b) =>
          (a.lectureOrder ?? 0) - (b.lectureOrder ?? 0) ||
          (a.lectureNumber ?? 0) - (b.lectureNumber ?? 0)
      );
  }, [activeBatch, activeSubject, activeChapter, pwContents]);

  const chapterNotes = useMemo(() => {
    if (!activeBatch || !activeSubject || !activeChapter) return [];
    const targetChId = activeChapter.chapterId || 'general';
    return pwContents
      .filter(
        (c) =>
          c.batchId === activeBatch.id &&
          c.subjectId === activeSubject.subjectId &&
          (c.chapterId || 'general') === targetChId &&
          c.contentType !== 'video'
      )
      .sort((a, b) => (a.lectureOrder ?? 0) - (b.lectureOrder ?? 0));
  }, [activeBatch, activeSubject, activeChapter, pwContents]);

  const filteredBatches = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return pwBatches.filter((b) => {
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.byName.toLowerCase().includes(q) ||
        b.className.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
      );
    });
  }, [pwBatches, batchSearch]);

  const requireAdminAuth = (): boolean => {
    if (!auth.currentUser) {
      setNotice({
        kind: 'err',
        text: 'Connect your Google Admin account at the top of the panel before saving changes to Firestore.',
      });
      return false;
    }
    return true;
  };

  const handleFileUpload = async (
    file: File | undefined,
    fieldKey: string,
    kind: 'image' | 'pdf',
    onDone: (url: string) => void
  ) => {
    if (!file) return;
    setNotice(null);
    setUploadingField(fieldKey);
    try {
      const url = await uploadPwAssetFile(file, adminPin);
      onDone(url);
      setNotice({
        kind: 'ok',
        text: `${kind === 'pdf' ? 'PDF notes' : 'Thumbnail'} uploaded cleanly (${file.name}).`,
      });
    } catch (err) {
      if (kind === 'image') {
        try {
          const compressed = await readAndCompressImage(file);
          onDone(compressed);
          setNotice({ kind: 'ok', text: `Image compressed and ready (${file.name}).` });
        } catch (imgErr) {
          setNotice({
            kind: 'err',
            text: imgErr instanceof Error ? imgErr.message : 'Failed to process image.',
          });
        }
      } else {
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'PDF upload failed.',
        });
      }
    } finally {
      setUploadingField(null);
    }
  };

  const BATCH_CLASS_PRESETS = [
    'Class 10th',
    'Class 9th',
    'Class 9th & 10th',
    'Class 11th',
    'Class 12th',
    'JEE / NEET',
  ];

  // --- Batch Actions ---
  const openNewBatchForm = () => {
    setEditingBatchId(null);
    setBatchName('');
    setBatchByName('');
    setBatchClassPreset('Class 10th');
    setBatchCustomClass('');
    setBatchLanguage('Hinglish');
    setBatchStartDate('');
    setBatchEndDate('');
    setBatchCode('');
    setBatchImage('');
    setBatchPublished(true);
    setBatchFormOpen(true);
  };

  const openEditBatchForm = (b: PwBatch) => {
    const rawCls = (b.className || 'Class 10th').trim();
    const isPreset = BATCH_CLASS_PRESETS.includes(rawCls);
    setEditingBatchId(b.id);
    setBatchName(b.name);
    setBatchByName(b.byName || '');
    setBatchClassPreset(isPreset ? rawCls : '__custom__');
    setBatchCustomClass(isPreset ? '' : rawCls);
    setBatchLanguage(b.language || '');
    setBatchStartDate(b.startDate || '');
    setBatchEndDate(b.endDate || '');
    setBatchCode(b.batchCode || '');
    setBatchImage(b.previewImage || '');
    setBatchPublished(b.published !== false);
    setBatchFormOpen(true);
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireAdminAuth()) return;
    if (!batchName.trim()) {
      setNotice({ kind: 'err', text: 'Batch Name is required.' });
      return;
    }
    const finalClassName =
      batchClassPreset === '__custom__'
        ? batchCustomClass.trim() || 'Custom Batch'
        : batchClassPreset;
    setBatchSaving(true);
    setNotice(null);
    try {
      const savedId = await savePwBatchRecord({
        id: editingBatchId || undefined,
        name: batchName,
        byName: batchByName,
        previewImage: batchImage,
        startDate: batchStartDate,
        endDate: batchEndDate,
        language: batchLanguage,
        className: finalClassName,
        batchCode,
        published: batchPublished,
        source: 'manual',
      });
      setBatchFormOpen(false);
      setNotice({
        kind: 'ok',
        text: editingBatchId
          ? `Updated batch "${batchName.trim()}" across all devices.`
          : `Created batch "${batchName.trim()}". Click Manage to add subjects & lectures.`,
      });
      if (!editingBatchId) {
        setSelectedBatchId(savedId);
      }
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not save batch.',
      });
    } finally {
      setBatchSaving(false);
    }
  };

  const toggleBatchPublish = async (b: PwBatch) => {
    if (!requireAdminAuth()) return;
    setBusyId(b.id);
    try {
      await savePwBatchRecord({
        ...b,
        published: b.published === false,
        source: 'manual',
      });
      setNotice({
        kind: 'ok',
        text: `${b.name} is now ${b.published === false ? 'Published' : 'Unpublished'}.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update status.' });
    } finally {
      setBusyId(null);
    }
  };

  // --- Subject Actions ---
  const openNewSubjectForm = () => {
    setEditingSubjectId(null);
    setSubName('');
    setSubTeacher('');
    setSubImage('');
    setSubFileUrl('');
    setSubPublished(true);
    setSubjectFormOpen(true);
  };

  const openEditSubjectForm = (s: PwSubject) => {
    setEditingSubjectId(s.subjectId);
    setSubName(s.name);
    setSubTeacher(s.teacherName || '');
    setSubImage(s.imageUrl || '');
    setSubFileUrl(s.fileUrl || '');
    setSubPublished(s.published !== false);
    setSubjectFormOpen(true);
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !requireAdminAuth()) return;
    if (!subName.trim()) {
      setNotice({ kind: 'err', text: 'Subject Name is required.' });
      return;
    }
    setSubSaving(true);
    setNotice(null);
    try {
      const prevSub = editingSubjectId
        ? batchSubjects.find((s) => s.subjectId === editingSubjectId)
        : null;
      await savePwSubjectRecord({
        batchId: activeBatch.id,
        subjectId: editingSubjectId || undefined,
        name: subName,
        slug: prevSub?.slug,
        imageUrl: subImage,
        fileUrl: subFileUrl,
        teacherName: subTeacher,
        orderIndex: prevSub ? prevSub.orderIndex : batchSubjects.length,
        published: subPublished,
        source: 'manual',
      });
      setSubjectFormOpen(false);
      setNotice({
        kind: 'ok',
        text: editingSubjectId ? `Updated subject "${subName.trim()}".` : `Added subject "${subName.trim()}".`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save subject.' });
    } finally {
      setSubSaving(false);
    }
  };

  const moveSubject = async (idx: number, delta: -1 | 1) => {
    if (!requireAdminAuth()) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= batchSubjects.length) return;
    const next = [...batchSubjects];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    setBusyId(`reorder-sub-${batchSubjects[idx].id}`);
    try {
      await reorderPwSubjects(next);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Reorder failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const toggleSubjectPublish = async (s: PwSubject) => {
    if (!requireAdminAuth()) return;
    setBusyId(s.id);
    try {
      await savePwSubjectRecord({
        batchId: s.batchId,
        subjectId: s.subjectId,
        name: s.name,
        slug: s.slug,
        imageUrl: s.imageUrl,
        fileUrl: s.fileUrl,
        teacherName: s.teacherName,
        orderIndex: s.orderIndex,
        published: s.published === false,
        source: 'manual',
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncSubjectsFromApi = async () => {
    if (!activeBatch || !requireAdminAuth()) return;
    setBusyId(`sync-subs-${activeBatch.id}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/pw/batch/${encodeURIComponent(activeBatch.id)}/details`);
      const json = await res.json();
      if (!res.ok || !Array.isArray(json?.subjects) || json.subjects.length === 0) {
        throw new Error(json?.error || 'No upstream API subjects returned for this batch.');
      }
      let added = 0;
      for (const s of json.subjects as Array<{
        subjectId: string;
        name: string;
        slug?: string;
        imageUrl?: string;
        fileUrl?: string;
        teacherName?: string;
        orderIndex?: number;
      }>) {
        const exists = batchSubjects.some((bSub) => bSub.subjectId === s.subjectId);
        if (!exists) {
          await savePwSubjectRecord({
            batchId: activeBatch.id,
            subjectId: s.subjectId,
            name: s.name,
            slug: s.slug,
            imageUrl: s.imageUrl,
            fileUrl: s.fileUrl,
            teacherName: s.teacherName,
            orderIndex: s.orderIndex ?? added,
            published: true,
            source: 'api',
          });
          added++;
        }
      }
      setNotice({
        kind: 'ok',
        text:
          added > 0
            ? `Imported ${added} subject(s) from PW API into "${activeBatch.name}".`
            : 'All API subjects for this batch are already present.',
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not fetch subjects from API.',
      });
    } finally {
      setBusyId(null);
    }
  };

  // --- Chapter Actions ---
  const openNewChapterForm = () => {
    setEditingChapter(null);
    setChapName('');
    setChapPublished(true);
    setChapterFormOpen(true);
  };

  const openEditChapterForm = (ch: PwChapter) => {
    setEditingChapter(ch);
    setChapName(ch.name);
    setChapPublished(ch.published !== false);
    setChapterFormOpen(true);
  };

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !activeSubject || !requireAdminAuth()) return;
    if (!chapName.trim()) {
      setNotice({ kind: 'err', text: 'Chapter Name is required.' });
      return;
    }
    setChapSaving(true);
    setNotice(null);
    try {
      await savePwChapterRecord({
        batchId: activeBatch.id,
        subjectId: activeSubject.subjectId,
        chapterId: editingChapter?.chapterId,
        chapterDocId: editingChapter?.id,
        name: chapName,
        orderIndex: editingChapter ? editingChapter.orderIndex : subjectChaptersList.length,
        published: chapPublished,
        source: 'manual',
      });
      setChapterFormOpen(false);
      setNotice({
        kind: 'ok',
        text: editingChapter
          ? `Renamed chapter to "${chapName.trim()}".`
          : `Created chapter "${chapName.trim()}".`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save chapter.' });
    } finally {
      setChapSaving(false);
    }
  };

  const moveChapter = async (idx: number, delta: -1 | 1) => {
    if (!requireAdminAuth()) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= subjectChaptersList.length) return;
    // Materialize any synthetic chapters before reordering so updateDoc succeeds
    const materialized = [...subjectChaptersList];
    setBusyId(`reorder-ch-${materialized[idx].id}`);
    try {
      for (let i = 0; i < materialized.length; i++) {
        if (!pwChapters.some((c) => c.id === materialized[i].id)) {
          await savePwChapterRecord({
            batchId: materialized[i].batchId,
            subjectId: materialized[i].subjectId,
            chapterId: materialized[i].chapterId,
            name: materialized[i].name,
            orderIndex: i,
            published: true,
            source: 'manual',
          });
        }
      }
      [materialized[idx], materialized[targetIdx]] = [materialized[targetIdx], materialized[idx]];
      await reorderPwChapters(materialized);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to reorder chapter.' });
    } finally {
      setBusyId(null);
    }
  };

  const toggleChapterPublish = async (ch: PwChapter) => {
    if (!requireAdminAuth()) return;
    setBusyId(ch.id);
    try {
      await savePwChapterRecord({
        batchId: ch.batchId,
        subjectId: ch.subjectId,
        chapterId: ch.chapterId,
        chapterDocId: ch.id,
        name: ch.name,
        orderIndex: ch.orderIndex,
        published: ch.published === false,
        source: 'manual',
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setBusyId(null);
    }
  };

  // --- Lecture Actions ---
  const openNewLectureForm = () => {
    const maxNum = chapterLectures.reduce(
      (max, item, idx) => Math.max(max, item.lectureNumber ?? idx + 1),
      0
    );
    setEditingLecture(null);
    setLecNumber(maxNum + 1);
    setLecTitle('');
    setLecVideoUrl('');
    setLecThumbUrl('');
    setLecDuration('');
    setLecDescription('');
    setLecNotesTitle('');
    setLecNotesUrl('');
    setLecPublished(true);
    setLecLocked(false);
    setLectureFormOpen(true);
  };

  const openEditLectureForm = (item: PwContent, fallbackIdx: number) => {
    setEditingLecture(item);
    setLecNumber(item.lectureNumber ?? fallbackIdx + 1);
    setLecTitle(item.title);
    setLecVideoUrl(item.streamUrl || item.url || item.directUrl || '');
    setLecThumbUrl(item.thumbnailUrl || '');
    setLecDuration(item.durationText || '');
    setLecDescription(item.description || '');
    setLecNotesTitle(item.notesTitle || '');
    setLecNotesUrl(item.notesUrl || '');
    setLecPublished(item.published !== false);
    setLecLocked(Boolean(item.locked));
    setLectureFormOpen(true);
  };

  const handleSaveLecture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !activeSubject || !activeChapter || !requireAdminAuth()) return;
    if (!lecTitle.trim() || !lecVideoUrl.trim()) {
      setNotice({ kind: 'err', text: 'Lecture Title and Video URL are required.' });
      return;
    }
    setLecSaving(true);
    setNotice(null);
    try {
      // Ensure chapter exists in Firestore
      if (!pwChapters.some((c) => c.id === activeChapter.id)) {
        await savePwChapterRecord({
          batchId: activeBatch.id,
          subjectId: activeSubject.subjectId,
          chapterId: activeChapter.chapterId,
          name: activeChapter.name,
          orderIndex: activeChapter.orderIndex,
          published: true,
          source: 'manual',
        });
      }

      await savePwContentRecord({
        id: editingLecture?.id,
        batchId: activeBatch.id,
        subjectId: activeSubject.subjectId,
        chapterId: activeChapter.chapterId,
        chapterName: activeChapter.name,
        contentType: 'video',
        title: lecTitle,
        url: lecVideoUrl,
        thumbnailUrl: lecThumbUrl,
        durationText: lecDuration,
        lectureNumber: lecNumber,
        lectureOrder: editingLecture ? (editingLecture.lectureOrder ?? 0) : chapterLectures.length,
        description: lecDescription,
        notesUrl: lecNotesUrl,
        notesTitle: lecNotesTitle,
        published: lecPublished,
        locked: lecLocked,
        childId: editingLecture?.childId,
        vid: editingLecture?.vid,
      });

      setLectureFormOpen(false);
      setNotice({
        kind: 'ok',
        text: editingLecture
          ? `Updated Lecture ${lecNumber}: "${lecTitle.trim()}".`
          : `Added Lecture ${lecNumber}: "${lecTitle.trim()}" to ${activeChapter.name}.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save lecture.' });
    } finally {
      setLecSaving(false);
    }
  };

  // --- Chapter Notes / DPP Actions ---
  const openNewNoteForm = () => {
    setEditingNote(null);
    setNoteTitle('');
    setNoteType('note');
    setNoteUrl('');
    setNoteDesc('');
    setNotePublished(true);
    setNoteLocked(false);
    setNoteFormOpen(true);
  };

  const openEditNoteForm = (item: PwContent) => {
    setEditingNote(item);
    setNoteTitle(item.title);
    setNoteType(item.contentType === 'dpp' ? 'dpp' : item.contentType === 'other' ? 'other' : 'note');
    setNoteUrl(item.url || item.streamUrl || '');
    setNoteDesc(item.description || '');
    setNotePublished(item.published !== false);
    setNoteLocked(Boolean(item.locked));
    setNoteFormOpen(true);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !activeSubject || !activeChapter || !requireAdminAuth()) return;
    if (!noteTitle.trim() || !noteUrl.trim()) {
      setNotice({ kind: 'err', text: 'Title and PDF / Notes URL are required.' });
      return;
    }
    setNoteSaving(true);
    setNotice(null);
    try {
      if (!pwChapters.some((c) => c.id === activeChapter.id)) {
        await savePwChapterRecord({
          batchId: activeBatch.id,
          subjectId: activeSubject.subjectId,
          chapterId: activeChapter.chapterId,
          name: activeChapter.name,
          orderIndex: activeChapter.orderIndex,
          published: true,
          source: 'manual',
        });
      }

      await savePwContentRecord({
        id: editingNote?.id,
        batchId: activeBatch.id,
        subjectId: activeSubject.subjectId,
        chapterId: activeChapter.chapterId,
        chapterName: activeChapter.name,
        contentType: noteType,
        title: noteTitle,
        url: noteUrl,
        description: noteDesc,
        lectureOrder: editingNote
          ? (editingNote.lectureOrder ?? 0)
          : chapterLectures.length + chapterNotes.length,
        published: notePublished,
        locked: noteLocked,
        childId: editingNote?.childId,
        vid: editingNote?.vid,
      });

      setNoteFormOpen(false);
      setNotice({
        kind: 'ok',
        text: editingNote ? `Updated "${noteTitle.trim()}".` : `Added "${noteTitle.trim()}" to ${activeChapter.name}.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save notes.' });
    } finally {
      setNoteSaving(false);
    }
  };

  const toggleContentFlag = async (item: PwContent, flag: 'published' | 'locked') => {
    if (!requireAdminAuth()) return;
    setBusyId(`${flag}-${item.id}`);
    try {
      await savePwContentRecord({
        id: item.id,
        batchId: item.batchId,
        subjectId: item.subjectId,
        chapterId: item.chapterId || 'general',
        chapterName: item.chapterName || activeChapter?.name || 'Core Lectures',
        contentType: item.contentType,
        title: item.title,
        url: item.streamUrl || item.url || item.directUrl || '',
        thumbnailUrl: item.thumbnailUrl,
        durationText: item.durationText,
        lectureNumber: item.lectureNumber,
        lectureOrder: item.lectureOrder,
        description: item.description,
        notesUrl: item.notesUrl,
        notesTitle: item.notesTitle,
        published: flag === 'published' ? item.published === false : item.published !== false,
        locked: flag === 'locked' ? !item.locked : Boolean(item.locked),
        childId: item.childId,
        vid: item.vid,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not update flag.' });
    } finally {
      setBusyId(null);
    }
  };

  const moveContentItem = async (list: PwContent[], idx: number, delta: -1 | 1) => {
    if (!requireAdminAuth()) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const next = [...list];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    setBusyId(`reorder-cnt-${list[idx].id}`);
    try {
      await reorderPwContents(next);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to reorder items.' });
    } finally {
      setBusyId(null);
    }
  };

  const executeConfirmedDelete = async () => {
    if (!confirmDelete || !requireAdminAuth()) return;
    setBusyId(`del-${confirmDelete.id}`);
    setNotice(null);
    try {
      if (confirmDelete.kind === 'batch') {
        await deletePwBatchCascade(confirmDelete.id);
        if (selectedBatchId === confirmDelete.id) {
          setSelectedBatchId(null);
          setSelectedSubjectId(null);
          setSelectedChapterId(null);
        }
      } else if (confirmDelete.kind === 'subject' && confirmDelete.extra?.batchId && confirmDelete.extra?.subjectId) {
        await deletePwSubjectCascade(
          confirmDelete.extra.batchId,
          confirmDelete.extra.subjectId,
          confirmDelete.id
        );
        if (selectedSubjectId === confirmDelete.extra.subjectId) {
          setSelectedSubjectId(null);
          setSelectedChapterId(null);
        }
      } else if (
        confirmDelete.kind === 'chapter' &&
        confirmDelete.extra?.batchId &&
        confirmDelete.extra?.subjectId &&
        confirmDelete.extra?.chapterId
      ) {
        await deletePwChapterCascade(
          confirmDelete.extra.batchId,
          confirmDelete.extra.subjectId,
          confirmDelete.extra.chapterId,
          confirmDelete.id
        );
        if (selectedChapterId === confirmDelete.extra.chapterId) {
          setSelectedChapterId(null);
        }
      } else if (confirmDelete.kind === 'content') {
        await deletePwContentItem(confirmDelete.id);
      }
      setNotice({ kind: 'ok', text: `Deleted "${confirmDelete.label}".` });
      setConfirmDelete(null);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-2xl bg-[#141419] border border-amber-500/30 p-5 space-y-4">
      {/* Studio Header & Breadcrumbs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Video className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm font-bold text-white tracking-tight">
              PW Complete Content Studio (Batches → Subjects → Chapters → Lectures &amp; Notes)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400 mt-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedBatchId(null);
                setSelectedSubjectId(null);
                setSelectedChapterId(null);
              }}
              className={`hover:text-amber-300 cursor-pointer ${
                !activeBatch ? 'text-amber-300 font-semibold' : ''
              }`}
            >
              All Batches ({pwBatches.length})
            </button>
            {activeBatch && (
              <>
                <ChevronRight className="w-3 h-3 text-zinc-600" />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubjectId(null);
                    setSelectedChapterId(null);
                  }}
                  className={`truncate max-w-[180px] hover:text-amber-300 cursor-pointer ${
                    !activeSubject ? 'text-amber-300 font-semibold' : ''
                  }`}
                >
                  {activeBatch.name}
                </button>
              </>
            )}
            {activeSubject && (
              <>
                <ChevronRight className="w-3 h-3 text-zinc-600" />
                <button
                  type="button"
                  onClick={() => setSelectedChapterId(null)}
                  className={`truncate max-w-[160px] hover:text-amber-300 cursor-pointer ${
                    !activeChapter ? 'text-amber-300 font-semibold' : ''
                  }`}
                >
                  {activeSubject.name}
                </button>
              </>
            )}
            {activeChapter && (
              <>
                <ChevronRight className="w-3 h-3 text-zinc-600" />
                <span className="truncate max-w-[180px] text-amber-300 font-semibold">
                  {activeChapter.name}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(activeBatch || activeSubject || activeChapter) && (
            <button
              type="button"
              onClick={() => {
                if (activeChapter) setSelectedChapterId(null);
                else if (activeSubject) setSelectedSubjectId(null);
                else setSelectedBatchId(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-amber-400" />
              Back
            </button>
          )}
        </div>
      </div>

      {/* Inline Feedback / Two-Step Delete Confirmation */}
      {notice && (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start justify-between gap-2 border ${
            notice.kind === 'ok'
              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/12 border-rose-500/30 text-rose-300'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current/70 hover:text-current cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {confirmDelete && (
        <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-rose-200">
            Delete <strong className="text-white">{confirmDelete.label}</strong>
            {confirmDelete.kind !== 'content' ? ' and all its nested items' : ''}? This syncs across all devices.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyId === `del-${confirmDelete.id}`}
              onClick={() => void executeConfirmedDelete()}
              className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              {busyId === `del-${confirmDelete.id}` ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}

      {/* LEVEL 1: BATCH SECTION */}
      {!activeBatch ? (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={batchSearch}
                onChange={(e) => setBatchSearch(e.target.value)}
                placeholder="Search batches to manage or rename..."
                className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none pl-8 pr-3 text-xs text-white"
              />
            </div>
            <button
              type="button"
              onClick={openNewBatchForm}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Batch
            </button>
          </div>

          {batchFormOpen && (
            <form
              onSubmit={handleSaveBatch}
              className="rounded-xl bg-[#0b0b10] border border-amber-500/35 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  {editingBatchId ? 'Edit / Rename Batch' : 'Add Custom Batch by Name'}
                </h4>
                <button
                  type="button"
                  onClick={() => setBatchFormOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-zinc-400 mb-1">Batch Name *</label>
                  <input
                    type="text"
                    required
                    value={batchName}
                    onChange={(e) => setBatchName(e.target.value)}
                    placeholder="Enter any batch name (e.g. Udaan CBSE 2027, Arjuna, Custom)"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Target Class</label>
                  <select
                    value={batchClassPreset}
                    onChange={(e) => setBatchClassPreset(e.target.value)}
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  >
                    <option value="Class 10th">Class 10th</option>
                    <option value="Class 9th">Class 9th</option>
                    <option value="Class 9th & 10th">Class 9th &amp; 10th</option>
                    <option value="Class 11th">Class 11th</option>
                    <option value="Class 12th">Class 12th</option>
                    <option value="JEE / NEET">JEE / NEET</option>
                    <option value="__custom__">Other / Custom Name</option>
                  </select>
                  {batchClassPreset === '__custom__' && (
                    <input
                      type="text"
                      value={batchCustomClass}
                      onChange={(e) => setBatchCustomClass(e.target.value)}
                      placeholder="Type custom class label"
                      maxLength={60}
                      className="mt-1.5 w-full h-8 rounded-lg bg-[#09090b] border border-amber-500/40 px-2.5 text-xs text-white"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Language</label>
                  <input
                    type="text"
                    value={batchLanguage}
                    onChange={(e) => setBatchLanguage(e.target.value)}
                    placeholder="Hinglish / English"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Subtitle / Description</label>
                  <input
                    type="text"
                    value={batchByName}
                    onChange={(e) => setBatchByName(e.target.value)}
                    placeholder="For Class 10th CBSE Students"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Start Date (opt)</label>
                  <input
                    type="text"
                    value={batchStartDate}
                    onChange={(e) => setBatchStartDate(e.target.value)}
                    placeholder="e.g. 14 Apr 2025"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Batch Code (opt)</label>
                  <input
                    type="text"
                    value={batchCode}
                    onChange={(e) => setBatchCode(e.target.value)}
                    placeholder="e.g. UDAAN-10"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-2.5">
                <div className="flex-1 min-w-[220px]">
                  <label className="block text-[11px] text-zinc-400 mb-1">Batch Thumbnail URL or Upload</label>
                  <input
                    type="text"
                    value={batchImage}
                    onChange={(e) => setBatchImage(e.target.value)}
                    placeholder="https://... or upload banner"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                  {uploadingField === 'batch-img' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  Upload Banner
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) =>
                      void handleFileUpload(e.target.files?.[0], 'batch-img', 'image', setBatchImage)
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setBatchPublished((v) => !v)}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                    batchPublished
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-white/[0.04] border-white/10 text-zinc-400'
                  }`}
                >
                  {batchPublished ? 'Published: ON' : 'Unpublished (Hidden)'}
                </button>
                <button
                  type="submit"
                  disabled={batchSaving}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  {batchSaving ? 'Saving...' : editingBatchId ? 'Save Changes' : 'Create Batch'}
                </button>
              </div>
            </form>
          )}

          {filteredBatches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
              No PW batches saved yet. Click &ldquo;Add New Batch&rdquo; above or click &ldquo;Manage Content&rdquo; on any CBSE batch below.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredBatches.map((b) => {
                const subCount = pwSubjects.filter((s) => s.batchId === b.id).length;
                const chCount = pwChapters.filter((ch) => ch.batchId === b.id).length;
                const lecCount = pwContents.filter((c) => c.batchId === b.id && c.contentType === 'video').length;
                const isPub = b.published !== false;
                const thumbSrc = normalizeMediaUrl(b.previewImage || '');
                const tag = classifyPwClass9Or10(b);

                return (
                  <div
                    key={b.id}
                    className="rounded-xl bg-[#0b0b10] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-16 h-11 rounded-lg bg-[#16161d] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={b.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Layers className="w-4 h-4 text-amber-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-white truncate">{b.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate tabular-nums mt-0.5">
                          <span className="text-amber-300 font-medium">
                            {b.className || (tag === '9' ? 'Class 9th' : 'Class 10th')}
                          </span>
                          {' · '}
                          {subCount} Subjects · {chCount} Chapters · {lecCount} Lectures
                          {' · '}
                          <span className={isPub ? 'text-emerald-300' : 'text-rose-300'}>
                            {isPub ? 'Published' : 'Unpublished'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBatchId(b.id);
                          setSelectedSubjectId(null);
                          setSelectedChapterId(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        Manage Subjects &amp; Lectures
                      </button>
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => void toggleBatchPublish(b)}
                        title={isPub ? 'Unpublish batch (hide from students)' : 'Publish batch'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          isPub
                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {isPub ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {isPub ? 'Published' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditBatchForm(b)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Edit / Rename batch"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({ kind: 'batch', id: b.id, label: b.name })
                        }
                        className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                        title="Delete batch"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : !activeSubject ? (
        /* LEVEL 2: SUBJECT SECTION */
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h4 className="text-sm font-bold text-white">{activeBatch.name} · Subjects</h4>
              <p className="text-[11px] text-zinc-400">
                Add, edit, rename, reorder, or publish subjects independently for this batch.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyId === `sync-subs-${activeBatch.id}`}
                onClick={() => void handleSyncSubjectsFromApi()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-amber-300 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${busyId === `sync-subs-${activeBatch.id}` ? 'animate-spin' : ''}`}
                />
                Sync API Subjects
              </button>
              <button
                type="button"
                onClick={openNewSubjectForm}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Subject
              </button>
            </div>
          </div>

          {subjectFormOpen && (
            <form
              onSubmit={handleSaveSubject}
              className="rounded-xl bg-[#0b0b10] border border-amber-500/35 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  {editingSubjectId ? 'Edit Subject' : 'Add Subject'}
                </h5>
                <button
                  type="button"
                  onClick={() => setSubjectFormOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Subject Name *</label>
                  <input
                    type="text"
                    required
                    value={subName}
                    onChange={(e) => setSubName(e.target.value)}
                    placeholder="e.g. Mathematics"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Teacher Name (opt)</label>
                  <input
                    type="text"
                    value={subTeacher}
                    onChange={(e) => setSubTeacher(e.target.value)}
                    placeholder="e.g. Ritik Sir"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Subject Icon / Thumbnail</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={subImage}
                      onChange={(e) => setSubImage(e.target.value)}
                      placeholder="https://... or upload"
                      className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                    />
                    <label className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                      {uploadingField === 'sub-img' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      Upload
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) =>
                          void handleFileUpload(e.target.files?.[0], 'sub-img', 'image', setSubImage)
                        }
                      />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Syllabus / Planner PDF (opt)</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={subFileUrl}
                      onChange={(e) => setSubFileUrl(e.target.value)}
                      placeholder="https://... or upload PDF"
                      className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                    />
                    <label className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                      {uploadingField === 'sub-pdf' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      PDF
                      <input
                        type="file"
                        accept="application/pdf"
                        className="hidden"
                        onChange={(e) =>
                          void handleFileUpload(e.target.files?.[0], 'sub-pdf', 'pdf', setSubFileUrl)
                        }
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSubPublished((v) => !v)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                    subPublished
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-white/[0.04] border-white/10 text-zinc-400'
                  }`}
                >
                  {subPublished ? 'Published: ON' : 'Unpublished (Hidden)'}
                </button>
                <button
                  type="submit"
                  disabled={subSaving}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {subSaving ? 'Saving...' : editingSubjectId ? 'Save Subject' : 'Create Subject'}
                </button>
              </div>
            </form>
          )}

          {batchSubjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
              No subjects in this batch yet. Click &ldquo;Add Subject&rdquo; or &ldquo;Sync API Subjects&rdquo;.
            </div>
          ) : (
            <div className="space-y-2">
              {batchSubjects.map((sub, idx) => {
                const chCount = pwChapters.filter(
                  (c) => c.batchId === sub.batchId && c.subjectId === sub.subjectId
                ).length;
                const lecCount = pwContents.filter(
                  (c) =>
                    c.batchId === sub.batchId &&
                    c.subjectId === sub.subjectId &&
                    c.contentType === 'video'
                ).length;
                const isPub = sub.published !== false;
                const iconSrc = normalizeMediaUrl(sub.imageUrl || '');

                return (
                  <div
                    key={sub.id}
                    className="rounded-xl bg-[#0b0b10] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-lg bg-[#16161d] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center">
                        {iconSrc ? (
                          <img
                            src={iconSrc}
                            alt={sub.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <BookOpen className="w-4 h-4 text-amber-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-white truncate">{sub.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate tabular-nums mt-0.5">
                          {sub.teacherName ? `${sub.teacherName} · ` : ''}
                          {chCount} Chapters · {lecCount} Lectures ·{' '}
                          <span className={isPub ? 'text-emerald-300' : 'text-rose-300'}>
                            {isPub ? 'Published' : 'Unpublished'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSubjectId(sub.subjectId);
                          setSelectedChapterId(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Chapters ({chCount})
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0 || busyId === `reorder-sub-${sub.id}`}
                        onClick={() => void moveSubject(idx, -1)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === batchSubjects.length - 1 || busyId === `reorder-sub-${sub.id}`}
                        onClick={() => void moveSubject(idx, 1)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === sub.id}
                        onClick={() => void toggleSubjectPublish(sub)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          isPub
                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400'
                        }`}
                      >
                        {isPub ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditSubjectForm(sub)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Edit subject"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'subject',
                            id: sub.id,
                            label: sub.name,
                            extra: { batchId: sub.batchId, subjectId: sub.subjectId },
                          })
                        }
                        className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                        title="Delete subject"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : !activeChapter ? (
        /* LEVEL 3: CHAPTER SECTION */
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h4 className="text-sm font-bold text-white">{activeSubject.name} · Chapters</h4>
              <p className="text-[11px] text-zinc-400">
                Create, edit, rename, reorder, and publish chapters, then open a chapter to manage LECTURES &amp; NOTES.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewChapterForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Chapter
            </button>
          </div>

          {chapterFormOpen && (
            <form
              onSubmit={handleSaveChapter}
              className="rounded-xl bg-[#0b0b10] border border-amber-500/35 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  {editingChapter ? 'Edit / Rename Chapter' : 'Create Chapter'}
                </h5>
                <button
                  type="button"
                  onClick={() => setChapterFormOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2.5">
                <div className="flex-1 min-w-[220px]">
                  <label className="block text-[11px] text-zinc-400 mb-1">Chapter Title *</label>
                  <input
                    type="text"
                    required
                    value={chapName}
                    onChange={(e) => setChapName(e.target.value)}
                    placeholder="e.g. Ch 01 · Real Numbers"
                    className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setChapPublished((v) => !v)}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                    chapPublished
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-white/[0.04] border-white/10 text-zinc-400'
                  }`}
                >
                  {chapPublished ? 'Published: ON' : 'Unpublished'}
                </button>
                <button
                  type="submit"
                  disabled={chapSaving}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {chapSaving ? 'Saving...' : editingChapter ? 'Save Chapter' : 'Create Chapter'}
                </button>
              </div>
            </form>
          )}

          {subjectChaptersList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
              No chapters in {activeSubject.name} yet. Click &ldquo;Add Chapter&rdquo; to begin adding lectures &amp; notes.
            </div>
          ) : (
            <div className="space-y-2">
              {subjectChaptersList.map((ch, idx) => {
                const targetChId = ch.chapterId || 'general';
                const chItems = pwContents.filter(
                  (c) =>
                    c.batchId === ch.batchId &&
                    c.subjectId === ch.subjectId &&
                    (c.chapterId || 'general') === targetChId
                );
                const lecCount = chItems.filter((c) => c.contentType === 'video').length;
                const noteCount = chItems.filter((c) => c.contentType !== 'video').length;
                const isPub = ch.published !== false;

                return (
                  <div
                    key={ch.id}
                    className="rounded-xl bg-[#0b0b10] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-lg bg-amber-500/12 border border-amber-400/30 text-amber-300 font-bold text-xs tabular-nums flex items-center justify-center shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-white truncate">{ch.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate tabular-nums mt-0.5">
                          {lecCount} Lectures · {noteCount} Notes/DPPs ·{' '}
                          <span className={isPub ? 'text-emerald-300' : 'text-rose-300'}>
                            {isPub ? 'Published' : 'Unpublished'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedChapterId(ch.chapterId);
                          setChapterSubTab('lectures');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        <Video className="w-3.5 h-3.5" />
                        LECTURES &amp; NOTES ({lecCount + noteCount})
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0 || busyId === `reorder-ch-${ch.id}`}
                        onClick={() => void moveChapter(idx, -1)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Move chapter up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === subjectChaptersList.length - 1 || busyId === `reorder-ch-${ch.id}`}
                        onClick={() => void moveChapter(idx, 1)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Move chapter down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ch.id}
                        onClick={() => void toggleChapterPublish(ch)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          isPub
                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400'
                        }`}
                      >
                        {isPub ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditChapterForm(ch)}
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 cursor-pointer"
                        title="Edit chapter"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'chapter',
                            id: ch.id,
                            label: ch.name,
                            extra: {
                              batchId: ch.batchId,
                              subjectId: ch.subjectId,
                              chapterId: ch.chapterId,
                            },
                          })
                        }
                        className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                        title="Delete chapter"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* LEVEL 4: LECTURES & NOTES SECTION INSIDE SELECTED CHAPTER */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h4 className="text-sm font-bold text-white">{activeChapter.name}</h4>
              <p className="text-[11px] text-zinc-400">
                Manage multiple video lectures (with thumbnails, descriptions &amp; attached PDF notes) and chapter PDF notes/DPPs.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b0b10] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setChapterSubTab('lectures')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  chapterSubTab === 'lectures'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                LECTURES ({chapterLectures.length})
              </button>
              <button
                type="button"
                onClick={() => setChapterSubTab('notes')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  chapterSubTab === 'notes'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                CHAPTER NOTES &amp; DPPs ({chapterNotes.length})
              </button>
            </div>
          </div>

          {chapterSubTab === 'lectures' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  Lectures play inside SHADOW STUDY Video Player (MP4, HLS .m3u8, DASH .mpd, YouTube, Vimeo, Drive).
                </span>
                <button
                  type="button"
                  onClick={openNewLectureForm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Lecture
                </button>
              </div>

              {lectureFormOpen && (
                <form
                  onSubmit={handleSaveLecture}
                  className="rounded-xl bg-[#0b0b10] border border-amber-500/35 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                      {editingLecture ? 'Edit Lecture Details' : 'Add New Lecture'}
                    </h5>
                    <button
                      type="button"
                      onClick={() => setLectureFormOpen(false)}
                      className="text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Lecture No. *</label>
                      <input
                        type="number"
                        min={1}
                        max={9999}
                        required
                        value={lecNumber}
                        onChange={(e) => setLecNumber(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] text-zinc-400 mb-1">Lecture Title *</label>
                      <input
                        type="text"
                        required
                        value={lecTitle}
                        onChange={(e) => setLecTitle(e.target.value)}
                        placeholder="e.g. Euclid Division Lemma & Fundamental Theorem"
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Duration (opt)</label>
                      <input
                        type="text"
                        value={lecDuration}
                        onChange={(e) => setLecDuration(e.target.value)}
                        placeholder="e.g. 48m"
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Video URL *</label>
                      <input
                        type="text"
                        required
                        value={lecVideoUrl}
                        onChange={(e) => setLecVideoUrl(e.target.value)}
                        placeholder="https://... (.mp4, .m3u8, YouTube, Drive)"
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Video Thumbnail (URL or Upload)</label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={lecThumbUrl}
                          onChange={(e) => setLecThumbUrl(e.target.value)}
                          placeholder="https://... or upload thumbnail"
                          className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                        />
                        <label className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                          {uploadingField === 'lec-thumb' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <Upload className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          Upload
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) =>
                              void handleFileUpload(
                                e.target.files?.[0],
                                'lec-thumb',
                                'image',
                                setLecThumbUrl
                              )
                            }
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Lecture Description</label>
                    <textarea
                      rows={2}
                      value={lecDescription}
                      onChange={(e) => setLecDescription(e.target.value)}
                      placeholder="Topics covered in this lecture, homework instructions, or key formulas..."
                      className="w-full rounded-lg bg-[#09090b] border border-white/10 p-2.5 text-xs text-white focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-white/[0.06]">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Lecture Notes Title (opt)</label>
                      <input
                        type="text"
                        value={lecNotesTitle}
                        onChange={(e) => setLecNotesTitle(e.target.value)}
                        placeholder="e.g. Lecture 01 Class Notes"
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        Lecture Notes PDF / URL (optional)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={lecNotesUrl}
                          onChange={(e) => setLecNotesUrl(e.target.value)}
                          placeholder="Paste PDF URL or upload PDF file ->"
                          className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                        />
                        <label className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                          {uploadingField === 'lec-notes' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <Upload className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          Upload PDF
                          <input
                            type="file"
                            accept="application/pdf"
                            className="hidden"
                            onChange={(e) =>
                              void handleFileUpload(
                                e.target.files?.[0],
                                'lec-notes',
                                'pdf',
                                setLecNotesUrl
                              )
                            }
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLecPublished((v) => !v)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          lecPublished
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400'
                        }`}
                      >
                        {lecPublished ? 'Published: ON' : 'Unpublished'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLecLocked((v) => !v)}
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          lecLocked
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-300'
                        }`}
                      >
                        {lecLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {lecLocked ? 'Locked Lecture' : 'Unlocked Lecture'}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={lecSaving}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {lecSaving ? 'Saving...' : editingLecture ? 'Save Lecture' : 'Add Lecture'}
                    </button>
                  </div>
                </form>
              )}

              {chapterLectures.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
                  No lectures in this chapter yet. Click &ldquo;Add Lecture&rdquo; to add the first lecture.
                </div>
              ) : (
                <div className="space-y-2">
                  {chapterLectures.map((lec, idx) => {
                    const isPub = lec.published !== false;
                    const isLocked = Boolean(lec.locked);
                    const thumbSrc = normalizeMediaUrl(lec.thumbnailUrl || '') || normalizeMediaUrl(activeBatch.previewImage || '');
                    const displayNum = lec.lectureNumber ?? idx + 1;

                    return (
                      <div
                        key={lec.id}
                        className="rounded-xl bg-[#0b0b10] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="relative w-20 h-12 rounded-lg bg-[#16161d] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center">
                            {thumbSrc ? (
                              <img
                                src={thumbSrc}
                                alt={lec.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Video className="w-4 h-4 text-amber-400" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-white truncate">
                              <span className="text-amber-300 font-mono mr-1.5 tabular-nums">
                                L{String(displayNum).padStart(2, '0')}
                              </span>
                              {lec.title}
                            </p>
                            {lec.description && (
                              <p className="text-[11px] text-zinc-400 truncate">{lec.description}</p>
                            )}
                            <p className="text-[11px] text-zinc-400 truncate tabular-nums mt-0.5">
                              {lec.durationText || 'Video'}
                              {lec.notesUrl ? ' · Notes PDF attached' : ''}
                              {' · '}
                              <span className={isPub ? 'text-emerald-300' : 'text-rose-300'}>
                                {isPub ? 'Published' : 'Unpublished'}
                              </span>
                              {' · '}
                              <span className={isLocked ? 'text-amber-300' : 'text-zinc-400'}>
                                {isLocked ? 'Locked' : 'Unlocked'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0 || busyId === `reorder-cnt-${lec.id}`}
                            onClick={() => void moveContentItem(chapterLectures, idx, -1)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Move lecture up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={
                              idx === chapterLectures.length - 1 || busyId === `reorder-cnt-${lec.id}`
                            }
                            onClick={() => void moveContentItem(chapterLectures, idx, 1)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Move lecture down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `locked-${lec.id}`}
                            onClick={() => void toggleContentFlag(lec, 'locked')}
                            title={isLocked ? 'Unlock lecture' : 'Lock lecture'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isLocked
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                : 'bg-white/[0.04] border-white/10 text-zinc-300'
                            }`}
                          >
                            {isLocked ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : (
                              <Unlock className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `published-${lec.id}`}
                            onClick={() => void toggleContentFlag(lec, 'published')}
                            title={isPub ? 'Unpublish lecture' : 'Publish lecture'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isPub
                                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                                : 'bg-white/[0.04] border-white/10 text-zinc-400'
                            }`}
                          >
                            {isPub ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditLectureForm(lec, idx)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Edit lecture"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({ kind: 'content', id: lec.id, label: lec.title })
                            }
                            className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                            title="Delete lecture"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* CHAPTER NOTES & DPPs SUB-TAB */
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  Add chapter-wide PDF Notes, Handwritten Notes, or Practice DPPs.
                </span>
                <button
                  type="button"
                  onClick={openNewNoteForm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Notes / DPP PDF
                </button>
              </div>

              {noteFormOpen && (
                <form
                  onSubmit={handleSaveNote}
                  className="rounded-xl bg-[#0b0b10] border border-amber-500/35 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                      {editingNote ? 'Edit Chapter Notes / DPP' : 'Add Chapter Notes / DPP'}
                    </h5>
                    <button
                      type="button"
                      onClick={() => setNoteFormOpen(false)}
                      className="text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-zinc-400 mb-1">Notes / DPP Title *</label>
                      <input
                        type="text"
                        required
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        placeholder="e.g. Chapter 01 Complete Handwritten Notes PDF"
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Material Type</label>
                      <select
                        value={noteType}
                        onChange={(e) => setNoteType(e.target.value as PwContentType)}
                        className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      >
                        <option value="note">Notes (PDF)</option>
                        <option value="dpp">DPP (PDF)</option>
                        <option value="other">Other Resource</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">PDF URL or Upload File *</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        required
                        value={noteUrl}
                        onChange={(e) => setNoteUrl(e.target.value)}
                        placeholder="https://... or click Upload PDF ->"
                        className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                      <label className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                        {uploadingField === 'chap-note-pdf' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                        )}
                        Upload PDF
                        <input
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) =>
                            void handleFileUpload(
                              e.target.files?.[0],
                              'chap-note-pdf',
                              'pdf',
                              setNoteUrl
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Description (opt)</label>
                    <input
                      type="text"
                      value={noteDesc}
                      onChange={(e) => setNoteDesc(e.target.value)}
                      placeholder="Short note about this PDF or DPP sheet..."
                      className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNotePublished((v) => !v)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          notePublished
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400'
                        }`}
                      >
                        {notePublished ? 'Published: ON' : 'Unpublished'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNoteLocked((v) => !v)}
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          noteLocked
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-300'
                        }`}
                      >
                        {noteLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {noteLocked ? 'Locked' : 'Unlocked'}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={noteSaving}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {noteSaving ? 'Saving...' : editingNote ? 'Save Notes' : 'Add Notes / DPP'}
                    </button>
                  </div>
                </form>
              )}

              {chapterNotes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
                  No chapter PDF notes or DPPs added yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {chapterNotes.map((item, idx) => {
                    const isPub = item.published !== false;
                    const isLocked = Boolean(item.locked);
                    const href = normalizeExternalUrl(item.url || item.streamUrl || '');

                    return (
                      <div
                        key={item.id}
                        className="rounded-xl bg-[#0b0b10] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 rounded-lg bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-400 shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-white truncate">{item.title}</p>
                            {item.description && (
                              <p className="text-[11px] text-zinc-400 truncate">{item.description}</p>
                            )}
                            <p className="text-[11px] text-zinc-400 truncate tabular-nums mt-0.5">
                              {item.contentType.toUpperCase()}
                              {' · '}
                              <span className={isPub ? 'text-emerald-300' : 'text-rose-300'}>
                                {isPub ? 'Published' : 'Unpublished'}
                              </span>
                              {' · '}
                              <span className={isLocked ? 'text-amber-300' : 'text-zinc-400'}>
                                {isLocked ? 'Locked' : 'Unlocked'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[11px] font-semibold text-amber-300"
                            >
                              Preview PDF
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={idx === 0 || busyId === `reorder-cnt-${item.id}`}
                            onClick={() => void moveContentItem(chapterNotes, idx, -1)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === chapterNotes.length - 1 || busyId === `reorder-cnt-${item.id}`}
                            onClick={() => void moveContentItem(chapterNotes, idx, 1)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `locked-${item.id}`}
                            onClick={() => void toggleContentFlag(item, 'locked')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isLocked
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                : 'bg-white/[0.04] border-white/10 text-zinc-300'
                            }`}
                          >
                            {isLocked ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : (
                              <Unlock className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `published-${item.id}`}
                            onClick={() => void toggleContentFlag(item, 'published')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isPub
                                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                                : 'bg-white/[0.04] border-white/10 text-zinc-400'
                            }`}
                          >
                            {isPub ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditNoteForm(item)}
                            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 cursor-pointer"
                            title="Edit notes"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({ kind: 'content', id: item.id, label: item.title })
                            }
                            className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
