import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowDown, ArrowRight, QrCode, ShieldCheck, Sparkles, UserPlus, Zap } from 'lucide-react';
import { SiteContent } from '../data/siteState';
import { getCopy, getMedia, MediaAsset } from '../data/editorSchema';
import { PharmacyBackground } from './PharmacyBackground';
import { EditableImage, EditableRegion, EditableText } from './VisualEditorContext';
import { openConnectCard } from '../lib/connectCard';
import { ConnectCardAnimation } from './ConnectCardAnimation';

export const Hero = ({
  content,
  copy,
  media,
  onJoin,
}: {
  content: SiteContent['home'];
  copy?: Record<string, string>;
  media?: Record<string, MediaAsset>;
  onJoin?: () => void;
}) => {
  const explore = () => {
    document.getElementById('values')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const heroLogo = getMedia(media, 'hero.logo', { src: '/CODE%20RX11.png', alt: 'CODE Rx Society — Coding the Future of Pharmacy' });

  /**
   * One card, playing the brand on a loop:
   *
   *   emblem alone for three seconds  ->  the Connect Card animation  ->
   *   the emblem again  ->  and round.
   *
   * The animation runs for exactly as long as its own four scenes take, then
   * hands the card back. Nothing about how the animation plays is touched:
   * it still advances on its own 5.5-second beat; the card simply comes back
   * to the emblem once the last scene has had its time.
   *
   * The card's box is always 3:4 — the animation's own shape — so the swap
   * never resizes or shifts the page.
   */
  const EMBLEM_HOLD_MS = 3000;
  const ANIMATION_SCENES = 4;
  const ANIMATION_SCENE_MS = 5500;
  const ANIMATION_MS = ANIMATION_SCENES * ANIMATION_SCENE_MS;
  const [phase, setPhase] = useState<'emblem' | 'animation'>('emblem');

  useEffect(() => {
    let timer: number;
    if (phase === 'emblem') timer = window.setTimeout(() => setPhase('animation'), EMBLEM_HOLD_MS);
    else timer = window.setTimeout(() => setPhase('emblem'), ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return (
    <EditableRegion elementKey="hero.section" label="Hero section">
      <section id="home" className="brand-section brand-grid min-h-[720px] pt-[4.5rem] lg:min-h-screen">
        <PharmacyBackground layout="hero" />
        <div className="brand-grid-fade absolute inset-0 opacity-70" />
        <div className="brand-scanlines absolute inset-0" />
        <div className="brand-glow -left-40 top-20" />
        <div className="brand-glow right-[-12rem] top-[18rem] opacity-60" />

        <div className="relative z-10 mx-auto grid min-h-[calc(100vh-4.5rem)] max-w-[1440px] items-center gap-14 px-5 py-16 sm:px-8 lg:grid-cols-[1.03fr_0.97fr] lg:gap-10 lg:px-10 lg:py-20">
          <motion.div initial={{ opacity: 0, x: -28 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.7, ease: 'easeOut' }} className="max-w-3xl">
            <div className="brand-eyebrow mb-7"><Sparkles className="h-3.5 w-3.5" /><EditableText elementKey="hero.tagline" copyKey="home.heroTagline" label="Hero tagline">{content.heroTagline}</EditableText></div>

            <h1 className="brand-title text-[clamp(4rem,10vw,8.8rem)]">
              <EditableText elementKey="hero.title" copyKey="home.heroTitle" label="Hero title">{content.heroTitle}</EditableText>
              <span className="mt-2 block brand-gradient-text text-[0.7em]"><EditableText elementKey="hero.subtitle" copyKey="home.heroSubtitle" label="Hero subtitle">{content.heroSubtitle}</EditableText></span>
            </h1>

            <div className="mt-8 max-w-2xl border-l border-[#15803d]/50 pl-5 sm:pl-6"><p className="brand-copy text-base sm:text-lg"><EditableText elementKey="hero.description" copyKey="home.heroDescription" label="Hero description">{content.heroDescription}</EditableText></p></div>

            <div className="mt-9 flex flex-wrap gap-3">
              <motion.button type="button" whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={onJoin} className="brand-button"><UserPlus className="h-4 w-4" /><EditableText elementKey="hero.primary-cta" copyKey="hero.primaryCta" label="Hero primary button">{getCopy(copy, 'hero.primaryCta', 'Join the Society')}</EditableText><ArrowRight className="h-4 w-4" /></motion.button>
              <motion.button type="button" whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={explore} className="brand-button brand-button--ghost"><EditableText elementKey="hero.secondary-cta" copyKey="hero.secondaryCta" label="Hero secondary button">{getCopy(copy, 'hero.secondaryCta', 'Explore the network')}</EditableText><ArrowDown className="h-4 w-4" /></motion.button>
              {/* The Connect Card is offered, not imposed: the logo never moves
                  aside for it, and the card's images load only when it opens. */}
              <motion.button type="button" whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={openConnectCard} className="brand-button brand-button--ghost"><QrCode className="h-4 w-4" /><EditableText elementKey="hero.connect-card" copyKey="hero.connectCard" label="Hero Connect Card button">{getCopy(copy, 'hero.connectCard', 'Connect card')}</EditableText></motion.button>
            </div>

            <EditableRegion elementKey="hero.stats" label="Hero statistics" className="mt-12 grid max-w-xl grid-cols-3 divide-x divide-[#15803d]/20 border-y border-[#16a34a]/20 py-5">
              {Number(content.communityCount) > 0 && (
              <div className="pr-4"><p className="brand-number"><EditableText elementKey="hero.member-count" copyKey="home.communityCount" label="Community member count">{String(content.communityCount).padStart(3, '0')}+</EditableText></p><p className="mt-1 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-[#475569]"><EditableText elementKey="hero.members-label" copyKey="hero.membersLabel" label="Member statistic label">{getCopy(copy, 'hero.membersLabel', 'Members')}</EditableText></p></div>
              )}
              <div className="px-4"><p className="brand-number"><EditableText elementKey="hero.tracks-value" copyKey="hero.tracksValue" label="Tracks statistic value">{getCopy(copy, 'hero.tracksValue', '06')}</EditableText></p><p className="mt-1 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-[#475569]"><EditableText elementKey="hero.tracks-label" copyKey="hero.tracksLabel" label="Tracks statistic label">{getCopy(copy, 'hero.tracksLabel', 'Tracks')}</EditableText></p></div>
              <div className="pl-4"><p className="brand-number"><EditableText elementKey="hero.curiosity-value" copyKey="hero.curiosityValue" label="Curiosity statistic value">{getCopy(copy, 'hero.curiosityValue', '24/7')}</EditableText></p><p className="mt-1 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-[#475569]"><EditableText elementKey="hero.curiosity-label" copyKey="hero.curiosityLabel" label="Curiosity statistic label">{getCopy(copy, 'hero.curiosityLabel', 'Curiosity')}</EditableText></p></div>
            </EditableRegion>
          </motion.div>

          <motion.div initial={{ opacity: 0, scale: 0.88, y: 18 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.12, ease: 'easeOut' }} className="relative mx-auto w-full max-w-[560px] lg:justify-self-end">
            <EditableRegion elementKey="hero.brand-card" label="Hero brand panels" className="relative">
              {/* ONE card, not two.

                  It plays the brand on a loop: the emblem alone for three
                  seconds, then the Connect Card animation, then the emblem
                  again — so the logo and the motion are the same object rather
                  than two panels competing for the same idea. Tapping it at any
                  point opens the whole Connect Card page. */}
              <div className="brand-card relative mx-auto w-full max-w-[440px] overflow-hidden rounded-[1.6rem] border-[#16a34a]/20 bg-[#040704] shadow-[0_0_100px_rgba(91,255,32,0.09)] sm:rounded-[2rem]">
                <button
                  type="button"
                  onClick={openConnectCard}
                  aria-label="Open the Code Rx Society Connect Card"
                  className="group relative block w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#b8ff3d]"
                >
                  {/* The stage is always the animation's own 3:4, so the hand-off
                      between the emblem and the animation never moves anything. */}
                  <div className="relative aspect-[3/4] w-full">
                    <div className={`absolute inset-0 transition-opacity duration-700 ${phase === 'emblem' ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
                      <div className="relative flex h-full flex-col overflow-hidden bg-[#040704]">
                        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(184,255,61,0.22),transparent_38%)]" />
                        <div className="brand-grid-fine pointer-events-none absolute inset-0 opacity-30" />
                        <div className="pointer-events-none absolute inset-3 rounded-[1.35rem] border border-[#16a34a]/20" />
                        <div className="relative flex items-center justify-between gap-2 px-4 pt-4 text-[0.55rem] font-black uppercase tracking-[0.18em] text-[#9db3a8]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#b8ff3d] shadow-[0_0_10px_#b8ff3d]" />
                            <span className="truncate"><EditableText elementKey="hero.system-live" copyKey="hero.systemLive" label="Hero system status">{getCopy(copy, 'hero.systemLive', 'Live / brand_system')}</EditableText></span>
                          </span>
                          <span className="brand-number brand-number--lime shrink-0"><EditableText elementKey="hero.system-code" copyKey="hero.systemCode" label="Hero system code">{getCopy(copy, 'hero.systemCode', 'CRX / 001')}</EditableText></span>
                        </div>

                        <div className="relative flex flex-1 items-center justify-center">
                          <div className="relative aspect-square w-[78%]">
                            <div className="absolute inset-0 rounded-full border border-[#16a34a]/20 shadow-[0_0_60px_rgba(184,255,61,0.13),inset_0_0_45px_rgba(184,255,61,0.08)]" />
                            <div className="absolute -inset-[7%] rounded-full border border-dashed border-[#16a34a]/20" />
                            <EditableImage
                              elementKey="hero.logo"
                              mediaKey="hero.logo"
                              label="Hero logo"
                              src={heroLogo.src}
                              alt={heroLogo.alt}
                              className="absolute inset-[6%] z-10 h-[88%] w-[88%] object-contain drop-shadow-[0_0_30px_rgba(21,128,61,0.35)]"
                            />
                          </div>
                        </div>

                        <div className="relative flex items-end justify-between gap-2 px-4 pb-4">
                          <div className="min-w-0">
                            <p className="truncate text-[0.55rem] font-black uppercase tracking-[0.18em] text-[#9db3a8]"><EditableText elementKey="hero.signal-label" copyKey="hero.systemSignal" label="Hero signal label">{getCopy(copy, 'hero.systemSignal', 'Signal')}</EditableText></p>
                            <div className="mt-1.5 flex items-end gap-1">{[18, 28, 22, 35, 30, 46, 38, 54, 44].map((height, index) => <span key={index} className="w-1 rounded-full bg-[#b8ff3d]/70" style={{ height: `${Math.round(height * 0.6)}px` }} />)}</div>
                          </div>
                          <p className="shrink-0 text-right text-[0.55rem] font-black uppercase tracking-[0.16em] text-[#9db3a8]"><EditableText elementKey="hero.system-established" copyKey="hero.systemEstablished" label="Hero established label">{getCopy(copy, 'hero.systemEstablished', 'Est. Ghana')}</EditableText></p>
                        </div>
                      </div>
                    </div>

                    {phase === 'animation' && (
                      <ConnectCardAnimation className="absolute inset-0" />
                    )}
                  </div>

                  <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#b8ff3d] px-3 py-1 text-[0.55rem] font-black uppercase tracking-[0.14em] text-[#06100a] opacity-95 shadow-[0_0_18px_rgba(184,255,61,0.5)] transition-opacity duration-300 group-hover:opacity-100">
                    <EditableText elementKey="hero.animation-cta" copyKey="hero.animationCta" label="Hero animation tap label">{getCopy(copy, 'hero.animationCta', 'Tap to connect')}</EditableText>
                  </span>
                </button>
              </div>
            </EditableRegion>
          </motion.div>

          <motion.div initial={{ opacity: 0, scale: 0.88, y: 18 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.12, ease: 'easeOut' }} className="relative mx-auto w-full max-w-[560px] lg:justify-self-end">
            <EditableRegion elementKey="hero.brand-card" label="Hero brand card" className="relative">
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="brand-card p-3"><div className="flex items-center gap-1.5 text-[0.55rem] font-black uppercase tracking-[0.16em] text-[#15803d]"><Zap className="h-3 w-3" /><EditableText elementKey="hero.build-label" copyKey="hero.buildLabel" label="Hero signal card label">{getCopy(copy, 'hero.buildLabel', 'Build signal')}</EditableText></div><p className="mt-1.5 text-[0.7rem] font-bold leading-snug text-[#0f172a]"><EditableText elementKey="hero.build-copy" copyKey="hero.buildCopy" label="Hero signal card text">{getCopy(copy, 'hero.buildCopy', 'Pharmacy problems → digital solutions')}</EditableText></p></div>
              <div className="brand-card p-3"><div className="flex items-center gap-1.5 text-[0.55rem] font-black uppercase tracking-[0.16em] text-[#475569]"><ShieldCheck className="h-3 w-3 text-[#15803d]" /><EditableText elementKey="hero.safe-title" copyKey="hero.safeTitle" label="Hero safety card title">{getCopy(copy, 'hero.safeTitle', 'Safe by design')}</EditableText></div><p className="mt-1.5 text-[0.7rem] leading-snug text-[#475569]"><EditableText elementKey="hero.safe-copy" copyKey="hero.safeCopy" label="Hero safety card text">{getCopy(copy, 'hero.safeCopy', 'Responsible tech for better care.')}</EditableText></p></div>
            </div>
            </EditableRegion>
          </motion.div>
        </div>
      </section>
    </EditableRegion>
  );
};
