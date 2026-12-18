import { getCollection, type CollectionEntry } from 'astro:content';

export type Project = CollectionEntry<'projects'>;

export const slugOf = (entry: Project): string => entry.id;
export const urlOf = (entry: Project): string => `/projects/${slugOf(entry)}/`;

/** All projects, newest first. */
export async function sortedProjects(): Promise<Project[]> {
  const entries = await getCollection('projects');
  return entries.sort((a, b) => b.data.published.valueOf() - a.data.published.valueOf());
}

/** The homepage's selected project: the lowest weight. */
export async function selectedProject(): Promise<Project | undefined> {
  const entries = await getCollection('projects');
  return entries.sort((a, b) => a.data.weight - b.data.weight)[0];
}

export const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
