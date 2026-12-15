import React, { useEffect, useState } from 'react';
import { ArrowRight, Loader2, UserRound, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AppThumbnail } from '../lib/defaultIcons';
import { validateStudentEntryName } from '../types/portal';

const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface StudentNameEntryModalProps {
  open: boolean;
  appName: string;
  subtitle?: string;
  logoUrl?: string;
  initialName?: string;
  submitting?: boolean;
  onClose: () => void;
  onSubmitName: (cleanName: string) => void | Promise<void>;
}

export const StudentNameEntryModal: React.FC<StudentNameEntryModalProps> = ({
  open,
  appName,
  subtitle,
  logoUrl = '',
  initialName = '',
  submitting = false,
  onClose,
  onSubmitName,
}) => {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setName(initialName || '');
      setError('');
    }
  }, [open, initialName, appName]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const check = validateStudentEntryName(name);
    if (!check.valid) {
      setError(check.error || 'Please enter your real name (max 3 words).');
      return;
    }
    setError('');
    void onSubmitName(check.cleaned);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_SMOOTH }}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Enter ${appName}`}
        >
          <motion.form
            onSubmit={handleFormSubmit}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.24, ease: EASE_SMOOTH }}
            className="relative w-full max-w-sm rounded-2xl bg-[#071526] border border-sky-400/50 shadow-[0_24px_70px_rgba(14,165,233,0.28),0_0_32px_rgba(56,189,248,0.16)] overflow-hidden"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-28"
              style={{
                background:
                  'radial-gradient(ellipse 80% 90% at 50% 0%, rgba(56, 189, 248, 0.24) 0%, rgba(14, 165, 233, 0.06) 55%, transparent 100%)',
              }}
            />

            <div className="relative px-5 py-4 border-b border-sky-400/20 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {logoUrl ? (
                  <div className="w-10 h-10 rounded-xl overflow-hidden border border-sky-300/45 bg-[#040d18] shrink-0 shadow-[0_0_16px_rgba(56,189,248,0.25)]">
                    <AppThumbnail src={logoUrl} alt={appName} className="w-full h-full object-cover" />
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-sky-400/15 border border-sky-300/45 flex items-center justify-center text-sky-300 shrink-0 shadow-[0_0_16px_rgba(56,189,248,0.25)]">
                    <UserRound className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-sky-300 truncate">
                    {appName}
                  </span>
                  <h2 className="text-base font-bold text-white truncate">
                    Welcome, Student
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!submitting) onClose();
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-sky-200/70 hover:text-white hover:bg-sky-400/15 transition-colors cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative p-5 space-y-4">
              <p className="text-xs text-sky-100/80 leading-relaxed">
                {subtitle || `Enter your name below to open ${appName} batches, lectures, notes, and materials.`}
              </p>

              {error && (
                <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="student-entry-name-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-sky-300 mb-1.5"
                >
                  Your Name *
                </label>
                <input
                  id="student-entry-name-input"
                  type="text"
                  required
                  autoFocus
                  maxLength={40}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Your name (max 3 words, e.g. Rahul Sharma)"
                  className="w-full h-11 rounded-xl bg-[#040d18] border border-sky-400/40 focus:border-sky-300 focus:outline-none focus:ring-2 focus:ring-sky-400/30 px-3.5 text-sm text-white placeholder:text-sky-200/40"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 hover:from-sky-300 hover:to-cyan-200 disabled:opacity-60 text-slate-950 text-sm font-extrabold tracking-wide shadow-[0_8px_24px_rgba(56,189,248,0.3)] transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>ENTERING...</span>
                  </>
                ) : (
                  <>
                    <span>ENTER</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
