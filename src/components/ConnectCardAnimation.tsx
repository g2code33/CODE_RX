import { useEffect, useRef } from 'react';
import './connectCardAnimation.css';

/**
 * The Code Rx Society Connect Card animation — the delivered HTML file,
 * inlined.
 *
 * This is a straight port of `Code Rx Society — Connect Card.html` from the
 * Drive folder `coding/coderxsociety`. Nothing about how it plays was
 * redesigned: the same four scenes (Neon → Stack → Flip → Hero), the same
 * 5.5-second beat, the same easing, the same card faces, the same looping.
 * The CSS is that file's own stylesheet, scoped under `.crx-anim` so it cannot
 * reach the rest of the site; the markup is its own body; the logic is its own
 * script.
 *
 * Why it is inlined instead of loaded in an <iframe>:
 *
 *   A separate document inside a frame is sized by the frame, and the file
 *   sizes itself with viewport units. When Chrome opens the file on its own the
 *   viewport IS the window, so the 3:4 stage is 480px and everything inside it
 *   — the 72%-wide cards, the clamp() type, the `vw` internals — scales from
 *   that. In a frame the viewport is the frame, so all of those units resolve
 *   against a box a fraction of the size, and the stage ends up both scaled and
 *   cropped. That mismatch is what showed up as a black box with a sliver of
 *   green in it. In the page there is one viewport and no frame, so the file
 *   behaves exactly as it does when opened directly.
 *
 * The two card faces are the site's own JPEG files (`/connect-card-front.jpg`
 * and `/connect-card-back.jpg`) rather than 200 KB of base64. They are
 * byte-identical to the images embedded in the delivered file.
 */

const FRONT_FACE = '/connect-card-front.jpg';
const BACK_FACE = '/connect-card-back.jpg';

const SCENE_NAMES = ['Neon', 'Stack', 'Flip', 'Hero'];
const SCENE_MS = 5500;
const CARD_COUNT = 7;
const CODE_LINES = ['learn();', 'code();', 'innovate();', 'heal();', 'return 0;'];

export const ConnectCardAnimation = ({
  className = '',
  title = 'Code Rx Society Connect Card animation',
}: {
  className?: string;
  title?: string;
}) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const scenes = [...root.querySelectorAll<HTMLElement>('.crx-scene')];
    if (!scenes.length) return;

    let index = 0;
    let timer: number | undefined;

    const show = (next: number) => {
      scenes.forEach((scene) => scene.classList.remove('on'));
      // Force a reflow so a scene that is re-entered replays from the top,
      // exactly as the delivered file does with `void document.body.offsetWidth`.
      void root.offsetWidth;
      scenes[next].classList.add('on');
      index = next;
    };

    const loop = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        show((index + 1) % scenes.length);
        loop();
      }, SCENE_MS);
    };

    show(0);
    loop();

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div ref={rootRef} className={`crx-anim ${className}`.trim()} role="img" aria-label={title}>
      <div className="crx-stage">
        <div className="crx-bg" />
        <div className="crx-shade" />

        <div className="crx-scene" data-scene="0">
          <div className="crx-pulse" />
          <div className="crx-sweep" />
          <div className="crx-codes">
            {CODE_LINES.map((line, i) => (
              <span key={line} className="crx-code" style={{ left: `${8 + i * 19}%`, animationDelay: `${i * 0.7}s` }}>
                {line}
              </span>
            ))}
          </div>
          <div className="crx-cap">Learn. Code. Innovate. Heal.</div>
        </div>

        <div className="crx-scene" data-scene="1">
          {Array.from({ length: CARD_COUNT }, (_, k) => {
            const side = k % 2 ? 1 : -1;
            const rotation = (k - 3) * 5 + side * 3;
            return (
              <div
                key={k}
                className="crx-card crx-fly"
                style={{
                  backgroundImage: `url(${FRONT_FACE})`,
                  ['--fx' as string]: `${side * 260}px`,
                  ['--fy' as string]: `${-300 + k * 30}px`,
                  ['--fr' as string]: `${side * 140}deg`,
                  ['--tx' as string]: `${(k - 3) * 5}px`,
                  ['--ty' as string]: `${(k - 3) * -14 + 90}px`,
                  ['--tr' as string]: `${rotation}deg`,
                  ['--d' as string]: `${k * 0.45}s`,
                }}
              />
            );
          })}
        </div>

        <div className="crx-scene" data-scene="2">
          <div className="crx-fl">
            <div className="crx-spin">
              <div className="crx-card" style={{ backgroundImage: `url(${FRONT_FACE})` }} />
              <div className="crx-card crx-back" style={{ backgroundImage: `url(${BACK_FACE})` }} />
            </div>
          </div>
        </div>

        <div className="crx-scene" data-scene="3">
          <div className="crx-hero">
            <div className="crx-h1">Code Rx<br />Society</div>
            <div className="crx-w">
              {['Collaborate', 'Innovate', 'Transform'].map((word, n) => (
                <span key={word} style={{ ['--n' as string]: n }}>{word}</span>
              ))}
            </div>
            <div className="crx-btn">Get your Connect Card</div>
          </div>
        </div>
      </div>

      {/* The delivered file also carries scene buttons. On this page the
          animation is the thing being shown, not a viewer, so the beat runs
          its own four scenes and the controls stay out of the way. The names
          are kept for assistive tech rather than for clicking. */}
      <p className="sr-only">{SCENE_NAMES.join(' · ')}</p>
    </div>
  );
};

export default ConnectCardAnimation;
