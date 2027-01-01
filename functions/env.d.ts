// Cloudflare Pages Functions Environment Types
/// <reference types="@cloudflare/workers-types" />

export interface Env {
  DB: D1Database;
  /**
   * Set by Cloudflare Pages on every deployment. Used only to let the API say
   * which build is live, so a green deploy can be told apart from a deploy that
   * uploaded nothing.
   */
  CF_PAGES_COMMIT_SHA?: string;
  CF_PAGES_BRANCH?: string;
  BUCKET: R2Bucket;
  JWT_SECRET: string;
  ADMIN_EMAIL: string;
  /** Optional dedicated founder email. Defaults to ADMIN_EMAIL. */
  PHANTOM_EMAIL?: string;
  /** Seed-only secret; configure in Cloudflare, never in frontend code. */
  ADMIN_PASSWORD?: string;
  /**
   * CGM individual-invitation secret sealing keys (AES-256-GCM). A JSON object
   * mapping key versions to base64-encoded 32-byte keys, e.g.
   *   {"v1": "<openssl rand -base64 32>"}
   * Required before individual invitations can be created; existing rows keep
   * working via their lookup hashes until it is configured. See
   * functions/lib/cgm/invite-crypto.ts and CLASS_GROUP_MANAGEMENT_REPORT.md.
   */
  CGM_INVITATION_KEYS?: string;
  /** Official Society receiving-account identifiers are sealed with this key ring. */
  SOCIETY_PAYMENT_ACCOUNT_KEYS?: string;
  /** JSON map of allowlisted test-only provider binding references to runtime secret values. */
  SOCIETY_PAYMENT_TEST_SECRET_BINDINGS?: string;
  /** JSON map of allowlisted live-only provider binding references to runtime secret values. */
  SOCIETY_PAYMENT_LIVE_SECRET_BINDINGS?: string;
  /** Independently retained monotonic restore epoch; must be advanced after any DB restore. */
  SOCIETY_PAYMENT_RESTORE_EPOCH?: string;
  /** Explicit external clearance `clear:<epoch>` after outstanding intents are reconciled. */
  SOCIETY_PAYMENT_RESTORE_CLEARANCE?: string;
  TELEGRAM_LINK: string;
  /**
   * Optional. A webhook URL (Slack/Discord/Telegram-bot style: it receives
   * `{text}`) that receives the boot self-test's finding whenever it is not
   * healthy. With this set, a broken production database reports itself by
   * itself instead of waiting for someone to read a log they cannot open.
   */
  DIAGNOSTICS_WEBHOOK_URL?: string;
  /** Optional Community Telegram Bot secret; configure only in Cloudflare. */
  TELEGRAM_BOT_TOKEN?: string;
  /** Public bot username, used only to form an optional deep link. */
  TELEGRAM_BOT_USERNAME?: string;
  /** Optional Telegram webhook secret token; configure only in Cloudflare. */
  TELEGRAM_WEBHOOK_SECRET?: string;
  SITE_URL?: string;
  /**
   * Web Push (system notifications on the phone). Optional: without these the
   * portal still shows in-app notices and raises system notifications while it
   * is open. Set all three to deliver notices while the app is closed.
   *   node scripts/generate-vapid-keys.mjs
   */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** mailto: or https: contact required by the push spec. */
  VAPID_SUBJECT?: string;
  ASSETS?: Fetcher;
  // EmailJS (optional — for email notifications)
  EMAILJS_PUBLIC_KEY?: string;
  /** Encrypted Pages secret when EmailJS Private Key mode is enabled. */
  EMAILJS_PRIVATE_KEY?: string;
  EMAILJS_SERVICE_ID?: string;
  EMAILJS_TEMPLATE_ID_JOIN?: string;
  /** Optional shared template for EmailJS plans with limited template slots. */
  EMAILJS_TEMPLATE_ID_GENERAL?: string;
  EMAILJS_TEMPLATE_ID_CONTACT?: string;
  EMAILJS_TEMPLATE_ID_APPROVAL?: string;
  EMAILJS_TEMPLATE_ID_RESET?: string;
  EMAILJS_TEMPLATE_ID_ACTIVATION?: string;
}
