import { UrlFilterSpec } from 'src/app/shared/components/filter-bar/url-filters';

/** Presale grid filters as URL params; the List and Report tabs both read and write these. */
export const PRESALE_URL_FILTERS: UrlFilterSpec[] = [
  { key: 'sentToPresale', date: true },
  { key: 'customerName', param: 'customer' },
  { key: 'assignedBy', param: 'salesPerson' },
  { key: 'assignedTo', param: 'presale' },
  { key: 'department', param: 'department' },
];
