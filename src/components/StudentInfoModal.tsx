import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, GraduationCap, User, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AppThumbnail } from '../lib/defaultIcons';
import { normalizeExternalUrl, type PortalApp } from '../types/portal';

interface StudentInfoModalProps {
  app: PortalApp | null;
  onClose: () => void;
}

const STUDENT_STORAGE_KEY = 'portal_student_profile_v1';
const QUICK_CLASSES = ['9th', '10th', '11th', '12th', 'Dropper'];
const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const StudentInfoModal: React.FC<StudentInfoModalProps> = ({ app, onClose }) => {
  const [studentName, setStudentName] = useState('');
  const [studentClass, setStudentClass] = useState('');
  const [error, setError] = useState('');
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (app) {
      setError('');
      try {
        const saved = localStorage.getItem(STUDENT_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as { name?: string; studentClass?: string };
          setStudentName(parsed.name || '');
          setStudentClass(parsed.studentClass || '');
        }
      } catch {
        // ignore storage errors
      }
      setTimeout(() => nameInputRef.current?.focus(), 90);
    }
  }, [app]);

  const targetUrl = app ? normalizeExternalUrl(app.url) : '';

  const handleOpenClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const trimmedName = studentName.trim();
    const trimmedClass = studentClass.trim();

    if (!trimmedName || !trimmedClass) {
      e.preventDefault();
      setError('कृपया अपना नाम और Class दोनों भरें');
      return;
    }

    try {
      localStorage.setItem(
        STUDENT_STORAGE_KEY,
        JSON.stringify({ name: trimmedName, studentClass: trimmedClass })
      );
    } catch {
      // ignore storage errors
    }

    // Close modal smoothly after native link launch
    setTimeout(() => onClose(), 120);
  };

  return (
    <AnimatePresence>
      {app && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label={`Open ${app.name}`}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.93, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.26, ease: EASE_SMOOTH }}
            className="w-full max-w-sm rounded-2xl bg-[#111115] border border-amber-500/25 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header with selected App Logo */}
            <div className="flex items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl border border-amber-500/60 bg-[#09090b] overflow-hidden shrink-0 shadow-[0_0_16px_rgba(234,179,8,0.14)]">
                  <AppThumbnail src={app.thumbnail} alt={app.name} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-white truncate">{app.name}</h2>
                  <p className="text-xs text-zinc-400">लिंक खोलने से पहले अपनी जानकारी भरें</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/5 transition-colors shrink-0 cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Student Name */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 mb-1.5">
                  <User className="w-3.5 h-3.5 text-amber-400" />
                  आपका नाम (Name)
                </label>
                <input
                  ref={nameInputRef}
                  type="text"
                  value={studentName}
                  onChange={(e) => {
                    setError('');
                    setStudentName(e.target.value);
                  }}
                  placeholder="Enter your name"
                  className="w-full h-11 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3.5 text-sm text-white placeholder:text-zinc-500"
                />
              </div>

              {/* Student Class */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 mb-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-amber-400" />
                  CLASS
                </label>
                <input
                  type="text"
                  value={studentClass}
                  onChange={(e) => {
                    setError('');
                    setStudentClass(e.target.value);
                  }}
                  placeholder="e.g. 10th, 12th, NEET, JEE"
                  className="w-full h-11 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3.5 text-sm text-white placeholder:text-zinc-500"
                />

                {/* Quick class chips as interactive buttons */}
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {QUICK_CLASSES.map((cls) => (
                    <button
                      key={cls}
                      type="button"
                      onClick={() => {
                        setError('');
                        setStudentClass(cls);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        studentClass === cls
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 border border-white/[0.06]'
                      }`}
                    >
                      {cls}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-xs text-rose-400 font-medium text-center"
                >
                  {error}
                </motion.p>
              )}

              <motion.a
                href={targetUrl || '#'}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleOpenClick}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.97 }}
                className="w-full h-11 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Open {app.name}</span>
                <ArrowRight className="w-4 h-4" />
              </motion.a>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
