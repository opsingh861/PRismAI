type QueryValue = string | number | undefined;

const toISO = (value: Date): string => value.toISOString();

const resolveDefaultRange = (): { start: string; end: string } => {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { start: toISO(start), end: toISO(end) };
};

const createUrl = (path: string, query: Record<string, QueryValue>): string => {
  const base = import.meta.env.VITE_ANALYTICS_API_BASE_URL ?? '';
  const url = new URL(path, base.length > 0 ? base : window.location.origin);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
};

export const fetchJson = async <TData>(
  path: string,
  query: Record<string, QueryValue> = {}
): Promise<TData> => {
  const { start, end } = resolveDefaultRange();
  const requestUrl = createUrl(path, { bucket: 'day', start, end, ...query });
  const response = await fetch(requestUrl, {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`Analytics API request failed (${response.status})`);
  }

  return (await response.json()) as TData;
};
