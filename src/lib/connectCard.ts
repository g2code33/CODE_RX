// The Connect Card's data, and the tiny event bridge that opens it.
//
// One structured source for every detail that appears on the card, the footer
// and the downloadable contact file. Nothing here is a literal in a component:
// PHANTOM edits `links` in the site editor and all three follow.

import { getLink } from '../data/editorSchema';

const EVENT = 'coderx:connect-card';

export interface ContactChannel {
  id: string;
  /** What the row is: a call, a message, an email, a place to visit. */
  kind: 'phone' | 'whatsapp' | 'email' | 'website' | 'telegram';
  label: string;
  /** What the visitor reads. */
  display: string;
  /** Where the row goes. */
  href: string;
  /** Opens somewhere else (so it gets rel="noopener"). */
  external: boolean;
}

const digitsOnly = (value: string) => value.replace(/[^\d+]/g, '');
const telHref = (value: string) => `tel:${digitsOnly(value)}`;

/** A phone number as an international `wa.me` link, or '' when it is not one. */
const whatsappHref = (value: string) => {
  const digits = value.replace(/\D/g, '');
  if (/^https?:\/\//i.test(value)) return value;
  return digits.length >= 9 ? `https://wa.me/${digits}` : '';
};

/**
 * The card's contact rows, in the order the printed card lists them, built from
 * the published `links`. A row whose detail is empty is omitted rather than
 * rendered blank — an empty card row is worse than no row.
 */
export const connectCardChannels = (links?: Record<string, string>): ContactChannel[] => {
  const phoneOne = getLink(links, 'footer.phoneOne', '');
  const phoneTwo = getLink(links, 'footer.phoneTwo', '');
  const email = getLink(links, 'footer.email', '');
  const emailDirect = getLink(links, 'footer.emailDirect', '');
  const whatsapp = getLink(links, 'footer.whatsapp', '');
  const site = getLink(links, 'footer.site', '');
  const telegram = getLink(links, 'footer.telegram', '');

  const channels: ContactChannel[] = [];
  if (phoneOne) channels.push({ id: 'phone-one', kind: 'phone', label: 'Call', display: phoneOne, href: telHref(phoneOne), external: false });
  if (whatsapp) {
    channels.push({
      id: 'whatsapp', kind: 'whatsapp', label: 'WhatsApp',
      display: whatsappHref(whatsapp) === whatsapp ? 'Message us on WhatsApp' : whatsapp,
      href: whatsapp, external: true,
    });
  }
  if (phoneTwo) channels.push({ id: 'phone-two', kind: 'phone', label: 'Call — second line', display: phoneTwo, href: telHref(phoneTwo), external: false });
  if (email) channels.push({ id: 'email', kind: 'email', label: 'Email', display: email, href: `mailto:${email}`, external: false });
  if (emailDirect) channels.push({ id: 'email-direct', kind: 'email', label: 'Email — direct', display: emailDirect, href: `mailto:${emailDirect}`, external: false });
  if (site) {
    const url = /^https?:\/\//i.test(site) ? site : `https://${site}`;
    channels.push({ id: 'site', kind: 'website', label: 'Website', display: site.replace(/^https?:\/\//i, ''), href: url, external: true });
  }
  if (telegram) channels.push({ id: 'telegram', kind: 'telegram', label: 'Telegram community', display: 'Join the group', href: telegram, external: true });
  return channels;
};

/**
 * The same people as one downloadable contact card. Built from the published
 * details at the moment of the click, so the file never carries a stale number.
 */
export const contactVCard = (links?: Record<string, string>): string => {
  const phoneOne = getLink(links, 'footer.phoneOne', '');
  const phoneTwo = getLink(links, 'footer.phoneTwo', '');
  const email = getLink(links, 'footer.email', '');
  const emailDirect = getLink(links, 'footer.emailDirect', '');
  const site = getLink(links, 'footer.site', '');
  const country = getLink(links, 'footer.country', 'Ghana');

  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Code Rx Society',
    'ORG:Code Rx Society',
    'TITLE:Coding the Future of Pharmacy',
  ];
  if (phoneOne) lines.push(`TEL;TYPE=CELL:${digitsOnly(phoneOne)}`);
  if (phoneTwo) lines.push(`TEL;TYPE=CELL:${digitsOnly(phoneTwo)}`);
  if (email) lines.push(`EMAIL;TYPE=WORK:${email}`);
  if (emailDirect) lines.push(`EMAIL;TYPE=HOME:${emailDirect}`);
  if (site) lines.push(`URL:${/^https?:\/\//i.test(site) ? site : `https://${site}`}`);
  lines.push(`ADR;TYPE=WORK:;;;;;;${country}`, 'END:VCARD');
  return lines.join('\r\n');
};

/** Downloads the contact card as a .vcf file. */
export const saveContactCard = (links?: Record<string, string>): void => {
  const blob = new Blob([contactVCard(links)], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'CodeRx-Society.vcf';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const openConnectCard = (): void => {
  window.dispatchEvent(new Event(EVENT));
};

export const onOpenConnectCard = (handler: () => void): (() => void) => {
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
};
