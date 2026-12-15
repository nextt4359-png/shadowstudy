import React, { useEffect, useRef, useState } from 'react';
import {
  Crown,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { type VideoComment } from '../types/portal';
import { auth } from '../lib/firebase';
import {
  deleteVideoComment,
  postVideoComment,
  subscribeVideoComments,
} from '../lib/portalStore';

interface VideoCommentsPanelProps {
  open: boolean;
  videoKey: string;
  videoTitle: string;
  defaultAuthorName?: string;
  isAdmin?: boolean;
  accent?: 'emerald' | 'amber';
  onCountChange?: (count: number) => void;
  onClose: () => void;
}

const COMMENT_NAME_STORAGE_KEY = 'shadow_study_comment_name_v1';

function readInitialAuthorName(fallback?: string): string {
  const fromProp = String(fallback || '').trim();
  if (fromProp) return fromProp.slice(0, 80);
  try {
    const saved = localStorage.getItem(COMMENT_NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 80);
    const ntName = sessionStorage.getItem('shadow_study_nt_student_name');
    if (ntName && ntName.trim()) return ntName.trim().slice(0, 80);
  } catch {
    // ignore storage access errors
  }
  return '';
}

function formatCommentTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

export const VideoCommentsPanel: React.FC<VideoCommentsPanelProps> = ({
  open,
  videoKey,
  videoTitle,
  defaultAuthorName,
  isAdmin = false,
  accent = 'emerald',
  onCountChange,
  onClose,
}) => {
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [authorName, setAuthorName] = useState(() => readInitialAuthorName(defaultAuthorName));
  const [commentText, setCommentText] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(() => auth.currentUser);
  const [postAsOwner, setPostAsOwner] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const isGoogleAdmin =
    Boolean(authUser?.email) &&
    authUser?.email?.trim().toLowerCase() === 'nextt4359@gmail.com';

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setAuthUser(u);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authorName && defaultAuthorName && defaultAuthorName.trim()) {
      setAuthorName(defaultAuthorName.trim().slice(0, 80));
    }
  }, [defaultAuthorName, authorName]);

  useEffect(() => {
    if (!videoKey) {
      setComments([]);
      setLoading(false);
      onCountChange?.(0);
      return;
    }
    setLoading(true);
    setLoadError('');
    const unsub = subscribeVideoComments(
      videoKey,
      (list) => {
        setComments(list);
        setLoading(false);
        onCountChange?.(list.length);
      },
      (err) => {
        setLoadError(err.message || 'Could not load comments.');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [videoKey, onCountChange]);

  useEffect(() => {
    if (open) {
      setPostError('');
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (posting || !videoKey) return;
    setPostError('');

    const useOwnerRole = Boolean(isAdmin && isGoogleAdmin && postAsOwner);
    const cleanName = useOwnerRole ? 'OWNER' : authorName.trim();
    if (!useOwnerRole && !cleanName) {
      setPostError('Please enter your name first.');
      nameInputRef.current?.focus();
      return;
    }

    const cleanText = commentText.trim();
    if (!cleanText) {
      textInputRef.current?.focus();
      return;
    }

    if (!useOwnerRole) {
      try {
        localStorage.setItem(COMMENT_NAME_STORAGE_KEY, cleanName);
      } catch {
        // ignore storage errors
      }
    }

    setPosting(true);
    try {
      await postVideoComment({
        videoKey,
        videoTitle,
        authorName: cleanName,
        authorRole: useOwnerRole ? 'owner' : 'student',
        text: cleanText,
      });
      setCommentText('');
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Failed to post comment.');
    } finally {
      setPosting(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!isAdmin || !isGoogleAdmin || deletingId) return;
    setDeletingId(commentId);
    try {
      await deleteVideoComment(commentId);
    } catch {
      setPostError('Sign in to Google Admin inside Admin Panel to delete comments.');
    } finally {
      setDeletingId(null);
    }
  };

  const isEmerald = accent === 'emerald';
  const accentBtnClass = isEmerald
    ? 'bg-[#10b981] hover:bg-[#34d399] text-zinc-950'
    : 'bg-amber-500 hover:bg-amber-400 text-zinc-950';
  const accentBadgeClass = isEmerald
    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
    : 'bg-amber-500/20 text-amber-300 border-amber-400/30';
  const accentFocusClass = isEmerald
    ? 'focus:border-emerald-400/70'
    : 'focus:border-amber-400/70';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, x: 28 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 28 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="absolute inset-y-0 right-0 z-40 w-full sm:w-[370px] bg-[#0b1016]/95 backdrop-blur-xl border-l border-white/15 shadow-2xl flex flex-col text-white select-text"
          role="region"
          aria-label="Video Comments"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 bg-black/35">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquare className={`w-4 h-4 shrink-0 ${isEmerald ? 'text-emerald-400' : 'text-amber-400'}`} />
              <h4 className="text-sm font-bold text-white truncate">Comments</h4>
              <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${accentBadgeClass}`}>
                {comments.length}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close comments"
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-zinc-200 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Public Comments Feed */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5">
            {loading ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 py-10 text-zinc-400">
                <Loader2 className={`w-6 h-6 animate-spin ${isEmerald ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span className="text-xs">Loading comments...</span>
              </div>
            ) : loadError ? (
              <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 p-3 text-xs text-rose-200">
                {loadError}
              </div>
            ) : comments.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 text-zinc-400">
                <MessageSquare className="w-8 h-8 mb-2 opacity-45" />
                <p className="text-xs font-medium text-zinc-300">No comments yet</p>
                <p className="text-[11px] text-zinc-400 mt-1">
                  Comment below — visible to all students watching this video.
                </p>
              </div>
            ) : (
              comments.map((c) => {
                const isOwnerMsg = c.authorRole === 'owner';
                return (
                  <div
                    key={c.id}
                    className={`rounded-xl px-3 py-2.5 border transition-colors ${
                      isOwnerMsg
                        ? 'bg-emerald-950/50 border-emerald-400/45 shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                        : 'bg-white/[0.05] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isOwnerMsg ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500 text-zinc-950 text-[10px] font-extrabold tracking-wider uppercase shadow-[0_0_10px_rgba(16,185,129,0.65)]">
                            <Crown className="w-3 h-3" />
                            OWNER
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-white truncate">
                            <UserRound className="w-3 h-3 text-zinc-400 shrink-0" />
                            <span className="truncate">{c.authorName}</span>
                          </span>
                        )}
                        <span className="text-[10px] text-zinc-400 shrink-0">
                          {formatCommentTime(c.createdAtMs)}
                        </span>
                      </div>

                      {isAdmin && isGoogleAdmin && (
                        <button
                          type="button"
                          disabled={deletingId === c.id}
                          onClick={() => void handleDelete(c.id)}
                          title="Delete comment"
                          aria-label="Delete comment"
                          className="w-6 h-6 rounded-md hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {deletingId === c.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-100 leading-relaxed whitespace-pre-wrap break-words">
                      {c.text}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {/* Comment Composer */}
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="p-3 border-t border-white/10 bg-black/50 space-y-2 shrink-0"
          >
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <UserRound className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={nameInputRef}
                  type="text"
                  maxLength={80}
                  value={isAdmin && isGoogleAdmin && postAsOwner ? 'OWNER' : authorName}
                  disabled={isAdmin && isGoogleAdmin && postAsOwner}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Your name..."
                  className={`w-full h-8 pl-8 pr-2.5 rounded-lg bg-white/[0.07] border border-white/15 text-xs text-white placeholder:text-zinc-400 outline-none ${accentFocusClass} disabled:opacity-60`}
                />
              </div>
              {isAdmin && isGoogleAdmin && (
                <button
                  type="button"
                  onClick={() => setPostAsOwner((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer shrink-0 ${
                    postAsOwner
                      ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                      : 'bg-white/[0.06] text-zinc-300 border-white/15 hover:bg-white/10'
                  }`}
                >
                  OWNER
                </button>
              )}
            </div>

            {postError && (
              <p className="text-[11px] text-rose-300 px-0.5">{postError}</p>
            )}

            <div className="flex items-center gap-2">
              <input
                ref={textInputRef}
                type="text"
                maxLength={1000}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Write a comment (visible to all)..."
                className={`flex-1 h-9 px-3 rounded-lg bg-white/[0.08] border border-white/15 text-xs text-white placeholder:text-zinc-400 outline-none ${accentFocusClass}`}
              />
              <button
                type="submit"
                disabled={posting || !commentText.trim()}
                aria-label="Send comment"
                className={`h-9 px-3.5 rounded-lg font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer shrink-0 transition-colors ${accentBtnClass}`}
              >
                {posting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send</span>
              </button>
            </div>
          </form>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
