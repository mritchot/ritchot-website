/** Shared helpers for the writing collection: ordering, slugs, URLs, dates. */
import { getCollection, type CollectionEntry } from 'astro:content';

export { feedHtml } from './feed-html';

export type Writing = CollectionEntry<'writing'>;

export const slugOf = (entry: Writing): string => entry.data.slug ?? entry.id;

export const urlOf = (entry: Writing): string => `/writing/${slugOf(entry)}/`;

export async function sortedWriting(): Promise<Writing[]> {
  const entries = await getCollection('writing');
  return entries.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export const formatDate = (d: Date): string =>
  d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Feeds with silently empty bodies are worse than a failed build: a
 * content-layer change that stops populating rendered HTML fails loudly. */
export function renderedHtml(entry: Writing): string {
  const html = entry.rendered?.html;
  if (!html) {
    throw new Error(`writing entry "${entry.id}" has no rendered HTML — feeds would ship empty bodies`);
  }
  return html;
}

/** "15 Dec 2026": the compact form for margins and mobile meta lines,
 * always with a three-letter month (en-GB gives "Sept"). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatShortDate = (d: Date, withYear = true): string =>
  `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${withYear ? ` ${d.getUTCFullYear()}` : ''}`;

export const typeLabel = (type: Writing['data']['type']): string =>
  type.charAt(0).toUpperCase() + type.slice(1);
