import React, { useRef, useState } from 'react';
import { Film, Upload, Sparkles, AlertCircle, Loader2, ArrowRight, Youtube, Download, ChevronDown, BookOpen, Link2 } from 'lucide-react';
import type { AnalysisProgress, AppMode, VideoMetadata } from '../types/video';
import { formatFileSize, formatTimecodeHMS } from '../utils/timecode';
import { extractYouTubeVideoId } from '../utils/youtube';
import { YouTubeShareLinkPanel } from './YouTubeShareLinkPanel';
import { useI18n } from '../i18n';

interface LoadingViewProps {
  mode: Extract<AppMode, 'select' | 'loading'>;
  onSelectFile: (file: File) => void;
  onLoadYouTubeUrl: (url: string, autoImportChapters: boolean) => void;
  isYouTubeLoading: boolean;
  onGenerateSample: () => void;
  sampleGenProgress: number | null;
  errorMessage: string | null;
  metadata: VideoMetadata | null;
  progress: AnalysisProgress;
  onSkipToEdit: () => void;
}

export const LoadingView: React.FC<LoadingViewProps> = ({
  mode,
  onSelectFile,
  onLoadYouTubeUrl,
  isYouTubeLoading,
  onGenerateSample,
  sampleGenProgress,
  errorMessage,
  metadata,
  progress,
  onSkipToEdit,
}) => {
  const { locale, t, tp, formatNumber } = useI18n();
  const helpPageHref = `/${locale}/help/`;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');
  const [autoImportChapters, setAutoImportChapters] = useState(true);
  const [isSharePanelOpen, setIsSharePanelOpen] = useState(false);
  const detectedYouTubeId = extractYouTubeVideoId(youtubeUrlInput);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    onSelectFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  if (mode === 'loading') {
    const remainingSec = Math.max(0, (3000 - progress.elapsedMs) / 1000);
    return (
      <div className="flex-1 flex items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-2xl bg-[#14171C] border border-[#262B34] rounded-xl p-8">
          <div className="flex items-start justify-between gap-4 pb-6 border-b border-[#262B34]">
            <div>
              <p className="text-xs text-amber-400 font-medium mb-1">{t('loading.stepLabel')}</p>
              <h1 className="text-xl font-semibold text-[#F3F5F8] tracking-tight">
                {t('loading.analyzingHeading')}
              </h1>
            </div>
            <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0 mt-1" />
          </div>

          <div className="py-6 space-y-6">
            {/* Step 2 Frame Correspondence List Progress */}
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-sm font-medium text-[#E2E8F0]">
                  {t('loading.frameMapBuilding')}
                </span>
                <span className="font-mono-tabular text-lg font-semibold text-amber-400">
                  {progress.frameIndexPercent}%
                </span>
              </div>
              <div className="h-2 w-full bg-[#1E232B] rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-[width] duration-150"
                  style={{ width: `${Math.max(4, progress.frameIndexPercent)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-[#94A0B2] font-mono-tabular">
                <span>
                  {tp('loading.analyzedFrames', progress.analyzedFrameCount, {
                    count: formatNumber(progress.analyzedFrameCount),
                  })}
                </span>
                <span>
                  {t('loading.analyzedRange', { timecode: formatTimecodeHMS(progress.analyzedMaxTimeSec) })}
                </span>
              </div>
            </div>

            {/* Extracted Metadata Preview */}
            {metadata && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-[#262B34]">
                <div>
                  <div className="text-xs text-[#647082] mb-1">{t('loading.metaFormatCodec')}</div>
                  <div className="text-sm font-medium text-[#F3F5F8] truncate" title={metadata.videoCodec}>
                    {metadata.containerFormat}
                  </div>
                  <div className="text-xs text-[#94A0B2] truncate">{metadata.videoCodec}</div>
                </div>
                <div>
                  <div className="text-xs text-[#647082] mb-1">{t('loading.metaFrameRate')}</div>
                  <div dir="ltr" className="text-sm font-mono-tabular font-medium text-[#F3F5F8] w-fit">
                    {t('metadata.fpsValue', { fps: metadata.averageFps.toFixed(2) })}
                  </div>
                  <div className="text-xs text-[#94A0B2]">
                    {metadata.isVfr
                      ? t('metadata.vfrRange', {
                          min: metadata.minFps.toFixed(1),
                          max: metadata.maxFps.toFixed(1),
                        })
                      : t('loading.metaCfrFixed')}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647082] mb-1">{t('loading.metaDurationResolution')}</div>
                  <div dir="ltr" className="text-sm font-mono-tabular font-medium text-[#F3F5F8] w-fit">
                    {formatTimecodeHMS(metadata.durationSec)}
                  </div>
                  <div dir="ltr" className="text-xs text-[#94A0B2] font-mono-tabular w-fit">
                    {metadata.width} × {metadata.height}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647082] mb-1">{t('loading.metaAudioTracks')}</div>
                  <div className="text-sm font-medium text-[#F3F5F8]">
                    {metadata.audioTracks.length > 0
                      ? tp('loading.metaAudioTrackCount', metadata.audioTracks.length)
                      : t('loading.metaAudioNoneDetected')}
                  </div>
                  <div className="text-xs text-[#94A0B2] truncate">
                    {metadata.audioTracks[0]?.codec ?? t('loading.metaVideoOnly')}
                  </div>
                </div>
              </div>
            )}

            {/* 3-second rule explanation */}
            <div className="pt-5 border-t border-[#262B34] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-xs text-[#94A0B2] leading-relaxed">
                {t('loading.threeSecRulePrefix')}
                <span className="font-mono-tabular text-[#F3F5F8] font-medium">
                  {t('loading.threeSecRuleRemaining', { seconds: remainingSec.toFixed(1) })}
                </span>
                {t('loading.threeSecRuleSuffix')}
              </p>
              {metadata && (
                <button
                  type="button"
                  onClick={onSkipToEdit}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0D0F12] bg-amber-400 hover:bg-amber-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('loading.skipToEdit')}
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex items-center justify-center p-6 md:p-12">
      <div className="w-full max-w-4xl">
        {/* Clean Editorial Studio Intro */}
        <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold text-[#F3F5F8] tracking-tight text-balance">
              {t('loading.introHeading')}
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-[#94A0B2] max-w-2xl leading-relaxed">
              {t('loading.introDescPrefix')}
              <span className="font-mono-tabular text-[#E2E8F0]">{t('loading.introDescFormatExample')}</span>
              {t('loading.introDescSuffix')}
            </p>
          </div>
          <a
            href={helpPageHref}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-sky-300 bg-[#141A22] hover:bg-[#19222D] border border-sky-500/35 hover:border-sky-400/60 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-end"
          >
            <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>{t('loading.guideOpenButton')}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180 shrink-0" />
          </a>
        </div>

        {/* Step 1 File Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => sampleGenProgress === null && fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && sampleGenProgress === null) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`group relative rounded-xl border border-dashed transition-colors p-10 sm:p-14 text-center cursor-pointer ${
            isDragging
              ? 'border-amber-400 bg-amber-500/10'
              : 'border-[#313844] bg-[#14171C] hover:border-amber-500/60 hover:bg-[#171B22]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.avi,.ogv"
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="mx-auto w-12 h-12 rounded-lg bg-[#1E232C] border border-[#2C3340] flex items-center justify-center mb-4 group-hover:border-amber-500/50 transition-colors">
            <Upload className="w-5 h-5 text-amber-400" />
          </div>

          <p className="text-base font-medium text-[#F3F5F8]">
            {t('loading.dropzoneHeading')}
          </p>
          <p className="mt-2 text-xs text-[#94A0B2]">
            {t('loading.dropzoneSub')}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <span className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#0D0F12] bg-amber-400 group-hover:bg-amber-300 rounded-md transition-colors whitespace-nowrap">
              <Film className="w-4 h-4" />
              {t('loading.selectVideoFile')}
            </span>
          </div>
        </div>

        {/* Step 1B: YouTube URL Loader (Read-only playback + description chapter import) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!detectedYouTubeId || isYouTubeLoading) return;
            onLoadYouTubeUrl(youtubeUrlInput.trim(), autoImportChapters);
          }}
          className="mt-5 rounded-xl border border-[#262B34] bg-[#14171C] p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Youtube className="w-4 h-4 text-amber-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#F3F5F8]">
                {t('loading.youtubeSectionTitle')}
              </h2>
            </div>
            <span className="text-[11px] text-[#7D899B]">
              {t('loading.youtubeSectionSub')}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              dir="ltr"
              value={youtubeUrlInput}
              onChange={(e) => setYoutubeUrlInput(e.target.value)}
              placeholder={t('loading.youtubeUrlPlaceholder')}
              className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-[#0D0F12] border border-[#2C3340] focus:border-amber-400/70 rounded-md text-[#F8FAFC] placeholder:text-[#566071] focus:outline-none font-mono-tabular"
            />
            <button
              type="button"
              disabled={!detectedYouTubeId || isYouTubeLoading}
              aria-expanded={Boolean(detectedYouTubeId && isSharePanelOpen)}
              onClick={() => setIsSharePanelOpen((prev) => !prev)}
              className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-md border disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                detectedYouTubeId && isSharePanelOpen
                  ? 'text-sky-200 bg-[#182230] border-sky-400/60'
                  : 'text-[#CBD5E1] hover:text-[#F8FAFC] bg-[#1A1F28] hover:bg-[#222834] border-[#2C3444]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              {t('youtubeShare.issueLinkButton')}
            </button>
            <button
              type="submit"
              disabled={!detectedYouTubeId || isYouTubeLoading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0D0F12] bg-amber-400 hover:bg-amber-300 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {isYouTubeLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('loading.youtubeFetching')}
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  {t('loading.youtubeLoadButton')}
                </>
              )}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoImportChapters}
                onChange={(e) => setAutoImportChapters(e.target.checked)}
                className="accent-amber-400"
              />
              {t('loading.youtubeAutoImportLabel')}
            </label>
            {youtubeUrlInput.trim().length > 0 && !detectedYouTubeId && (
              <span className="text-[11px] text-amber-400">
                {t('loading.youtubeInvalidUrlHint')}
              </span>
            )}
          </div>

          {detectedYouTubeId && isSharePanelOpen && (
            <div className="mt-4 pt-4 border-t border-[#222731]">
              <YouTubeShareLinkPanel
                key={`${detectedYouTubeId}-${autoImportChapters}`}
                videoId={detectedYouTubeId}
                defaultAutoImport={autoImportChapters}
                compact
              />
            </div>
          )}
        </form>

        {/* Error feedback */}
        {errorMessage && (
          <div className="mt-4 flex items-start gap-2.5 p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Workflow Steps & Instant Sample Generator */}
        <div className="mt-8 pt-6 border-t border-[#222730] grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <div className="text-xs font-mono-tabular text-[#647082] mb-1">{t('loading.step1Title')}</div>
            <p className="text-xs text-[#94A0B2] leading-relaxed">
              {t('loading.step1Desc')}
            </p>
          </div>
          <div>
            <div className="text-xs font-mono-tabular text-[#647082] mb-1">{t('loading.step2Title')}</div>
            <p className="text-xs text-[#94A0B2] leading-relaxed">
              {t('loading.step2Desc')}
            </p>
          </div>
          <div>
            <div className="text-xs font-mono-tabular text-[#647082] mb-1">{t('loading.step3Title')}</div>
            <p className="text-xs text-[#94A0B2] leading-relaxed">
              {t('loading.step3Desc')}
            </p>
          </div>
        </div>

        {/* Visual Workflow Guide Static Page Banner */}
        <a
          href={helpPageHref}
          className="mt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 rounded-lg bg-[#14171C] hover:bg-[#171C24] border border-[#222730] hover:border-sky-500/45 transition-colors group"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#F3F5F8]">
              <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
              <span>{t('loading.guideBannerTitle')}</span>
            </div>
            <p className="mt-1 text-xs text-[#94A0B2] leading-relaxed">
              {t('loading.guideBannerDesc')}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-sky-300 bg-[#18212C] border border-sky-500/35 rounded-md whitespace-nowrap shrink-0 self-start sm:self-center group-hover:bg-[#1E2A38] transition-colors">
            {t('loading.guideOpenButton')}
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
          </span>
        </a>

        {/* Optional quick synthetic sample video button */}
        <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 rounded-lg bg-[#14171C] border border-[#222730]">
          <div className="text-xs text-[#94A0B2]">
            {t('loading.sampleDesc')}
          </div>
          <button
            type="button"
            disabled={sampleGenProgress !== null}
            onClick={(e) => {
              e.stopPropagation();
              onGenerateSample();
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#E2E8F0] bg-[#1E232C] hover:bg-[#272E3A] border border-[#323A48] rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {sampleGenProgress !== null ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                {t('loading.sampleGenerating', { percent: sampleGenProgress })}
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                {t('loading.sampleTryButton')}
              </>
            )}
          </button>
        </div>

        {metadata && (
          <div className="mt-3 text-xs text-[#647082] font-mono-tabular">
            {t('loading.previousLoad', { fileName: metadata.fileName })}
            {metadata.sourceType === 'local'
              ? ` (${formatFileSize(metadata.fileSize)})`
              : ` (${t('metadata.youtubeSourceTag')})`}
          </div>
        )}

        {/* Frequently Asked Questions (semantic accordion aligned with FAQPage JSON-LD) */}
        <section
          aria-labelledby="faq-heading"
          className="mt-10 pt-8 border-t border-[#222730]"
        >
          <div className="mb-4">
            <h2
              id="faq-heading"
              className="text-sm font-semibold text-[#F3F5F8] tracking-tight"
            >
              {t('faq.heading')}
            </h2>
            <p className="mt-1 text-xs text-[#7D899B] leading-relaxed">
              {t('faq.subheading')}
            </p>
          </div>
          <div className="divide-y divide-[#222730] rounded-xl border border-[#222730] bg-[#14171C]">
            {(
              [
                ['faq.q1', 'faq.a1'],
                ['faq.q2', 'faq.a2'],
                ['faq.q3', 'faq.a3'],
                ['faq.q4', 'faq.a4'],
                ['faq.q5', 'faq.a5'],
              ] as const
            ).map(([qKey, aKey]) => (
              <details key={qKey} className="group">
                <summary className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs sm:text-sm font-medium text-[#E2E8F0] hover:text-[#F8FAFC] cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                  <span>{t(qKey)}</span>
                  <ChevronDown className="w-4 h-4 text-[#647082] group-open:rotate-180 group-open:text-amber-400 transition-transform shrink-0" />
                </summary>
                <div className="px-5 pb-4 text-xs text-[#94A0B2] leading-relaxed">
                  {t(aKey)}
                </div>
              </details>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
