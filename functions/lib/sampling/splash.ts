/**
 * CODE Rx SOCIETY — SAMPLING Splash Studio (M14).
 *
 * Pure functions: the shape a Splash may have, the six templates, the block
 * vocabulary and the rules that turn one stored draft into what a participant
 * is allowed to see. No database, no clock, no network — `publishedView` takes
 * "now" as an argument so it can be tested at any moment.
 *
 * Splash is a PRESENTATION layer. Nothing here reads or writes a draw, a turn,
 * a team, a claim or a game status, and no function in this file can end a
 * game. That separation is the product requirement, so it is also the module
 * boundary.
 */

export const SPLASH_MODES = ['intro_only', 'announcements_only', 'both_separate', 'merged'] as const;
export type SplashMode = typeof SPLASH_MODES[number];

export const MODE_LABEL: Record<SplashMode, string> = {
  intro_only: 'Introduction only',
  announcements_only: 'Announcements only',
  both_separate: 'Both — separate sections',
  merged: 'Merged experience',
};

export const MODE_DESCRIPTION: Record<SplashMode, string> = {
  intro_only: 'A welcome, the rules and the highlights. No announcements section.',
  announcements_only: 'Announcements only — useful for a game that already has its instructions elsewhere.',
  both_separate: 'The introduction and the announcements are shown as two distinct sections.',
  merged: 'One continuous experience: the introduction flows straight into the announcements.',
};

export const SPLASH_LIMITS = {
  maxBlocks: 40,
  maxAnnouncements: 60,
  maxImagesPerContent: 12,
  maxTitle: 120,
  maxShortText: 200,
  maxBody: 4000,
  maxRules: 20,
  maxHighlights: 8,
  maxBlockText: 2000,
} as const;

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export const BLOCK_TYPES = [
  'heading', 'paragraph', 'image', 'divider', 'rules', 'highlight', 'countdown',
] as const;
export type BlockType = typeof BLOCK_TYPES[number];

export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: 'Heading',
  paragraph: 'Paragraph',
  image: 'Image',
  divider: 'Divider',
  rules: 'Rules list',
  highlight: 'Highlight',
  countdown: 'Countdown',
};

export type SplashBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'image'; objectId: number; caption: string; alt: string }
  | { type: 'divider' }
  | { type: 'rules'; items: string[] }
  | { type: 'highlight'; title: string; detail: string }
  | { type: 'countdown'; label: string; until: string };

export interface SplashIntro {
  title: string;
  subtitle: string;
  welcome: string;
  description: string;
  organiserName: string;
  organiserContact: string;
  rules: string[];
  instructions: string;
  highlights: Array<{ title: string; detail: string }>;
  blocks: SplashBlock[];
}

export interface SplashContent {
  version: 1;
  intro: SplashIntro;
  /** Announcements live in their own table; this only records which are pinned. */
  announcementHeading: string;
  announcementIntro: string;
}

export const emptyIntro = (): SplashIntro => ({
  title: '',
  subtitle: '',
  welcome: '',
  description: '',
  organiserName: '',
  organiserContact: '',
  rules: [],
  instructions: '',
  highlights: [],
  blocks: [],
});

export const emptyContent = (): SplashContent => ({
  version: 1,
  intro: emptyIntro(),
  announcementHeading: 'Announcements',
  announcementIntro: '',
});

const text = (value: unknown, max: number): string =>
  String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const longText = (value: unknown, max: number): string => String(value ?? '').trim().slice(0, max);

const stringList = (value: unknown, max: number, maxLength: number): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => text(entry, maxLength))
    .filter(Boolean)
    .slice(0, max);
};

export type ContentError = { ok: false; error: string };
export type ContentResult = { ok: true; content: SplashContent } | ContentError;

/**
 * Validates a whole content document. Structured blocks only: there is no HTML,
 * no script and no style field anywhere in the shape, so nothing a browser
 * could execute can be stored.
 */
export const parseSplashContent = (raw: unknown): ContentResult => {
  if (!raw || typeof raw !== 'object') return { ok: true, content: emptyContent() };
  const body = raw as Record<string, unknown>;
  const introRaw = (body.intro && typeof body.intro === 'object' ? body.intro : {}) as Record<string, unknown>;

  const blocksRaw = Array.isArray(introRaw.blocks) ? introRaw.blocks : [];
  if (blocksRaw.length > SPLASH_LIMITS.maxBlocks) {
    return { ok: false, error: `A Splash can hold at most ${SPLASH_LIMITS.maxBlocks} blocks.` };
  }

  const blocks: SplashBlock[] = [];
  let imageCount = 0;
  for (const [index, entry] of blocksRaw.entries()) {
    if (!entry || typeof entry !== 'object') return { ok: false, error: `Block ${index + 1} is not a block.` };
    const block = entry as Record<string, unknown>;
    const type = String(block.type ?? '').trim() as BlockType;
    if (!BLOCK_TYPES.includes(type)) {
      return { ok: false, error: `“${type || 'unknown'}” is not a block type this studio supports.` };
    }
    switch (type) {
      case 'heading':
      case 'paragraph': {
        const body1 = longText(block.text, SPLASH_LIMITS.maxBlockText);
        if (!body1) return { ok: false, error: `Block ${index + 1} is an empty ${type}.` };
        blocks.push({ type, text: body1 });
        break;
      }
      case 'image': {
        const objectId = Number(block.objectId);
        if (!Number.isInteger(objectId) || objectId <= 0) {
          return { ok: false, error: `Block ${index + 1} uses an image that was never uploaded through the storage service.` };
        }
        imageCount += 1;
        if (imageCount > SPLASH_LIMITS.maxImagesPerContent) {
          return { ok: false, error: `A Splash can show at most ${SPLASH_LIMITS.maxImagesPerContent} images.` };
        }
        blocks.push({
          type: 'image',
          objectId,
          caption: text(block.caption, SPLASH_LIMITS.maxShortText),
          alt: text(block.alt, SPLASH_LIMITS.maxShortText) || 'Game image',
        });
        break;
      }
      case 'divider':
        blocks.push({ type: 'divider' });
        break;
      case 'rules': {
        const items = stringList(block.items, SPLASH_LIMITS.maxRules, SPLASH_LIMITS.maxShortText);
        if (!items.length) return { ok: false, error: `Block ${index + 1} is an empty rules list.` };
        blocks.push({ type: 'rules', items });
        break;
      }
      case 'highlight': {
        const title = text(block.title, SPLASH_LIMITS.maxTitle);
        if (!title) return { ok: false, error: `Block ${index + 1} is a highlight with no title.` };
        blocks.push({ type: 'highlight', title, detail: text(block.detail, SPLASH_LIMITS.maxShortText) });
        break;
      }
      case 'countdown': {
        const label = text(block.label, SPLASH_LIMITS.maxTitle) || 'Starts in';
        const until = String(block.until ?? '').trim();
        const parsed = Date.parse(until);
        if (!Number.isFinite(parsed)) {
          return { ok: false, error: `Block ${index + 1} is a countdown without a valid date and time.` };
        }
        blocks.push({ type: 'countdown', label, until: new Date(parsed).toISOString() });
        break;
      }
      default:
        break;
    }
  }

  const content: SplashContent = {
    version: 1,
    intro: {
      title: text(introRaw.title, SPLASH_LIMITS.maxTitle),
      subtitle: text(introRaw.subtitle, SPLASH_LIMITS.maxShortText),
      welcome: longText(introRaw.welcome, SPLASH_LIMITS.maxBody),
      description: longText(introRaw.description, SPLASH_LIMITS.maxBody),
      organiserName: text(introRaw.organiserName, SPLASH_LIMITS.maxTitle),
      organiserContact: text(introRaw.organiserContact, SPLASH_LIMITS.maxShortText),
      rules: stringList(introRaw.rules, SPLASH_LIMITS.maxRules, SPLASH_LIMITS.maxShortText),
      instructions: longText(introRaw.instructions, SPLASH_LIMITS.maxBody),
      highlights: (Array.isArray(introRaw.highlights) ? introRaw.highlights : [])
        .map((entry) => {
          const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
          return { title: text(item.title, SPLASH_LIMITS.maxTitle), detail: text(item.detail, SPLASH_LIMITS.maxShortText) };
        })
        .filter((item) => item.title)
        .slice(0, SPLASH_LIMITS.maxHighlights),
      blocks,
    },
    announcementHeading: text(body.announcementHeading, SPLASH_LIMITS.maxTitle) || 'Announcements',
    announcementIntro: text(body.announcementIntro, SPLASH_LIMITS.maxShortText),
  };
  return { ok: true, content };
};

export const parseSplashMode = (raw: unknown): SplashMode | null => {
  const value = String(raw ?? '').trim().toLowerCase();
  return (SPLASH_MODES as readonly string[]).includes(value) ? value as SplashMode : null;
};

/** Whether a mode shows the introduction, the announcements, or both. */
export const modeShows = (mode: SplashMode) => ({
  intro: mode === 'intro_only' || mode === 'both_separate' || mode === 'merged',
  announcements: mode === 'announcements_only' || mode === 'both_separate' || mode === 'merged',
  merged: mode === 'merged',
});

// ---------------------------------------------------------------------------
// Templates — starting points, never restrictions
// ---------------------------------------------------------------------------

export interface SplashTemplate {
  id: string;
  name: string;
  tagline: string;
  mode: SplashMode;
  content: SplashContent;
}

const withIntro = (intro: Partial<SplashIntro>, blocks: SplashBlock[] = []): SplashContent => {
  const base = emptyContent();
  return { ...base, intro: { ...base.intro, ...intro, blocks } };
};

export const SPLASH_TEMPLATES: SplashTemplate[] = [
  {
    id: 'competition',
    name: 'Competition & Tournament',
    tagline: 'Brackets, rounds, standards of play.',
    mode: 'both_separate',
    content: withIntro(
      {
        title: 'The Championship Draw',
        subtitle: 'Round by round, number by number',
        welcome: 'Welcome to the competition. Every team draws its own number — the board decides nothing by favour.',
        description: 'Fixtures, standards of play and the rules of the competition are set out below.',
        rules: ['One spin at a time, in the order shown on the board.', 'A drawn number belongs to the team that drew it.', 'The organiser ends the round; no draw can end it for them.'],
        highlights: [{ title: 'Fair by construction', detail: 'Numbers are drawn from a cryptographic source.' }],
        instructions: 'Keep your team link private — it is your only key to the board.',
        organiserName: 'The organising committee',
      },
      [
        { type: 'heading', text: 'How the competition runs' },
        { type: 'paragraph', text: 'Each round is played on the same shared board. Your position on the board is public; your link never is.' },
        { type: 'divider' },
        { type: 'rules', items: ['Arrive before your round is called.', 'One device per team on the board.'] },
      ],
    ),
  },
  {
    id: 'quiz',
    name: 'Quiz & Academic Challenge',
    tagline: 'Questions, rounds, marking and rewards.',
    mode: 'intro_only',
    content: withIntro(
      {
        title: 'Academic Challenge',
        subtitle: 'Knowledge, drawn fairly',
        welcome: 'Welcome, scholars. The board is the same for every team; what you do with your number is yours.',
        rules: ['Answers are marked by the organiser, not by the board.', 'A reward must be claimed before the team spins again, when that rule is on.'],
        highlights: [{ title: 'Every number has a purpose', detail: 'Rewards are attached to numbers in advance.' }],
        instructions: 'Have a pen and your index number ready before the first spin.',
      },
      [
        { type: 'heading', text: 'Rounds' },
        { type: 'paragraph', text: 'The organiser will announce each round on this page. Watch the announcements for changes to timing.' },
      ],
    ),
  },
  {
    id: 'game-show',
    name: 'Game Show',
    tagline: 'Bright, loud, one spin at a time.',
    mode: 'merged',
    content: withIntro(
      {
        title: 'The Big Draw',
        subtitle: 'Lights, numbers, prizes',
        welcome: 'Take your seat — the board is live and the hosts are ready.',
        description: 'Every spin is announced, every prize is recorded against a number.',
        rules: ['No switching numbers.', 'Celebrate loudly, queue politely.'],
        highlights: [{ title: 'Live board', detail: 'The board updates for everyone at once.' }],
      },
      [
        { type: 'heading', text: 'Tonight’s rules' },
        { type: 'rules', items: ['Keep your link private.', 'Wait for the host to call the round.'] },
        { type: 'divider' },
        { type: 'highlight', title: 'Prize desk', detail: 'Prizes are collected at the desk with your number.' },
      ],
    ),
  },
  {
    id: 'mission',
    name: 'Team Mission',
    tagline: 'Objectives, conditions, shared progress.',
    mode: 'both_separate',
    content: withIntro(
      {
        title: 'Team Mission',
        subtitle: 'Objectives, and the numbers that unlock them',
        welcome: 'Your mission begins with your first spin. The conditions are the same for every team.',
        rules: ['Meet each condition before spinning again.', 'Ask the organiser for approval when a condition requires it.'],
        instructions: 'Read the conditions on your team screen — they update as the game moves.',
      },
      [
        { type: 'heading', text: 'Mission brief' },
        { type: 'paragraph', text: 'Some numbers carry a reward; some carry a task. Every outcome is recorded against the team that drew it.' },
        { type: 'rules', items: ['Report a completed task to the organiser.', 'Do not spin on behalf of another team.'] },
      ],
    ),
  },
  {
    id: 'community',
    name: 'Community Event',
    tagline: 'Warm, inclusive, easy to follow.',
    mode: 'both_separate',
    content: withIntro(
      {
        title: 'Community Draw',
        subtitle: 'Everyone plays, everyone counts',
        welcome: 'Everyone is welcome here. The board is shared and every team gets its turn.',
        description: 'Whether you are playing or supporting, watch this page for timings and announcements.',
        rules: ['Help the team beside you.', 'One link per team keeps the board honest.'],
        instructions: 'Need help? Ask any organiser with a badge.',
      },
      [
        { type: 'heading', text: 'What to expect' },
        { type: 'paragraph', text: 'Announcements appear below as the event unfolds.' },
      ],
    ),
  },
  {
    id: 'minimal',
    name: 'Minimal & Professional',
    tagline: 'Clean, quiet, just the essentials.',
    mode: 'intro_only',
    content: withIntro(
      {
        title: 'Sampling Game',
        subtitle: 'Introduction',
        welcome: 'Welcome. Everything you need is on this page and on your team screen.',
        rules: ['Keep your team link private.', 'The organiser runs the game.'],
      },
    ),
  },
];

export const templateById = (id: string): SplashTemplate | null =>
  SPLASH_TEMPLATES.find((template) => template.id === String(id ?? '').trim()) || null;

// ---------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------

export const ANNOUNCEMENT_STATUSES = ['draft', 'scheduled', 'published', 'archived'] as const;
export type AnnouncementStatus = typeof ANNOUNCEMENT_STATUSES[number];

export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Published',
  archived: 'Archived',
};

export interface AnnouncementInput {
  title: string;
  body: string;
  category: string;
  pinned: boolean;
  publishAt: string | null;
}

export const parseAnnouncementInput = (raw: unknown): { ok: true; value: AnnouncementInput } | ContentError => {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Send the announcement to save it.' };
  const body = raw as Record<string, unknown>;
  const title = text(body.title, SPLASH_LIMITS.maxTitle);
  if (!title) return { ok: false, error: 'An announcement needs a title.' };
  const bodyText = longText(body.body, SPLASH_LIMITS.maxBody);
  if (!bodyText) return { ok: false, error: 'An announcement needs a message.' };
  const rawPublish = body.publishAt === undefined || body.publishAt === null || body.publishAt === '' ? null : String(body.publishAt);
  let publishAt: string | null = null;
  if (rawPublish) {
    const parsed = Date.parse(rawPublish);
    if (!Number.isFinite(parsed)) return { ok: false, error: 'That publication date and time could not be read.' };
    publishAt = new Date(parsed).toISOString().slice(0, 19).replace('T', ' ');
  }
  return {
    ok: true,
    value: {
      title,
      body: bodyText,
      category: text(body.category, 40) || 'general',
      pinned: body.pinned === true,
      publishAt,
    },
  };
};

/** Decides the status a save should land in, from the request and the clock. */
export const statusForIntent = (
  intent: 'draft' | 'schedule' | 'publish',
  publishAt: string | null,
  nowMs: number,
): { status: AnnouncementStatus; error?: string } => {
  if (intent === 'draft') return { status: 'draft' };
  if (intent === 'publish') return { status: 'published' };
  if (!publishAt) return { status: 'scheduled', error: 'Scheduling needs a publication date and time.' };
  const when = Date.parse(`${publishAt.replace(' ', 'T')}Z`);
  if (!Number.isFinite(when)) return { status: 'scheduled', error: 'That publication date and time could not be read.' };
  if (when <= nowMs) return { status: 'published' };
  return { status: 'scheduled' };
};

export interface AnnouncementRow {
  id: number;
  game_id: number;
  title: string;
  body: string;
  category: string;
  pinned: number;
  status: AnnouncementStatus;
  publish_at: string | null;
  published_at: string | null;
  archived_at: string | null;
  created_by_label: string;
  created_at: string;
  updated_at: string;
  revision_no: number;
}

export interface PublishedAnnouncement {
  id: number;
  title: string;
  body: string;
  category: string;
  pinned: boolean;
  publishedAt: string | null;
}

const utcMs = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const raw = String(value).trim();
  const iso = raw.includes('T') ? (raw.endsWith('Z') ? raw : `${raw}Z`) : `${raw.replace(' ', 'T')}Z`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * What a participant may actually see, at one moment in time.
 *
 * A scheduled announcement is only visible when the SERVER clock says its time
 * has come; a published one is visible until it is archived. The client never
 * decides this, and a client clock cannot make one appear early.
 */
export const visibleAnnouncements = (rows: AnnouncementRow[], nowMs: number): PublishedAnnouncement[] =>
  rows
    .filter((row) => {
      if (row.status === 'published') return true;
      if (row.status !== 'scheduled') return false;
      const due = utcMs(row.publish_at);
      return due !== null && due <= nowMs;
    })
    .sort((a, b) => {
      if (Number(a.pinned) !== Number(b.pinned)) return Number(b.pinned) - Number(a.pinned);
      return (utcMs(b.published_at || b.publish_at || b.created_at) || 0) - (utcMs(a.published_at || a.publish_at || a.created_at) || 0);
    })
    .map((row) => ({
      id: Number(row.id),
      title: row.title,
      body: row.body,
      category: row.category,
      pinned: Boolean(Number(row.pinned)),
      publishedAt: row.published_at || (row.status === 'scheduled' ? row.publish_at : null),
    }));

/** The one projection every entry point renders. */
export interface SplashView {
  mode: SplashMode;
  modeLabel: string;
  revisionNo: number;
  publishedAt: string;
  publishedBy: string;
  intro: SplashIntro | null;
  announcementHeading: string;
  announcementIntro: string;
  announcements: PublishedAnnouncement[];
}

export const publishedView = (
  mode: SplashMode,
  content: SplashContent,
  announcements: AnnouncementRow[],
  meta: { revisionNo: number; publishedAt: string; publishedBy: string },
  nowMs: number,
): SplashView => {
  const shows = modeShows(mode);
  return {
    mode,
    modeLabel: MODE_LABEL[mode],
    revisionNo: meta.revisionNo,
    publishedAt: meta.publishedAt,
    publishedBy: meta.publishedBy,
    intro: shows.intro ? content.intro : null,
    announcementHeading: content.announcementHeading || 'Announcements',
    announcementIntro: content.announcementIntro,
    announcements: shows.announcements ? visibleAnnouncements(announcements, nowMs) : [],
  };
};

/** Whether a document has anything worth publishing. */
export const contentIsEmpty = (content: SplashContent): boolean => {
  const intro = content.intro;
  return !intro.title && !intro.welcome && !intro.description && !intro.rules.length
    && !intro.instructions && !intro.highlights.length && !intro.blocks.length;
};
