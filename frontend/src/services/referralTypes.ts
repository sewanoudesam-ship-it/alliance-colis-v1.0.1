export const REFERRAL_PAGE_SIZE = 50;

export type ReferralPage<T> = {
  items: T[];
  offset: number;
  limit: number;
  total: number | null;
  hasMore: boolean;
};

export type ReferralDataset<T> = ReferralPage<T> & {
  available: boolean;
  error?: string;
};

export function makeReferralPage<T>(items: T[], offset: number, limit: number, total: number | null): ReferralPage<T> {
  const safeTotal = typeof total === "number" ? total : null;
  return {
    items,
    offset,
    limit,
    total: safeTotal,
    hasMore: safeTotal === null ? items.length === limit : offset + items.length < safeTotal,
  };
}

export function referralError(error: { message?: string } | null | undefined, fallback: string): Error {
  return new Error(error?.message?.trim() || fallback);
}

export function emptyReferralDataset<T>(error: string): ReferralDataset<T> {
  return {
    items: [],
    offset: 0,
    limit: REFERRAL_PAGE_SIZE,
    total: null,
    hasMore: false,
    available: false,
    error,
  };
}
