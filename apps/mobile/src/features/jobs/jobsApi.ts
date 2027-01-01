import { useInfiniteQuery } from '@tanstack/react-query';

export const JOB_FINDER_URL = 'https://jobs.iyandhiran.tech/';

export type JobSearchFilters = {
  query: string;
  location: string;
  type: '' | 'Full-time';
  mode: '' | 'Hybrid' | 'Remote';
};

export type JobListing = {
  url: string;
  title: string;
  company: string;
  location: string;
  type?: string;
  mode?: string;
  experience?: string;
  salary?: string;
  description?: string;
  skills: string[];
};

type JobPage = { jobs: JobListing[]; more: boolean };

function readText(value: unknown, limit = 240) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function normalizedFilters({
  query,
  location,
  type,
  mode,
}: JobSearchFilters): JobSearchFilters {
  return {
    query: readText(query, 120),
    location: readText(location, 120),
    type: type === 'Full-time' ? type : '',
    mode: mode === 'Hybrid' || mode === 'Remote' ? mode : '',
  };
}

const searchFillerWords = new Set(['job', 'jobs', 'in', 'at', 'for', 'and']);

function searchableText(text: string) {
  return text
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ')
    .trim()
    .replace(/\bbengaluru\b/g, 'bangalore')
    .replace(/\bgurugram\b/g, 'gurgaon')
    .replace(/\bnew delhi\b/g, 'delhi')
    .replace(/\bfront end\b/g, 'frontend')
    .replace(/\bback end\b/g, 'backend')
    .replace(/\bfull stack\b/g, 'fullstack');
}

export function normalizeJobUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  const match =
    /^https:\/\/(?:www\.)?shine\.com(\/jobs\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)\/?(?:[?#][^\s]*)?$/i.exec(
      value.trim(),
    );
  return match ? `https://www.shine.com${match[1]}` : undefined;
}

export function normalizeJobListing(value: unknown): JobListing | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const url = normalizeJobUrl(row.url);
  const title = readText(row.title);
  const company = readText(row.company);
  if (!url || !title || !company) return undefined;
  return {
    url,
    title,
    company,
    location: readText(row.location),
    type: readText(row.type) || undefined,
    mode: readText(row.mode) || undefined,
    experience: readText(row.experience) || undefined,
    salary: readText(row.salary) || undefined,
    description: readText(row.description, 12_000) || undefined,
    skills: Array.isArray(row.skills)
      ? [
          ...new Set(
            row.skills
              .slice(0, 40)
              .map(skill => readText(skill, 90))
              .filter(Boolean),
          ),
        ]
      : [],
  };
}

export async function fetchJobPage(
  filters: JobSearchFilters,
  page: number,
  signal: AbortSignal,
): Promise<JobPage> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 18_000);

  try {
    const response = await fetch(`${JOB_FINDER_URL}api.php?action=search`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        board: 'Shine',
        filters: normalizedFilters(filters),
        page,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('JobFinder is temporarily unavailable.');
    const body: unknown = await response.json().catch(() => undefined);
    if (!body || typeof body !== 'object') {
      throw new Error('JobFinder returned an unreadable response.');
    }
    const data = body as Record<string, unknown>;
    const error = readText(data.error);
    if (error) throw new Error(error);
    if (!Array.isArray(data.jobs) || typeof data.more !== 'boolean') {
      throw new Error('JobFinder returned an unreadable response.');
    }
    const jobs = data.jobs.flatMap(value => {
      const job = normalizeJobListing(value);
      return job ? [job] : [];
    });
    if (data.jobs.length > 0 && jobs.length === 0) {
      throw new Error('JobFinder returned no usable job listings.');
    }
    return { jobs, more: data.more };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function useJobSearch(filters: JobSearchFilters) {
  const search = normalizedFilters(filters);
  return useInfiniteQuery({
    queryKey: ['job-finder', search],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => fetchJobPage(search, pageParam, signal),
    getNextPageParam: (page, pages, pageNumber) => {
      if (!page.more || pageNumber >= 10_000) return undefined;
      const priorUrls = new Set(
        pages
          .slice(0, -1)
          .flatMap(previous => previous.jobs.map(job => job.url)),
      );
      return page.jobs.some(job => !priorUrls.has(job.url))
        ? pageNumber + 1
        : undefined;
    },
    // Check the returned values because the public reader can widen a search.
    // Keep upstream pagination independent of the visible matches.
    select: data => {
      const terms = searchableText(search.query)
        .split(' ')
        .filter(term => term && !searchFillerWords.has(term));
      const location = searchableText(search.location);
      const seen = new Set<string>();
      return {
        ...data,
        pages: data.pages.map(page => ({
          ...page,
          jobs: page.jobs.filter(job => {
            if (
              seen.has(job.url) ||
              (search.type &&
                job.type?.toLowerCase() !== search.type.toLowerCase()) ||
              (search.mode &&
                job.mode?.toLowerCase() !== search.mode.toLowerCase()) ||
              (location &&
                location !== 'india' &&
                !` ${searchableText(job.location)} `.includes(` ${location} `))
            )
              return false;
            if (terms.length) {
              const words = searchableText(
                [
                  job.title,
                  job.company,
                  job.location,
                  ...job.skills,
                  job.description ?? '',
                ].join(' '),
              ).split(' ');
              if (
                !terms.every(term =>
                  words.some(
                    word =>
                      word === term ||
                      (term.length >= 4 && word.startsWith(term)),
                  ),
                )
              ) {
                return false;
              }
            }
            seen.add(job.url);
            return true;
          }),
        })),
      };
    },
    meta: { persist: false },
    staleTime: 60_000,
    retry: false,
  });
}
