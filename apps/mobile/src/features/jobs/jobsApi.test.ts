import { fetchJobPage, normalizeJobUrl, useJobSearch } from './jobsApi';

const mockUseInfiniteQuery = jest.fn();
jest.mock('@tanstack/react-query', () => ({
  useInfiniteQuery: (options: unknown) => mockUseInfiniteQuery(options),
}));

const filters = {
  query: 'Designer',
  location: 'Chennai',
  type: '',
  mode: '',
} as const;
const role = {
  url: 'https://www.shine.com/jobs/product-designer/studio-north/123',
  title: 'Product Designer',
  company: 'Studio North',
  location: 'Chennai',
  skills: ['Prototyping'],
};

afterEach(() => {
  jest.restoreAllMocks();
  mockUseInfiniteQuery.mockClear();
});

test('accepts only canonical HTTPS Shine job pages', () => {
  expect(
    normalizeJobUrl(
      'https://shine.com/jobs/product-designer/studio-north/123/?ref=search#job',
    ),
  ).toBe(role.url);
  for (const url of [
    'http://www.shine.com/jobs/product-designer',
    'https://shine.com.example.org/jobs/product-designer',
    'https://user@www.shine.com/jobs/product-designer',
    'https://www.shine.com:8080/jobs/product-designer',
    'https://www.shine.com/jobs/../redirect',
    'https://www.shine.com/job-search/designer-jobs',
    'https://example.org/jobs/product-designer',
  ]) {
    expect(normalizeJobUrl(url)).toBeUndefined();
  }
});

test('posts only the public search fields and drops unusable listings', async () => {
  const request = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({
      jobs: [
        { ...role, skills: ['Prototyping', ' Prototyping ', null] },
        { ...role, url: 'https://example.org/jobs/invalid' },
      ],
      more: true,
    }),
  } as Response);
  const input = {
    ...filters,
    query: ' Designer ',
    accountId: 'not-part-of-search',
  };
  const result = await fetchJobPage(input, 2, new AbortController().signal);
  expect(result).toEqual({ jobs: [role], more: true });
  expect(request).toHaveBeenCalledWith(
    'https://jobs.iyandhiran.tech/api.php?action=search',
    {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ board: 'Shine', filters, page: 2 }),
      signal: expect.any(AbortSignal),
    },
  );
});

test('surfaces the hosted source error even when transport succeeds', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({
      error: 'Shine is unavailable or declined access. Try again later.',
    }),
  } as Response);
  await expect(
    fetchJobPage(filters, 1, new AbortController().signal),
  ).rejects.toThrow('Shine is unavailable');
});

test('filters and deduplicates visible roles while using upstream pages to advance', () => {
  useJobSearch({ ...filters, mode: 'Hybrid' });
  const [query] = mockUseInfiniteQuery.mock.lastCall!;
  const hybridRole = { ...role, url: `${role.url}-hybrid`, mode: 'Hybrid' };
  const firstPage = { jobs: [role], more: true };
  const secondPage = { jobs: [role, hybridRole, hybridRole], more: true };
  expect(query.getNextPageParam(firstPage, [firstPage], 1)).toBe(2);
  expect(query.getNextPageParam(secondPage, [firstPage, secondPage], 2)).toBe(
    3,
  );
  expect(
    query.getNextPageParam(secondPage, [firstPage, secondPage, secondPage], 3),
  ).toBeUndefined();
  const visible = query.select({
    pages: [firstPage, secondPage],
    pageParams: [1, 2],
  });
  expect(visible.pages.map((page: typeof firstPage) => page.jobs)).toEqual([
    [],
    [hybridRole],
  ]);
});

test('preserves Tamil vowel marks when matching search and location', () => {
  useJobSearch({ ...filters, query: 'வேலை', location: 'சென்னை' });
  const [query] = mockUseInfiniteQuery.mock.lastCall!;
  const matching = {
    ...role,
    title: 'வேலை வாய்ப்பு',
    location: 'சென்னை, தமிழ்நாடு',
  };
  const wrongWord = {
    ...matching,
    url: `${role.url}-word`,
    title: 'வலை வடிவமைப்பாளர்',
  };
  const wrongCity = {
    ...matching,
    url: `${role.url}-city`,
    location: 'சின்னை',
  };
  const page = { jobs: [role, wrongWord, wrongCity, matching], more: false };
  expect(
    query.select({ pages: [page], pageParams: [1] }).pages[0].jobs,
  ).toEqual([matching]);
});

test.each([
  ['Bengaluru', 'Bangalore, Karnataka'],
  ['Gurgaon', 'Gurugram, Haryana'],
  ['Delhi', 'New Delhi, India'],
])(
  'recognizes %s as the same location as %s without widening the job search',
  (location, sourceLocation) => {
    useJobSearch({ ...filters, query: 'front-end jobs C++', location });
    const [query] = mockUseInfiniteQuery.mock.lastCall!;
    const matching = {
      ...role,
      title: 'Frontend Developer',
      location: sourceLocation,
      skills: ['C++'],
    };
    const unrelated = {
      ...matching,
      url: `${role.url}-unrelated`,
      skills: ['C#'],
    };
    const page = { jobs: [role, unrelated, matching], more: false };
    expect(
      query.select({ pages: [page], pageParams: [1] }).pages[0].jobs,
    ).toEqual([matching]);
  },
);
