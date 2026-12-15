import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  ImagePlus,
  Loader2,
  LogIn,
  MessageCircle,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { type ShadowChatMessage } from '../types/portal';
import { AppThumbnail } from '../lib/defaultIcons';
import { auth, googleProvider } from '../lib/firebase';
import { readAndCompressImage } from '../lib/imageUpload';
import {
  deleteAllShadowChatMessages,
  deleteShadowChatMessage,
  sendShadowChatMessage,
  subscribeShadowChatMessages,
} from '../lib/portalStore';
import { AdminPasswordModal } from './AdminPasswordModal';

interface ShadowChatViewProps {
  appTitle: string;
  appLogoUrl: string;
  userName: string;
  isAdminSession: boolean;
  onUnlockPin: (pin: string) => void;
  onOpenFullAdmin: () => void;
  onChangeUserName: (nextName: string) => void;
  onBack: () => void;
}

const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

function formatChatTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

export const ShadowChatView: React.FC<ShadowChatViewProps> = ({
  appTitle,
  appLogoUrl,
  userName,
  isAdminSession,
  onUnlockPin,
  onOpenFullAdmin,
  onChangeUserName,
  onBack,
}) => {
  const [messages, setMessages] = useState<ShadowChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [chatError, setChatError] = useState('');

  const [textInput, setTextInput] = useState('');
  const [pendingImageUrl, setPendingImageUrl] = useState('');
  const [processingImage, setProcessingImage] = useState(false);
  const [sending, setSending] = useState(false);

  // Owner mode & double-tap admin unlock state
  const [ownerMode, setOwnerMode] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [ownerAdminOpen, setOwnerAdminOpen] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(() => auth.currentUser);
  const [authBusy, setAuthBusy] = useState(false);
  const [adminNotice, setAdminNotice] = useState('');

  // Image lightbox & quick name edit modal
  const [previewImageUrl, setPreviewImageUrl] = useState('');
  const [editNameOpen, setEditNameOpen] = useState(false);
  const [draftName, setDraftName] = useState(userName);

  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const isGoogleOwner =
    Boolean(authUser?.email) &&
    authUser?.email?.trim().toLowerCase() === 'nextt4359@gmail.com';

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 3000);
  };

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setAuthUser(u);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    setLoadingMessages(true);
    setChatError('');
    const unsub = subscribeShadowChatMessages(
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        setChatError(err.message || 'Could not load messages.');
        setLoadingMessages(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    setDraftName(userName);
  }, [userName]);

  // 2-tap trigger on top-right logo to open Admin Panel & activate Owner mode
  const handleLogoDoubleTap = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current > 900) {
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    lastTapAtRef.current = now;

    if (tapCountRef.current >= 2) {
      tapCountRef.current = 0;
      lastTapAtRef.current = 0;
      setAdminNotice('');
      if (isAdminSession || isGoogleOwner) {
        setOwnerMode(true);
        setOwnerAdminOpen(true);
      } else {
        setPinModalOpen(true);
      }
    }
  };

  const handleConnectGoogleOwner = async (): Promise<boolean> => {
    setAuthBusy(true);
    setAdminNotice('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const email = (cred.user?.email || '').trim().toLowerCase();
      if (email !== 'nextt4359@gmail.com') {
        setAdminNotice('Signed-in Google account is not the configured Owner account.');
        return false;
      }
      setOwnerMode(true);
      showToast('Owner Google verification active!');
      return true;
    } catch (err) {
      setAdminNotice(err instanceof Error ? err.message : 'Google sign-in cancelled or failed.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessingImage(true);
    try {
      const compressed = await readAndCompressImage(file, 720);
      setPendingImageUrl(compressed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setProcessingImage(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = textInput.trim();
    if (!cleanText && !pendingImageUrl) return;
    if (sending) return;

    const sendAsOwner = ownerMode && (isAdminSession || isGoogleOwner);
    if (sendAsOwner && !isGoogleOwner) {
      const ok = await handleConnectGoogleOwner();
      if (!ok) {
        setOwnerAdminOpen(true);
        return;
      }
    }

    setSending(true);
    try {
      await sendShadowChatMessage({
        senderName: sendAsOwner ? 'OWNER' : userName || 'Student',
        senderRole: sendAsOwner ? 'owner' : 'user',
        text: cleanText,
        imageUrl: pendingImageUrl || undefined,
      });
      setTextInput('');
      setPendingImageUrl('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      if (/permission/i.test(msg) && sendAsOwner) {
        setOwnerAdminOpen(true);
        setAdminNotice('Sign in with Google Owner account once to send glowing OWNER messages.');
      } else {
        showToast('Could not send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleDeleteAllMessages = async () => {
    if (deletingAll) return;
    if (!isGoogleOwner) {
      const ok = await handleConnectGoogleOwner();
      if (!ok) return;
    }
    setDeletingAll(true);
    setAdminNotice('');
    try {
      const removed = await deleteAllShadowChatMessages();
      showToast(
        removed > 0
          ? `Deleted all ${removed} message${removed > 1 ? 's' : ''} in one step.`
          : 'Chat is already empty.'
      );
      setOwnerAdminOpen(false);
    } catch (err) {
      setAdminNotice(
        err instanceof Error ? err.message : 'Could not delete messages. Verify Google Owner login.'
      );
    } finally {
      setDeletingAll(false);
    }
  };

  const handleDeleteSingle = async (msgId: string) => {
    if (!isGoogleOwner) {
      const ok = await handleConnectGoogleOwner();
      if (!ok) return;
    }
    setDeletingId(msgId);
    try {
      await deleteShadowChatMessage(msgId);
    } catch {
      showToast('Could not delete message.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="min-h-[100dvh] h-[100dvh] flex flex-col bg-gradient-to-br from-sky-200 via-sky-300 to-cyan-200 text-slate-950 relative overflow-hidden">
      {/* Soft luminous sky-blue glow accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 45% at 15% 0%, rgba(255,255,255,0.55), transparent 65%), radial-gradient(ellipse 70% 50% at 90% 100%, rgba(14,165,233,0.35), transparent 70%)',
        }}
      />

      {/* Sticky Top Sky-Blue Header with Right-Corner App Logo + SHADOW OWNER */}
      <header className="relative z-20 shrink-0 border-b border-sky-400/60 bg-gradient-to-r from-sky-500/95 via-sky-400/95 to-cyan-500/95 backdrop-blur-xl shadow-[0_6px_24px_rgba(14,165,233,0.28)]">
        <div className="max-w-4xl mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2.5">
          {/* Left: Back & User Chip */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/85 hover:bg-white text-sky-950 border border-white shadow-sm text-xs font-extrabold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 text-sky-600" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={() => setEditNameOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-950/15 hover:bg-sky-950/25 border border-white/40 text-xs font-bold text-slate-950 truncate max-w-[145px] sm:max-w-[220px] cursor-pointer"
              title="Tap to change your display name"
            >
              {ownerMode ? (
                <Crown className="w-3.5 h-3.5 text-amber-200 shrink-0 drop-shadow-[0_0_6px_rgba(253,224,71,0.9)]" />
              ) : (
                <UserRound className="w-3.5 h-3.5 text-slate-900 shrink-0" />
              )}
              <span className="truncate">
                {ownerMode ? 'OWNER MODE' : userName || 'Student'}
              </span>
            </button>
          </div>

          {/* Top-Right Corner: SHADOW OWNER beside App Logo (2-tap logo opens Admin Panel) */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="text-right leading-tight">
              <span className="block text-xs sm:text-sm font-black tracking-wide text-white drop-shadow-[0_2px_6px_rgba(3,105,161,0.55)]">
                SHADOW OWNER
              </span>
              <span className="block text-[10px] font-bold text-sky-50/90">
                {messages.length} {messages.length === 1 ? 'Message' : 'Messages'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleLogoDoubleTap}
              aria-label={`${appTitle} Logo`}
              title={appTitle}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl p-[2px] bg-gradient-to-br from-white via-amber-200 to-sky-100 shadow-[0_4px_18px_rgba(255,255,255,0.55)] cursor-pointer active:scale-95 transition-transform select-none shrink-0"
            >
              <div className="w-full h-full rounded-[14px] overflow-hidden bg-slate-950">
                <AppThumbnail src={appLogoUrl} alt={appTitle} className="w-full h-full object-cover" />
              </div>
            </button>
          </div>
        </div>
      </header>

      {/* Main Sky-Blue Chat Messages Area */}
      <main className="relative z-10 flex-1 overflow-y-auto px-3 sm:px-5 py-4">
        <div className="max-w-3xl mx-auto space-y-3.5 pb-4">
          {/* App Title Welcome Strip */}
          <div className="rounded-2xl bg-white/55 backdrop-blur-md border border-white/75 px-4 py-2.5 flex items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-sky-500 text-white flex items-center justify-center shrink-0 shadow">
                <MessageCircle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-extrabold text-slate-950 truncate">
                  {appTitle} · Public Community Chat
                </p>
                <p className="text-[11px] font-semibold text-sky-900/80 truncate">
                  Everyone can see all messages and share problems or images here
                </p>
              </div>
            </div>

            {ownerMode && (
              <button
                type="button"
                onClick={() => setOwnerAdminOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 text-amber-300 text-[11px] font-extrabold shadow-[0_0_16px_rgba(250,204,21,0.45)] cursor-pointer shrink-0"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>Admin</span>
              </button>
            )}
          </div>

          {chatError && (
            <div className="rounded-2xl bg-rose-100 border border-rose-300 px-4 py-3 text-xs font-bold text-rose-900">
              {chatError}
            </div>
          )}

          {loadingMessages ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-sky-950">
              <Loader2 className="w-7 h-7 animate-spin text-sky-700" />
              <p className="text-xs font-bold">Loading all messages...</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="rounded-2xl bg-white/70 backdrop-blur-md border border-white/80 p-10 text-center space-y-2 shadow-sm">
              <MessageCircle className="w-8 h-8 text-sky-600 mx-auto" />
              <p className="text-sm font-extrabold text-slate-950">No messages yet</p>
              <p className="text-xs font-semibold text-slate-700">
                Send a message or image below to start the conversation!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((msg) => {
                const isOwnerMsg = msg.senderRole === 'owner';
                const timeStr = formatChatTime(msg.createdAtMs);

                if (isOwnerMsg) {
                  return (
                    <motion.div
                      key={msg.id}
                      initial={{ opacity: 0, y: 10, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.22, ease: EASE_SMOOTH }}
                      className="flex flex-col items-start"
                    >
                      <div className="w-full max-w-[92%] sm:max-w-[82%] rounded-2xl p-3.5 sm:p-4 bg-gradient-to-br from-slate-950 via-sky-950 to-indigo-950 border-2 border-amber-300/90 shadow-[0_0_26px_rgba(250,204,21,0.6),0_0_46px_rgba(56,189,248,0.5)] relative">
                        {/* Bold glowing OWNER header above message */}
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 text-slate-950 text-xs font-black tracking-widest uppercase shadow-[0_0_16px_rgba(253,224,71,0.9)]">
                            <Crown className="w-3.5 h-3.5" />
                            <span>OWNER</span>
                            <Sparkles className="w-3 h-3" />
                          </span>

                          <div className="flex items-center gap-2">
                            {timeStr && (
                              <span className="text-[10px] font-bold text-sky-200/80">
                                {timeStr}
                              </span>
                            )}
                            {ownerMode && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteSingle(msg.id)}
                                disabled={deletingId === msg.id}
                                className="text-rose-300 hover:text-rose-200 p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                                title="Delete message"
                                aria-label="Delete message"
                              >
                                {deletingId === msg.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {msg.imageUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewImageUrl(msg.imageUrl || '')}
                            className="block w-full max-w-xs rounded-xl overflow-hidden border border-amber-300/60 shadow-[0_0_16px_rgba(250,204,21,0.35)] mb-2 cursor-zoom-in"
                          >
                            <img
                              src={msg.imageUrl}
                              alt="Owner attachment"
                              className="w-full max-h-64 object-cover"
                            />
                          </button>
                        )}

                        {msg.text && (
                          <p className="text-sm sm:text-[15px] font-extrabold text-white whitespace-pre-wrap break-words leading-relaxed drop-shadow-[0_0_10px_rgba(255,255,255,0.45)]">
                            {msg.text}
                          </p>
                        )}
                      </div>
                    </motion.div>
                  );
                }

                // Normal visitor/user message: normal dark black bold text
                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: EASE_SMOOTH }}
                    className="flex flex-col items-start"
                  >
                    <div className="w-full max-w-[90%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 bg-white/92 backdrop-blur-sm border border-sky-400/65 shadow-[0_4px_14px_rgba(14,165,233,0.16)]">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-extrabold text-sky-900 truncate">
                          {msg.senderName}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {timeStr && (
                            <span className="text-[10px] font-semibold text-slate-500">
                              {timeStr}
                            </span>
                          )}
                          {ownerMode && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteSingle(msg.id)}
                              disabled={deletingId === msg.id}
                              className="text-rose-500 hover:text-rose-700 p-0.5 rounded hover:bg-rose-50 cursor-pointer"
                              title="Delete message"
                              aria-label="Delete message"
                            >
                              {deletingId === msg.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {msg.imageUrl && (
                        <button
                          type="button"
                          onClick={() => setPreviewImageUrl(msg.imageUrl || '')}
                          className="block w-full max-w-xs rounded-xl overflow-hidden border border-sky-300 mb-2 cursor-zoom-in"
                        >
                          <img
                            src={msg.imageUrl}
                            alt={`Shared by ${msg.senderName}`}
                            className="w-full max-h-64 object-cover"
                          />
                        </button>
                      )}

                      {msg.text && (
                        <p className="text-sm sm:text-[15px] font-bold text-black whitespace-pre-wrap break-words leading-relaxed">
                          {msg.text}
                        </p>
                      )}
                    </div>
                  </motion.div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </main>

      {/* Bottom Sky-Blue Message + Image Composer */}
      <footer className="relative z-20 shrink-0 border-t border-sky-400/65 bg-sky-100/90 backdrop-blur-xl px-3 sm:px-5 py-3 shadow-[0_-6px_24px_rgba(14,165,233,0.18)]">
        <form onSubmit={handleSendMessage} className="max-w-3xl mx-auto space-y-2.5">
          {pendingImageUrl && (
            <div className="flex items-center gap-3 p-2 rounded-xl bg-white border border-sky-400/60 shadow-sm w-fit max-w-full">
              <img
                src={pendingImageUrl}
                alt="Selected preview"
                className="w-14 h-14 rounded-lg object-cover border border-sky-200"
              />
              <div className="min-w-0 pr-1">
                <p className="text-xs font-extrabold text-slate-900">Image ready to send</p>
                <p className="text-[11px] font-semibold text-sky-700">Add caption or tap Send</p>
              </div>
              <button
                type="button"
                onClick={() => setPendingImageUrl('')}
                className="w-7 h-7 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 flex items-center justify-center cursor-pointer"
                aria-label="Remove image"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePickImage}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={processingImage || sending}
              title="Send Image"
              aria-label="Send Image"
              className="w-11 h-11 rounded-xl bg-white hover:bg-sky-50 border border-sky-400/70 text-sky-700 flex items-center justify-center shadow-sm cursor-pointer shrink-0 disabled:opacity-50"
            >
              {processingImage ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <ImagePlus className="w-5 h-5" />
              )}
            </button>

            <input
              type="text"
              maxLength={2000}
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                ownerMode
                  ? 'Type as OWNER (bold with glow)...'
                  : 'Type your problem or message...'
              }
              className={`flex-1 h-11 rounded-xl px-4 text-sm font-bold focus:outline-none transition-all ${
                ownerMode
                  ? 'bg-slate-950 text-white border-2 border-amber-300 shadow-[0_0_16px_rgba(250,204,21,0.45)] placeholder:text-amber-200/60'
                  : 'bg-white text-black border border-sky-400/70 focus:border-sky-600 focus:ring-2 focus:ring-sky-400/35 placeholder:text-slate-500 placeholder:font-semibold'
              }`}
            />

            <button
              type="submit"
              disabled={sending || (!textInput.trim() && !pendingImageUrl)}
              className={`h-11 px-4 rounded-xl font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-md transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                ownerMode
                  ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 text-slate-950 shadow-[0_0_20px_rgba(250,204,21,0.65)]'
                  : 'bg-gradient-to-r from-sky-600 to-cyan-600 hover:from-sky-500 hover:to-cyan-500 text-white'
              }`}
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </form>
      </footer>

      {/* Image Lightbox Preview */}
      <AnimatePresence>
        {previewImageUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPreviewImageUrl('')}
            className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setPreviewImageUrl('')}
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              aria-label="Close image preview"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={previewImageUrl}
              alt="Full view"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[86dvh] rounded-2xl border border-sky-300/40 shadow-2xl object-contain"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Change Name Modal */}
      <AnimatePresence>
        {editNameOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setEditNameOpen(false)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = draftName.trim();
                if (!cleaned) return;
                onChangeUserName(cleaned);
                setEditNameOpen(false);
                showToast(`Name updated to ${cleaned}`);
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-gradient-to-b from-sky-100 to-white border-2 border-sky-400 p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-slate-950">Update Your Name</h3>
                <button
                  type="button"
                  onClick={() => setEditNameOpen(false)}
                  className="text-slate-600 hover:text-slate-950 p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                required
                maxLength={80}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Enter your name"
                className="w-full h-11 rounded-xl bg-white border border-sky-400 px-3.5 text-sm font-bold text-black focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
              <button
                type="submit"
                className="w-full h-10 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-extrabold cursor-pointer"
              >
                Save Name
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Owner Admin Panel Modal (Opened when Logo is tapped 2 times) */}
      <AnimatePresence>
        {ownerAdminOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setOwnerAdminOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.22, ease: EASE_SMOOTH }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl bg-[#0b1322] border border-sky-400/50 text-white shadow-[0_24px_70px_rgba(14,165,233,0.4)] overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-sky-400/20 flex items-center justify-between gap-3 bg-gradient-to-r from-sky-900/60 to-slate-900">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/50 flex items-center justify-center text-amber-300">
                    <Crown className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-white">SHADOW OWNER Panel</h2>
                    <p className="text-[11px] text-sky-200/80">
                      Owner messaging glow &amp; one-step message clear
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOwnerAdminOpen(false)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-sky-200 hover:text-white hover:bg-white/10 cursor-pointer"
                  aria-label="Close Owner Panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {adminNotice && (
                  <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200">
                    {adminNotice}
                  </div>
                )}

                {/* Google Owner Auth Status */}
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5 flex items-center justify-between gap-3">
                  {isGoogleOwner ? (
                    <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Google Owner Connected ({authUser?.email})</span>
                    </div>
                  ) : (
                    <>
                      <div className="text-xs text-amber-200 leading-snug">
                        Connect Google Owner once to send glowing OWNER messages &amp; delete messages.
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleConnectGoogleOwner()}
                        disabled={authBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer shrink-0 disabled:opacity-60"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        {authBusy ? 'Connecting...' : 'Connect'}
                      </button>
                    </>
                  )}
                </div>

                {/* Owner Mode Toggle */}
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-white">Send as OWNER (with Glow)</p>
                    <p className="text-[11px] text-zinc-400">
                      Shows bold OWNER above your message with a glowing border
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOwnerMode((v) => !v)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                      ownerMode
                        ? 'bg-amber-400 text-slate-950 shadow-[0_0_14px_rgba(250,204,21,0.5)]'
                        : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {ownerMode ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* One-Step Delete All Messages */}
                <button
                  type="button"
                  onClick={() => void handleDeleteAllMessages()}
                  disabled={deletingAll || messages.length === 0}
                  className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg cursor-pointer"
                >
                  {deletingAll ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Deleting All Messages...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      <span>Delete All Messages ({messages.length}) — One Step</span>
                    </>
                  )}
                </button>

                {/* Open Full Portal Admin Panel */}
                <button
                  type="button"
                  onClick={() => {
                    setOwnerAdminOpen(false);
                    onOpenFullAdmin();
                  }}
                  className="w-full h-10 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Settings className="w-4 h-4" />
                  <span>Open Full Website Admin Panel</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* PIN Modal if unlocked via 2-tap on logo */}
      <AdminPasswordModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onUnlock={(pin) => {
          onUnlockPin(pin);
          setPinModalOpen(false);
          setOwnerMode(true);
          setOwnerAdminOpen(true);
        }}
      />

      {/* Toast */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-950/90 border border-sky-300/60 text-xs font-bold text-white shadow-xl"
          >
            {toastMsg}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
