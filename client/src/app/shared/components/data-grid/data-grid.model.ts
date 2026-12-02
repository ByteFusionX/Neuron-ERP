export type DataGridCellType = 'text' | 'number' | 'currency' | 'date' | 'badge';
export type DataGridEditorType = 'text' | 'number' | 'select' | 'date';

export interface DataGridColumn<T = any> {
  key: string;
  label: string;
  type?: DataGridCellType;
  sortable?: boolean;
  visible?: boolean;
  /** Offered in the filter menu only: never drawn as a column or listed in the column menu. */
  filterOnly?: boolean;
  /** Column cannot be hidden from the column menu */
  locked?: boolean;
  width?: string;
  /** Cap the cell's content width; longer text is cut with an ellipsis and shown in full on hover. */
  maxWidth?: string;
  align?: 'left' | 'center' | 'right';
  editable?: boolean;
  editor?: DataGridEditorType;
  editorOptions?: { label: string; value: any }[];
  /** Filter-menu values when they differ from the editable ones (e.g. system-set statuses a user cannot pick). */
  filterOptions?: { label: string; value: any }[];
  /** Map badge value -> tailwind classes */
  badgeClasses?: Record<string, string>;
  /** Text shown inside the badge; the raw value is still used for colour, filters and export. */
  badgeLabel?: (value: any) => string;
  currencyCode?: string;
  /** Footer summary over the filtered rows. Numeric columns only. */
  aggregate?: 'sum' | 'avg';
  /** Extra classes for a body cell, e.g. red text for an overdue date */
  cellClass?: (row: T) => string | null | undefined;
  valueGetter?: (row: T) => any;
}

export interface DataGridBulkAction {
  id: string;
  label: string;
  variant?: 'default' | 'primary' | 'danger';
}

export interface DataGridRowAction<T = any> {
  id: string;
  label: string;
  variant?: 'default' | 'danger';
  /** Draw a separator above this item */
  divider?: boolean;
  /** Hide the action for specific rows */
  hidden?: (row: T) => boolean;
  /** Show the action greyed out and unclickable for specific rows */
  disabled?: (row: T) => boolean;
  /** Tooltip shown on a disabled action */
  disabledReason?: string;
  /** Also show as an icon button on row hover, so common actions skip the menu */
  quick?: boolean;
  /** Keep the quick button visible without hovering the row (and on touch devices) */
  persistent?: boolean;
  /** Include this action in the overflow menu. Defaults to true. */
  menu?: boolean;
  /** app-dp-icon name used by the quick button */
  icon?: string;
  /** Show as an icon button in the detail panel's top bar for the open record. Defaults to `quick`. */
  panel?: boolean;
  /** Show a small attention dot on the quick button for rows where this returns true */
  badge?: (row: T) => boolean;
}

export interface DataGridRowActionEvent<T = any> {
  action: DataGridRowAction<T>;
  row: T;
}

export interface DataGridDetailTab {
  id: string;
  label: string;
  icon?: string;
}

export interface DataGridCellEditEvent<T = any> {
  row: T;
  column: DataGridColumn<T>;
  oldValue: any;
  newValue: any;
}

export interface DataGridBulkActionEvent<T = any> {
  action: DataGridBulkAction;
  rows: T[];
}

export interface DataGridSortState {
  key: string | null;
  direction: 'asc' | 'desc' | null;
}

export type DataGridFilterOperator =
  | 'contains' | 'notContains' | 'is' | 'isNot' | 'eq' | 'neq' | 'gt' | 'lt' | 'before' | 'after' | 'on' | 'notOn' | 'empty'
  /** Sent to the server only: two days picked with "on", read as an inclusive range. */
  | 'between';

export interface DataGridFilter {
  id: number;
  key: string;
  op: DataGridFilterOperator;
  value: any;
  /** OR'd with the filter before it. Consecutive OR'd filters form a group; groups are AND'd together. */
  or?: boolean;
}

/** Query state emitted by `queryChange` when the grid runs in server-side mode. */
export interface DataGridQuery {
  search: string;
  filters: DataGridFilter[];
  sort: DataGridSortState;
  page: number;
  pageSize: number;
  viewId: string;
}

export interface DataGridToast {
  id: number;
  message: string;
  variant: 'success' | 'error' | 'info';
}

/** One step in the trail above the grid title. Omit `link` for a non-navigable step. */
export interface DataGridBreadcrumb {
  label: string;
  link?: string | any[];
}

/**
 * A tab above the grid ("All", "My enquiries", "Overdue"). Built-in views come from the host; views the
 * user saves from the toolbar are `custom` and carry the search/filter/sort/column state they were saved with.
 */
export interface DataGridView<T = any> {
  id: string;
  label: string;
  /** Client-side rows of this view. Omit for "All", or when the host loads the view from the API. */
  predicate?: (row: T) => boolean;
  /** Count shown on the tab. Defaults to the predicate match count; pass it for server-paged modules. */
  count?: number;
  /** Hide the count badge — for server-paged views whose total is unknown while another view is active. */
  hideCount?: boolean;
  /** Never show the "View" filter pill when this view is active. */
  hidePill?: boolean;
  /** Host-managed tab that shows a close button; the host removes it on `viewClose`. */
  closable?: boolean;
  sort?: DataGridSortState;
  custom?: boolean;
  /** Built-in view a custom view was saved from; its predicate still applies. */
  baseViewId?: string;
  searchTerm?: string;
  filters?: DataGridFilter[];
  columns?: { key: string; visible: boolean }[];
  /** Server-paged grids: last known row count of a custom view, so its tab shows a count before it is opened. */
  savedCount?: number;
}

/** A page total shown in the grid footer, left of the pagination buttons. */
export interface DataGridFooterTotal {
  label: string;
  value: string;
}
