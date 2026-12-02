import React, { useEffect, useState } from 'react';
import { Check, Copy, Clock, AlertTriangle, Link2 } from 'lucide-react';
import type { ChapterEntry } from '../types/video';
import { formatTimecodeHMS } from '../utils/timecode';
import {
  buildYouTubeShareUrl,
  parseStartTimeInput,
  type BuildYouTubeShareUrlResult,
} from '../utils/youtubeShareLink';
import { useI18n } from '../i18n';

interface YouTubeShareLinkPanelProps {
  videoId: string;
  /** Default value for description auto-import toggle (e.g. synced with top form checkbox). */
  defaultAutoImport?: boolean;
  /** Optional current playback time in seconds (edit mode only). */
  currentTimeSec?: number;
  /** Optional current chapter entries (edit mode only). */
  entries?: readonly ChapterEntry[];
  /** Compact variant used inside the top-page YouTube URL card. */
  compact?: boolean;
}

export const YouTubeShareLinkPanel: React.FC<YouTubeShareLinkPanelProps> = ({
  videoId,
  defaultAutoImport = true,
  currentTimeSec,
  entries,
  compact = false,
}) => {
  const { locale, localeMeta, t, tp, formatNumber } = useI18n();

  const hasEntries = Boolean(entries && entries.length > 0);
  const canUseCurrentTime = typeof currentTimeSec === 'number' && Number.isFinite(currentTimeSec);

  const [lockLocale, setLockLocale] = useState(false);
  const [autoImport, setAutoImport] = useState(defaultAutoImport);
  const [startTimeText, setStartTimeText] = useState('');
  const [includeChapters, setIncludeChapters] = useState(false);
  const [shareResult, setShareResult] = useState<BuildYouTubeShareUrlResult | null>(null);
  const [copied, setCopied] = useState(false);

  const trimmedStart = startTimeText.trim();
  const parsedStartSec = trimmedStart.length > 0 ? parseStartTimeInput(trimmedStart) : null;
  const isStartTimeInvalid = trimmedStart.length > 0 && parsedStartSec === null;

  useEffect(() => {
    let cancelled = false;
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://youtube-video-chapter-marker.vercel.app';

    void buildYouTubeShareUrl({
      origin,
      locale,
      lockLocale,
      videoId,
      autoImportChapters: autoImport,
      startSec: parsedStartSec,
      includeChapters: includeChapters && hasEntries,
      entries,
    }).then((result) => {
      if (!cancelled) {
        setShareResult(result);
        setCopied(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [videoId, locale, lockLocale, autoImport, parsedStartSec, includeChapters, hasEntries, entries]);

  const handleCopy = async () => {
    if (!shareResult || shareResult.isOverLimit) return;
    try {
      await navigator.clipboard.writeText(shareResult.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = shareResult.url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  };

  const handleUseCurrentTime = () => {
    if (!canUseCurrentTime) return;
    const sec = Math.max(0, Math.floor(currentTimeSec!));
    setStartTimeText(formatTimecodeHMS(sec));
  };

  return (
    <div className={compact ? 'space-y-3.5' : 'space-y-4'}>
      {!compact && (
        <p className="text-xs text-[#94A0B2] leading-relaxed">
          {t('youtubeShare.panelDesc')}
        </p>
      )}

      {/* Generated URL preview + one-click Copy */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <label
            htmlFor={compact ? 'yt-share-url-compact' : 'yt-share-url-modal'}
            className="font-medium text-[#CBD5E1] inline-flex items-center gap-1.5"
          >
            <Link2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>{t('youtubeShare.generatedUrlLabel')}</span>
          </label>
          {shareResult && (
            <span
              dir="ltr"
              className={`font-mono-tabular text-[11px] ${
                shareResult.isOverLimit
                  ? 'text-red-400'
                  : shareResult.isLongUrl
                    ? 'text-amber-400'
                    : 'text-[#7D899B]'
              }`}
            >
              {t('youtubeShare.charCount', { count: formatNumber(shareResult.length) })}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id={compact ? 'yt-share-url-compact' : 'yt-share-url-modal'}
            type="text"
            readOnly
            dir="ltr"
            value={shareResult?.url ?? ''}
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 min-w-0 px-3 py-2 text-xs bg-[#0D0F12] border border-[#2C3340] focus:border-sky-400/70 rounded-md text-[#E2E8F0] focus:outline-none font-mono-tabular"
          />
          <button
            type="button"
            onClick={handleCopy}
            disabled={!shareResult || shareResult.isOverLimit}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0D0F12] bg-amber-400 hover:bg-amber-300 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                {t('youtubeShare.copiedButton')}
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                {t('youtubeShare.copyButton')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Options */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        {/* Language lock */}
        <label className="flex items-start gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lockLocale}
            onChange={(e) => setLockLocale(e.target.checked)}
            className="mt-0.5 accent-amber-400 shrink-0"
          />
          <span className="leading-snug">
            {t('youtubeShare.lockLocaleLabel', { language: localeMeta.nativeLabel })}
          </span>
        </label>

        {/* Description auto-import toggle */}
        <label
          className={`flex items-start gap-2 text-xs select-none ${
            includeChapters && hasEntries
              ? 'text-[#647082] cursor-not-allowed'
              : 'text-[#CBD5E1] cursor-pointer'
          }`}
        >
          <input
            type="checkbox"
            checked={autoImport}
            disabled={includeChapters && hasEntries}
            onChange={(e) => setAutoImport(e.target.checked)}
            className="mt-0.5 accent-amber-400 shrink-0"
          />
          <span className="leading-snug">{t('youtubeShare.autoImportOptionLabel')}</span>
        </label>
      </div>

      {/* Optional start time */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <label
          htmlFor={compact ? 'yt-share-start-compact' : 'yt-share-start-modal'}
          className="text-xs text-[#94A0B2] whitespace-nowrap"
        >
          {t('youtubeShare.startTimeLabel')}
        </label>
        <input
          id={compact ? 'yt-share-start-compact' : 'yt-share-start-modal'}
          type="text"
          dir="ltr"
          value={startTimeText}
          onChange={(e) => setStartTimeText(e.target.value)}
          placeholder={t('youtubeShare.startTimePlaceholder')}
          className="w-28 px-2.5 py-1.5 text-xs bg-[#0D0F12] border border-[#2C3340] focus:border-amber-400/70 rounded-md text-[#F8FAFC] placeholder:text-[#566071] focus:outline-none font-mono-tabular"
        />
        {canUseCurrentTime && (
          <button
            type="button"
            onClick={handleUseCurrentTime}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] bg-[#1A1F28] hover:bg-[#222834] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              {t('youtubeShare.useCurrentTimeButton', {
                timecode: formatTimecodeHMS(Math.max(0, Math.floor(currentTimeSec!))),
              })}
            </span>
          </button>
        )}
        {trimmedStart.length > 0 && (
          <button
            type="button"
            onClick={() => setStartTimeText('')}
            className="text-xs text-[#7D899B] hover:text-[#CBD5E1] underline underline-offset-2 cursor-pointer"
          >
            {t('youtubeShare.clearStartTime')}
          </button>
        )}
        {isStartTimeInvalid && (
          <span className="text-[11px] text-amber-400">
            {t('youtubeShare.startTimeInvalid')}
          </span>
        )}
      </div>

      {/* Embed current editing chapters (edit mode only) */}
      {entries !== undefined && (
        <div className="pt-2.5 border-t border-[#222731] space-y-2">
          <label
            className={`flex items-start gap-2 text-xs select-none ${
              hasEntries ? 'text-[#E2E8F0] cursor-pointer' : 'text-[#647082] cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              checked={includeChapters && hasEntries}
              disabled={!hasEntries}
              onChange={(e) => setIncludeChapters(e.target.checked)}
              className="mt-0.5 accent-amber-400 shrink-0"
            />
            <span className="leading-snug">
              {hasEntries
                ? tp('youtubeShare.includeChaptersLabel', entries.length)
                : t('youtubeShare.includeChaptersEmpty')}
            </span>
          </label>
          {includeChapters && hasEntries && (
            <p className="text-[11px] text-[#7D899B] ps-5 leading-relaxed">
              {t('youtubeShare.includeChaptersPrivacyNote')}
            </p>
          )}
        </div>
      )}

      {/* Warnings for long or over-limit URLs */}
      {shareResult?.isOverLimit && (
        <div className="flex items-start gap-2 p-2.5 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-red-200">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{t('youtubeShare.urlOverLimitError')}</span>
        </div>
      )}
      {shareResult && !shareResult.isOverLimit && shareResult.isLongUrl && (
        <div className="flex items-start gap-2 p-2.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{t('youtubeShare.urlLongWarning')}</span>
        </div>
      )}
    </div>
  );
};
