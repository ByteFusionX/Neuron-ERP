import { HttpEventType } from '@angular/common/http';
import { dealSheetPriceDetails } from 'src/app/shared/utils/deal-pricing.util';
import { AsyncPipe, DatePipe, DecimalPipe, NgClass, NgFor, NgIf, NgSwitch, NgSwitchCase } from '@angular/common';
import { Component, ViewChild, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, Observable, Subscription, firstValueFrom, switchMap, take, map, catchError, of, filter } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import * as FileSaver from 'file-saver';

import { CustomerService } from 'src/app/core/services/customer/customer.service';
import { ProfileService } from 'src/app/core/services/profile/profile.service';
import { JobService } from 'src/app/core/services/job/job.service';
import { ProformaInvoice, ProformaInvoiceService } from 'src/app/core/services/proforma-invoice.service';
import { DetailTimelineComponent } from 'src/app/shared/components/detail-panel/detail-timeline.component';
import { AuditLogService } from 'src/app/core/services/audit-log.service';
import { toTimelineEntries } from 'src/app/shared/utils/audit-timeline.util';
import { DetailTimelineEntry } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { JobHistoryService } from 'src/app/core/services/job/job-history.service';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { ConfirmDialogService } from 'src/app/shared/components/confirm-dialog';
import { ModalService } from 'src/app/shared/components/modal';
import { QuotationService } from 'src/app/core/services/quotation/quotation.service';
import { QuoteNoteModalComponent, QuoteNoteModalResult } from 'src/app/modules/quotations/pages/quote-notes/quote-note-modal.component';
import { QuoteNotesPanelComponent } from 'src/app/modules/quotations/pages/quote-notes/quote-notes-panel.component';
import { AllocateTypeModalComponent, AllocateTypeResult } from '../allocate-type-modal/allocate-type-modal.component';
import { TransferProcurementPersonComponent, TransferProcurementPersonResult } from '../transfer-procurement-person/transfer-procurement-person.component';

import { DataGridComponent } from 'src/app/shared/components/data-grid/data-grid.component';
import {
  DataGridBreadcrumb, DataGridBulkAction, DataGridBulkActionEvent, DataGridColumn, DataGridFooterTotal,
  DataGridDetailTab, DataGridQuery, DataGridRowAction, DataGridRowActionEvent, DataGridView
} from 'src/app/shared/components/data-grid/data-grid.model';
import { DetailOverviewComponent } from 'src/app/shared/components/detail-panel/detail-overview.component';
import { DetailDocumentsComponent } from 'src/app/shared/components/detail-panel/detail-documents.component';
import { DetailTableComponent } from 'src/app/shared/components/detail-panel/detail-table.component';
import { DetailOverviewSection, DetailDocument, DetailTableColumn, DetailFootRow } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { DetailTone } from 'src/app/shared/components/detail-panel/detail-tone';
import { ActionButtonComponent } from 'src/app/shared/components/action-button/action-button.component';
import { ViewToggleComponent } from 'src/app/shared/components/view-toggle/view-toggle.component';
import { NumberFormatterPipe } from 'src/app/shared/pipes/numFormatter.pipe';

import { STATUS_TONE_CLASSES, StatusTone } from 'src/app/shared/components/status-indicator/status-tone';
import { StatusChangeModalComponent, StatusChangeResult } from 'src/app/shared/components/status-change-modal/status-change-modal.component';
import { allocateStatus, filterJob, getJob, JobStatus, JobTable } from 'src/app/shared/interfaces/job.interface';
import { JobWorkflowTimeline, TimelineEvent } from 'src/app/shared/interfaces/job-history.interface';
import { environment } from 'src/environments/environment';

import { filtersToParams, listFiltersToParams, listParamsToFilters, splitMultiValues, UrlFilterSpec } from 'src/app/shared/components/filter-bar/url-filters';
import { DataGridFilter } from 'src/app/shared/components/data-grid/data-grid.model';
/** Job grid filters the Report tab shares through the URL (same param names the report reads). */
export const JOB_URL_FILTERS: UrlFilterSpec[] = [
  { key: 'createdDate', date: true },
  { key: 'salesPerson', param: 'salesPerson' },
  { key: 'customerName', param: 'customer' },
  { key: 'department', param: 'department' },
];
import { DEFAULT_CURRENCY } from '../../../../shared/constants/currency';
const ALLOCATE_STATUS_LABELS: Record<string, string> = {
  [allocateStatus.Pending]: 'Pending',
  [allocateStatus.OpenToWork]: 'Open To Work',
  [allocateStatus.WorkInProgress]: 'In Progress',
  [allocateStatus.Completed]: 'Completed',
  [allocateStatus.OnHold]: 'On Hold',
  [allocateStatus.Lost]: 'Lost',
};
const JOB_STATUS_TONES: Record<string, StatusTone> = {
  [JobStatus.WorkInProgress]: 'progress',
  [JobStatus.Delivered]: 'info',
  [JobStatus.partiallyDelivered]: 'warning',
  [JobStatus.partiallyInvoiced]: 'warning',
  [JobStatus.invoiced]: 'info',
  [JobStatus.completed]: 'success',
  [JobStatus.onHold]: 'warning',
  [JobStatus.cancelled]: 'danger',
};
/** Colour of each step of the one-word Status (worked out by the server, display only). */
const JOURNEY_TONES: Record<string, StatusTone> = {
  'Pending': 'warning', 'Open To Work': 'info', 'In Progress': 'progress',
  'PR Raised': 'progress', 'PR Approved': 'progress',
  'Partially Ordered': 'info', 'Ordered': 'info',
  'Partially Received': 'info', 'Received': 'info',
  'Partially Delivered': 'info', 'Delivered': 'info',
  'Project In Progress': 'progress', 'Project Completed': 'info',
  'AMC In Progress': 'progress', 'AMC Completed': 'info',
  'Partially Invoiced': 'info', 'Invoiced': 'info',
  'Completed': 'success', 'On Hold': 'warning', 'Cancelled': 'danger', 'Lost': 'danger',
  'Duplicate': 'danger',
};
/** Journey steps between In Progress and Completed, where the project status is shown alongside. */
const IN_FLIGHT_STEPS = new Set([
  'In Progress', 'PR Raised', 'PR Approved', 'Partially Ordered', 'Ordered', 'Partially Received', 'Received',
  'Partially Delivered', 'Delivered', 'Partially Invoiced', 'Invoiced',
]);
const PROJECT_LABELS = ['Project', 'AMC'].flatMap((k) => ['Pending', 'In Progress', 'Completed', 'Lost', 'Rejected'].map((s) => `${k} ${s}`));
/** Stored value stays 'Work In Progress'; only the wording on screen changes. */
/** Not a stored job status: picking it in the status modal runs the mark-lost flow. */
const LOST_STATUS = 'Lost';
/** Why a job is held. Only advance payment sends it to Finance > Invoices > New Jobs. */
const holdChoices = (allowAdvance: boolean) => ({
  label: 'Hold reason',
  options: [
    ...(allowAdvance ? [{ label: 'Advance payment', value: 'advance-payment', description: 'Sends the job to Finance > Invoices > New Jobs for a proforma; returns to Pending once paid.', reasonOptional: true }] : []),
    { label: 'Other', value: 'other', description: 'Held with a note. Does not appear in Finance invoices.' },
  ],
});
/** Statuses set by hand, named by allocate status (values match the matching JobStatus where one exists). */
const MANUAL_STATUSES: readonly string[] = [allocateStatus.Pending, allocateStatus.OnHold,allocateStatus.Completed, LOST_STATUS];
const jobStatusLabel = (v: unknown): string => (v === JobStatus.WorkInProgress ? 'In Progress' : v ? String(v) : '—');
const allocateStatusLabel =(v: unknown): string => ALLOCATE_STATUS_LABELS[String(v)] ?? (v ? String(v) : '—');
/** List-only filter columns the Report tab also offers, so a status filter shows (and can be changed) on both tabs. */
export const JOB_REPORT_EXTRA_COLUMNS: DataGridColumn[] = [
  { key: 'allocateStatus', label: 'Allocate Status', filterOptions: Object.entries(ALLOCATE_STATUS_LABELS).map(([value, label]) => ({ value, label })) } as DataGridColumn,
  { key: 'status', label: 'Job Status', filterOptions: Object.values(JobStatus).map((s) => ({ value: s, label: jobStatusLabel(s) })) } as DataGridColumn,
];

type WorkflowState = { status: 'loading' | 'ready' | 'error'; timeline: JobWorkflowTimeline | null };

const DEFAULT_PAGE_SIZE = 15;
const PAGE_SIZES = [5, 15, 30, 50];

import { FileService } from 'src/app/core/services/file.service';
import { FormPromptService } from 'src/app/shared/components/form-prompt-modal/form-prompt.service';
@Component({
  selector: 'app-job-list',
  templateUrl: './job-list.component.html',
  styleUrls: ['./job-list.component.css'],
  providers: [NumberFormatterPipe, DatePipe],
  imports: [
    NgIf, NgFor, NgClass, NgSwitch, NgSwitchCase, AsyncPipe, DatePipe, DecimalPipe,
    DataGridComponent, DetailOverviewComponent, DetailDocumentsComponent, ActionButtonComponent, ViewToggleComponent,
    DetailTimelineComponent, DetailTableComponent, QuoteNotesPanelComponent,
  ],
})
export class JobListComponent {
  private fileOpener = inject(FileService);
  readonly itemColumns: DetailTableColumn[] = [
    { key: 'item', label: 'Item', type: 'html', truncate: true },
    { key: 'qty', label: 'Qty', type: 'number' },
    { key: 'price', label: 'Price', type: 'currency' },
    { key: 'sellingPrice', label: 'Selling Price', type: 'currency' },
    { key: 'amount', label: 'Amount', type: 'currency' },
  ];

  itemRows(row: getJob): Record<string, any>[] {
    const items = ((row.quotation?.dealData as any)?.updatedItems ?? []) as any[];
    const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return items.flatMap((item) =>
      (item.itemDetails ?? [])
        .filter((d: any) => d.dealSelected)
        .flatMap((d: any) => [
          {
            item: esc(d.detail),
            qty: d.quantity,
            price: d.unitCost,
            sellingPrice: d.unitSellingPrice,
            amount: (d.quantity ?? 0) * (d.unitSellingPrice ?? 0),
          },
          // Parts of a split line follow it as sub rows; their cost is already inside the line's.
          ...(d.components ?? []).map((c: any) => ({
            _sub: true,
            item: esc(c.description),
            qty: (Number(c.quantity) || 0) * (Number(d.quantity) || 0),
            price: c.unitCost,
          })),
        ]),
    );
  }

  itemFootRows(row: getJob): DetailFootRow[] {
    const subtotal = this.itemRows(row).reduce((sum, r) => sum + (Number(r['amount']) || 0), 0);
    const d = (row.quotation?.dealData as any) ?? {};
    const customerDiscount = ((d.additionalCosts ?? []) as any[])
      .filter((c) => c.type === 'Customer Discount')
      .reduce((sum, c) => sum + (Number(c.value) || 0), 0);
    const discount = (Number(d.totalDiscount) || 0) + customerDiscount;
    const cell = (value: number) => ({ amount: { value, format: 'currency' as const } });
    return [
      { label: 'Total', cells: cell(subtotal) },
      { label: 'Discount', cells: cell(discount) },
      { label: 'Net Total', emphasis: true, cells: cell(Math.max(subtotal - discount, 0)) },
    ];
  }

  @ViewChild('grid') grid?: DataGridComponent<getJob>;

  rows: getJob[] = [];
  columns: DataGridColumn<getJob>[] = [];
  rowActions: DataGridRowAction<getJob>[] = [];
  // Duplicates only show in All and Duplicate.
  private static readonly NOT_DUP_FILTER = { id: 2, key: 'isDuplicate' as any, op: 'eq' as const, value: false };
  views: DataGridView<getJob>[] = [
    { id: 'all', label: 'All', filters: [] },
    { id: 'pending', label: 'Pending', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.Pending }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'open-to-work', label: 'Open To Work', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.OpenToWork }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'in-progress', label: 'In Progress', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.WorkInProgress }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'completed', label: 'Completed', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.Completed }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'on-hold', label: 'On Hold', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.OnHold }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'lost', label: 'Lost', filters: [{ id: 1, key: 'allocateStatus', op: 'eq', value: allocateStatus.Lost }, JobListComponent.NOT_DUP_FILTER] },
    { id: 'duplicate', label: 'Duplicate', filters: [{ id: 1, key: 'isDuplicate' as any, op: 'eq', value: true }] },
  ];
  bulkActions: DataGridBulkAction[] = [];
  breadcrumbs: DataGridBreadcrumb[] = [{ label: 'Home', link: '/' }, { label: 'Job Sheet' }];

  detailLoading = false;
  detailTabs: DataGridDetailTab[] = [
    { id: 'overview', label: 'Details', icon: 'info' },
    { id: 'items', label: 'Items', icon: 'card' },
    { id: 'notes', label: 'Notes', icon: 'chat' },
    { id: 'comments', label: 'Comments', icon: 'chat' },
    { id: 'documents', label: 'Documents', icon: 'files' },
    { id: 'workflow', label: 'Workflow', icon: 'activity' },
    { id: 'history', label: 'History', icon: 'clock' },
  ];

  statusLabel = allocateStatusLabel;
  readonly journeyBadgeClasses: Record<string, string> = Object.fromEntries(
    Object.entries(JOURNEY_TONES).flatMap(([s, tone]) => {
      const cls = STATUS_TONE_CLASSES[tone].pill + ' border';
      const combos = IN_FLIGHT_STEPS.has(s) ? PROJECT_LABELS.map((p) => [`${s} · ${p}`, cls] as [string, string]) : [];
      return [[s, cls] as [string, string], ...combos];
    }),
  );
  /** One status for the user; falls back to the allocate status until the server sends the journey.
   *  While the job is between In Progress and Completed, the project/AMC status is added: "Delivered · Project In Progress". */
  displayStatus = (r: getJob): string => {
    const base = r.journeyStatus || allocateStatusLabel(r.allocateStatus);
    if (!r.projectStatus || !IN_FLIGHT_STEPS.has(base)) return base;
    return `${base} · ${r.projectStatus}`;
  };

  jobTitle = (r: getJob) => r.jobId ?? '';
  jobSubtitle = (r: getJob) => r.clientDetails?.companyName ?? '';

  readonly allocateStatusBadgeClasses: Record<string, string> = {
    [allocateStatus.Pending]: 'bg-amber-50 text-amber-700 ring-amber-200 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900 dark:border-amber-900',
    [allocateStatus.OpenToWork]: 'bg-sky-50 text-sky-700 ring-sky-200 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900 dark:border-sky-900',
    [allocateStatus.WorkInProgress]: 'bg-violet-50 text-violet-700 ring-violet-200 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900 dark:border-violet-900',
    [allocateStatus.Completed]: 'bg-emerald-50 text-emerald-700 ring-emerald-200 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900 dark:border-emerald-900',
    [allocateStatus.OnHold]: 'bg-orange-50 text-orange-700 ring-orange-200 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:ring-orange-900 dark:border-orange-900',
    [allocateStatus.Lost]: 'bg-red-50 text-red-700 ring-red-200 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900 dark:border-red-900',
  };

  isLoading = true;
  isFiltered = false;
  isSuperAdmin = false;
  canAllocateJobs = false;
  canTransferProcurementPerson = false;
  canUpdateJobStatus = false;

  total = 0;
  totalLpoValue = 0;

  /** LPO value summed over the jobs on the current page. */
  get pageTotals(): DataGridFooterTotal[] {
    const total = (this.rows ?? []).reduce((t, r) => t + (Number(r.lpoValue) || 0), 0);
    const cost = (this.rows ?? []).reduce((t, r) => t + this.costQar(r), 0);
    return [
      { label: 'Total Cost', value: `${this.numberFormat.transform(cost)} QAR` },
      { label: 'Total LPO', value: `${this.numberFormat.transform(total)} QAR` },
    ];
  }

  /** Deal cost in QAR, converted with the same rate the server used for this job's LPO value. */
  costQar(r: getJob): number {
    const d = (r.quotation?.dealData as any) ?? {};
    const price = dealSheetPriceDetails(d.updatedItems, d.additionalCosts, d.totalDiscount);
    const cur = d.currency ?? (r.quotation as any)?.currency;
    if (cur !== 'USD') return price.totalCost;
    const rate = Number(d.exchangeRate ?? (r.quotation as any)?.exchangeRate)
      || (price.totalSellingPrice ? (Number(r.lpoValue) || 0) / price.totalSellingPrice : 0);
    return price.totalCost * rate;
  }
  activeViewId = 'all';
  page = 1;
  row = DEFAULT_PAGE_SIZE;
  gridFilters: { key: string; op: string; value?: unknown; or?: boolean }[] = [];
  searchQuery = '';
  sortKey: string | null = null;
  sortDir: 'asc' | 'desc' | null = null;
  selectedEmployee: string | null = null;
  /** Slice handed over from the report (or a shared link); the grid has no control for these, so a banner shows and clears them. */
  scope: { customer: string | null; department: string | null; fromDate: string | null; toDate: string | null } = { customer: null, department: null, fromDate: null, toDate: null };

  private confirm = inject(ConfirmDialogService);
  private auditLog = inject(AuditLogService);
  private modal = inject(ModalService);
  private quoteService = inject(QuotationService);
  private matDialog = inject(MatDialog);
  private formPrompt = inject(FormPromptService);
  private _customerService = inject(CustomerService);
  private _profileService = inject(ProfileService);
  private subscriptions = new Subscription();

  constructor(
    private _jobService: JobService,
    private _jobHistoryService: JobHistoryService,
    private _employeeService: EmployeeService,
    private _router: Router,
    private _route: ActivatedRoute,
    private toast: ToastrService,
    private numberFormat: NumberFormatterPipe,
    private datePipe: DatePipe,
  ) {}

  ngOnInit(): void {
    this.checkPrivileges();
    this.buildColumns();
    this.buildRowActions();
    this.loadSalesPersonOptions();

    // The URL is the single source of truth for tab, page, page size and search, so a refresh,
    // a bookmark or the browser Back button restores exactly what the user was looking at.
    this.subscriptions.add(
      this._route.queryParams.subscribe((params) => {
        this.page = Math.max(1, parseInt(params['page'], 10) || 1);
        const row = parseInt(params['row'], 10);
        this.row = PAGE_SIZES.includes(row) ? row : DEFAULT_PAGE_SIZE;
        this.searchQuery = params['search'] || '';
        if (params['open']) this.pendingOpenJobId = params['open'];
        this.activeViewId = this.views.some((v) => v.id === params['view']) ? params['view'] : 'all';
        // Report filters (and older ?employee= links) arrive as params and become ordinary grid filters.
        this.uiFilters = listParamsToFilters({ ...params, salesPerson: params['salesPerson'] || params['employee'] || null }, JOB_URL_FILTERS);
        this.gridFilters = [...this.viewFilters().map((f) => ({ key: f.key, op: f.op, value: f.value })), ...splitMultiValues(this.uiFilters)];
        this.isFiltered = !!(this.searchQuery || this.uiFilters.length);
        if (this.grid) {
          this.grid.activeViewId = this.activeViewId;
          this.grid.page = this.page;
          this.grid.pageSize = this.row;
          this.grid.setQueryState(this.searchQuery, [...this.viewFilters(), ...this.uiFilters]);
        }
        this.getJobs();
      })
    );
  }

  ngAfterViewInit(): void {
    // The grid restores its own saved page size on init; the URL (or the default) wins so the footer matches the rows.
    Promise.resolve().then(() => {
      if (!this.grid) return;
      this.grid.pageSize = this.row;
      this.grid.page = this.page;
      this.grid.setQueryState(this.searchQuery, [...this.viewFilters(), ...this.uiFilters]);
    });
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  private checkPrivileges(): void {
    this.subscriptions.add(
      this._employeeService.employeeData$.subscribe((data) => {
        this.isSuperAdmin = /^superadmin$/i.test(String(data?.category?.role ?? ''));
        this.canAllocateJobs = this.isSuperAdmin || data?.category?.privileges?.jobSheet?.allocateJobs || false;
        this.canTransferProcurementPerson = this.isSuperAdmin || data?.category?.privileges?.jobSheet?.transferProcurementPerson || false;
        // The server lets everyone through unless the role explicitly sets statusUpdate to false; mirror that.
        this.canUpdateJobStatus = this.isSuperAdmin || data?.category?.privileges?.jobSheet?.statusUpdate !== false;
      })
    );
  }

  private buildColumns(): void {
    this.columns = [
      { key: 'updatedDate', label: 'Last Updated', type: 'date', sortable: true, width: '120px' },
      { key: 'createdDate', label: 'Created Date', type: 'date', sortable: true, filterOnly: true, valueGetter: (r) => (r as any).createdDate },
      { key: 'jobId', label: 'Job Id', sortable: true },
      // Status, owner and value come first so they stay in view without horizontal scrolling at ~1500 px.
      // One Status column: allocate status until work starts, then PR → PO → GRN → DN → project → invoice.
      { key: 'journeyStatus', label: 'Status', type: 'badge', valueGetter: (r) => this.displayStatus(r), badgeClasses: this.journeyBadgeClasses },
      // The two stored statuses stay available as filters only.
      {
        key: 'allocateStatus', label: 'Allocate Status', type: 'badge', sortable: true, filterOnly: true,
        badgeClasses: this.allocateStatusBadgeClasses,
        badgeLabel: allocateStatusLabel,
        filterOptions: Object.entries(ALLOCATE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'status', label: 'Job Status', type: 'badge', sortable: true, filterOnly: true, valueGetter: (r) => r.status ?? '',
        badgeClasses: Object.fromEntries(Object.entries(JOB_STATUS_TONES).map(([s, tone]) => [s, STATUS_TONE_CLASSES[tone].pill + ' border'])),
        badgeLabel: jobStatusLabel,
        filterOptions: Object.values(JobStatus).map((s) => ({ value: s, label: jobStatusLabel(s) })),
      },
      { key: 'customerName', label: 'Customer', sortable: true, valueGetter: (r) => r.clientDetails?.companyName },
      { key: 'description', label: 'Subject', sortable: true, valueGetter: (r) => r.quotation?.subject },
      { key: 'procurementPerson', label: 'Allocated To', sortable: true, visible: false, valueGetter: (r) => this.fullName(r.procurementPerson) },
      { key: 'cost', label: 'Total Cost (QAR)', type: 'currency', currencyCode: 'QAR', valueGetter: (r) => this.costQar(r) },
      { key: 'lpoValue', label: 'LPO Value (QAR)', type: 'currency', currencyCode: 'QAR', sortable: true, valueGetter: (r) => r.lpoValue ?? 0 },
      { key: 'salesPerson', label: 'Sales Person', sortable: true, valueGetter: (r) => this.fullName(r.salesPersonDetails?.[0]) },
      { key: 'department', label: 'Department', sortable: true, valueGetter: (r) => r.departmentDetails?.[0]?.departmentName ?? '' },
      { key: 'quoteId', label: 'Quote Id', sortable: true, valueGetter: (r) => r.quotation?.quoteId },
      { key: 'dealId', label: 'Deal Id', sortable: true, valueGetter: (r) => (r.quotation?.dealData as any)?.dealId ?? '' },
      { key: 'paymentTerms', label: 'Payment Terms', valueGetter: (r) => (r.quotation?.dealData as any)?.paymentTerms || '—' },
      { key: 'deadline', label: 'Deadline', type: 'date', valueGetter: (r) => r.deadline },
    ];
  }

  /** Pick lists for the people, customer and department filters (same sources as the quotation list); a failed load leaves a plain text filter. */
  private loadSalesPersonOptions(): void {
    const set = (keys: string[], editorOptions: { label: string; value: any }[]) =>
      (this.columns = this.columns.map((c) => (keys.includes(c.key) ? { ...c, editorOptions } : c)));
    this.subscriptions.add(
      this._employeeService.getAllEmployees().pipe(catchError(() => of([]))).subscribe((people) =>
        set(['salesPerson'], (people ?? []).map((p) => ({ label: `${p.firstName} ${p.lastName}`, value: p._id })))),
    );
    this.subscriptions.add(
      this._employeeService.employeeData$.pipe(
        filter((e) => !!e?._id),
        take(1),
        switchMap((e) => this._customerService.getAllCustomers(e!._id as string, true)),
        catchError(() => of([])),
      ).subscribe((customers) => set(['customerName'], (customers ?? []).map((c) => ({ label: c.companyName, value: c._id })))),
    );
    this.subscriptions.add(
      this._profileService.getDepartments().pipe(catchError(() => of([]))).subscribe((departments) =>
        set(['department'], (departments ?? []).map((d: any) => ({ label: d.departmentName, value: d._id })))),
    );
  }

  private buildRowActions(): void {
    this.rowActions = [
      { id: 'detailView', label: 'Detail View', icon: 'eye', quick: true },
      {
        id: 'status', label: 'Update status', icon: 'pencil', quick: true,
        hidden: (r) => !this.canChangeStatus(r),
      },
      {
        id: 'allocate', label: 'Allocate', icon: 'refresh', quick: true,
        hidden: (r) => !this.canAllocate(r),
      },
      {
        id: 'reallocate', label: 'Reallocate', icon: 'refresh', quick: true,
        hidden: (r) => !this.canTransfer(r),
      },
      {
        id: 'duplicate', label: 'Mark as duplicate', icon: 'files',
        hidden: (r) => !this.canUpdateJobStatus || !!(r as any).isDuplicate,
      },
    ];
  }

  private fullName(person?: { firstName?: string; lastName?: string } | null): string {
    return person ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() : '';
  }

  onViewChange(view: DataGridView<getJob>): void {
    // The grid also announces the tab it restored from `initialViewId` on first load; that is not a user switch, so keep the URL's page.
    // It then emits a query from its own state, which doesn't hold the URL's filters yet (they reach it after this
    // microtask), and that query would wipe them from the URL. Hand the URL state over first so the query carries it.
    if (view.id === this.activeViewId) {
      if (this.grid) {
        this.grid.pageSize = this.row;
        this.grid.page = this.page;
        this.grid.setQueryState(this.searchQuery, [...this.viewFilters(), ...this.uiFilters]);
      }
      return;
    }
    this.activeViewId = view.id;
    this.page = 1;
    if (this.grid) this.grid.page = 1;
    // The grid emits queryChange right after viewChange, which reloads the data and syncs the URL once.
  }

  private viewCounts: Record<string, number> = {};
  private readonly viewStatus: Record<string, string> = {
    pending: allocateStatus.Pending, 'open-to-work': allocateStatus.OpenToWork,
    'in-progress': allocateStatus.WorkInProgress, completed: allocateStatus.Completed, 'on-hold': allocateStatus.OnHold, lost: allocateStatus.Lost,
  };

  /** Every tab shows its count from the server; the active tab uses the live (filtered) total. */
  private refreshViewCounts(): void {
    this.views = this.views.map((v) => {
      const count = v.id === this.activeViewId ? this.total : this.viewCounts[this.viewStatus[v.id] ?? v.id];
      return { ...v, count, hideCount: count === undefined };
    });
  }

  onQueryChange(query: DataGridQuery): void {
    this.searchQuery = query.search;
    this.page = query.page;
    this.row = query.pageSize;
    this.gridFilters = (query.filters ?? []).map((f) => ({ key: f.key, op: f.op, value: f.value, or: f.or }));
    // Unsplit filters (multi-picks kept together) minus the tab's own, for the URL and the Report tab.
    const viewFilters = this.viewFilters();
    this.uiFilters = (this.grid?.filters ?? [])
      .filter((f) => !viewFilters.some((v) => v.key === f.key && v.op === f.op && v.value === f.value))
      .map((f) => ({ key: f.key, op: f.op, value: f.value, or: f.or }));
    this.sortKey = query.sort?.key ?? null;
    this.sortDir = query.sort?.direction ?? null;
    this.isFiltered = !!(this.searchQuery || this.uiFilters.length);
    this.getJobs();
    this.updateUrlParams();
  }

  private updateUrlParams(): void {
    this._router.navigate([], {
      relativeTo: this._route,
      queryParams: {
        view: this.activeViewId !== 'all' ? this.activeViewId : null,
        page: this.page !== 1 ? this.page : null,
        row: this.row !== DEFAULT_PAGE_SIZE ? this.row : null,
        search: this.searchQuery || null,
        employee: null,
        ...listFiltersToParams(this.uiFilters, JOB_URL_FILTERS),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private currentAllocateStatus(query?: DataGridQuery): allocateStatus | null {
    const view = this.views.find((v) => v.id === this.activeViewId);
    const filter = view?.filters?.find((f) => f.key === 'allocateStatus');
    return (filter?.value as allocateStatus) ?? null;
  }

  /** Grid filters set by the user (not the tab's own), kept in the URL and handed to the Report tab. */
  uiFilters: Omit<DataGridFilter, 'id'>[] = [];

  private viewFilters(): DataGridFilter[] {
    return this.views.find((v) => v.id === this.activeViewId)?.filters ?? [];
  }

  /** The report reads the same params, so it opens on exactly the list's filters. */
  get reportQueryParams(): Record<string, any> {
    // Every filter and the search go across (not just the four the report has controls for), so its totals match the All tab.
    // A status tab's own filter goes too (as a chip), so the report counts the tab's jobs, not every job.
    const tabFilters = this.viewFilters()
      .filter((v) => !this.uiFilters.some((f) => f.key === v.key))
      .map((f) => ({ key: f.key, op: f.op, value: f.value }));
    const filters = [...this.uiFilters, ...tabFilters];
    const key = JSON.stringify([filters, this.searchQuery]);
    if (key !== this.reportParamsKey) {
      this.reportParamsKey = key;
      this.reportParamsCache = { ...listFiltersToParams(filters, JOB_URL_FILTERS), search: this.searchQuery || null };
    }
    return this.reportParamsCache;
  }
  private reportParamsKey = '';
  private reportParamsCache: Record<string, any> = {};

  get hasScope(): boolean {
    return !!(this.selectedEmployee || this.scope.customer || this.scope.department || this.scope.fromDate || this.scope.toDate);
  }

  get scopeSummary(): string {
    const parts: string[] = [];
    if (this.selectedEmployee) parts.push('sales person');
    if (this.scope.customer) parts.push('customer');
    if (this.scope.department) parts.push('department');
    if (this.scope.fromDate || this.scope.toDate) parts.push('created ' + (this.scope.fromDate || '…') + ' to ' + (this.scope.toDate || '…'));
    return parts.join(', ');
  }

  clearScope(): void {
    this._router.navigate([], {
      relativeTo: this._route,
      queryParams: { salesPerson: null, employee: null, customer: null, department: null, fromDate: null, toDate: null, page: null },
      queryParamsHandling: 'merge',
    });
  }

  /** Skips a reload when the URL-driven and grid-driven triggers ask for the same query back to back. */
  private lastQueryKey = '';
  private loadSub?: Subscription;

  /** Export: every page of the current tab/filters with the same role scope as the list. */
  exportFetch = (page: number, row: number) =>
    this._employeeService.employeeData$.pipe(
      take(1),
      switchMap((employee) => this._jobService.getJobs({
        search: this.searchQuery,
        page,
        row,
        status: null,
        salesPerson: this.selectedEmployee,
        ...this.scope,
        access: employee?.category?.privileges?.jobSheet?.viewReport,
        userId: employee?._id,
        allocateStatus: this.currentAllocateStatus(),
        filters: this.gridFilters,
        sortKey: this.sortKey,
        sortDir: this.sortDir,
      } as filterJob)),
      map((data: JobTable) => ({ rows: data?.job ?? [], total: data?.total ?? 0 }))
    );

  getJobs(force = false): void {
    const queryKey = [this.activeViewId, this.page, this.row, this.searchQuery, this.selectedEmployee, JSON.stringify(this.scope), JSON.stringify(this.gridFilters), this.sortKey, this.sortDir].join('|');
    if (!force && queryKey === this.lastQueryKey) return;
    this.lastQueryKey = queryKey;
    this.isLoading = true;
    if (force) { this.workflowCache.clear(); this.historyCache.clear(); }

    // A newer request supersedes an older one, so a slow earlier response can never overwrite the current tab.
    this.loadSub?.unsubscribe();
    this.loadSub = this._employeeService.employeeData$.pipe(
      take(1),
      switchMap((employee) => {
      const filterData: filterJob = {
        search: this.searchQuery,
        page: this.page,
        row: this.row,
        status: null,
        salesPerson: this.selectedEmployee,
        ...this.scope,
        access: employee?.category?.privileges?.jobSheet?.viewReport,
        userId: employee?._id,
        allocateStatus: this.currentAllocateStatus(),
        filters: this.gridFilters,
        sortKey: this.sortKey,
        sortDir: this.sortDir,
      };

      return this._jobService.getJobs(filterData);
      })
    ).subscribe({
        next: (data: JobTable) => {
          this.rows = data ? [...data.job] : [];
          this.total = data ? data.total : 0;
          this.totalLpoValue = data ? data.totalLpo : 0;
          this.viewCounts = data?.viewCounts ?? {};
          this.refreshViewCounts();
          // The grid clamps its page while the total is still 0 (first load from a deep link); restore it now that rows and total arrive together.
          if (this.grid) this.grid.page = Math.min(this.page, Math.max(1, Math.ceil(this.total / this.row)));
          this.isLoading = false;
          this.openPendingJob();
          // ?page=99 on a 2-page list: jump to the last real page instead of showing an empty table.
          const lastPage = Math.max(1, Math.ceil(this.total / this.row));
          if (!this.rows.length && this.total > 0 && this.page > lastPage) {
            this.page = lastPage;
            this.updateUrlParams();
            this.getJobs(true);
          }
        },
        error: () => {
          this.rows = [];
          this.total = 0;
          this.isLoading = false;
        },
    });
  }

  /** Job number from `?open=` (e.g. the GRN "View Job Sheet" action); its detail panel opens once the rows arrive. */
  private pendingOpenJobId = '';

  private openPendingJob(): void {
    if (!this.pendingOpenJobId) return;
    const row = this.rows.find((r: any) => r.jobId === this.pendingOpenJobId);
    this.pendingOpenJobId = '';
    this._router.navigate([], { relativeTo: this._route, queryParams: { open: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (row) setTimeout(() => this.grid?.openRow(row));
  }

  private piService = inject(ProformaInvoiceService);
  private customerBills = new Map<string, { bills: ProformaInvoice[]; status: string }>();

  onRowOpen(row: getJob): void {
    this.detailLoading = true;
    setTimeout(() => (this.detailLoading = false), 250);
    const state = { bills: [] as ProformaInvoice[], status: 'Loading advance…' };
    this.customerBills.set(row._id, state);
    const loadPage = (page: number) => this.piService.list({ job: row._id, page, limit: 100 }).subscribe({
      next: (result) => {
        state.bills.push(...result.data);
        if (state.bills.length < result.total && result.data.length) loadPage(page + 1);
        else state.status = state.bills.length ? '' : 'No advance for this job.';
      },
      error: () => { state.status = 'Could not load advance. Close and reopen this job to retry.'; },
    });
    loadPage(1);
  }

  onRowAction(event: DataGridRowActionEvent<getJob>): void {
    const { action, row } = event;
    switch (action.id) {
      case 'detailView':
        this._router.navigate(['/job-sheet/view', row._id], { state: { returnUrl: this._router.url } });
        break;
      case 'status':
        this.onUpdateStatus(row);
        break;
      case 'allocate':
        this.openAllocateTypeSelecter(row);
        break;
      case 'reallocate':
        this.onTransferProcurementPerson(row);
        break;
      case 'duplicate':
        this.onMarkDuplicate(row);
        break;
    }
  }

  /** Shows the job as Duplicate whatever happens in other modules, until someone updates its status by hand. */
  async onMarkDuplicate(row: getJob): Promise<void> {
    const { confirmed, reason } = await this.confirm.open({
      tone: 'warning',
      title: 'Mark as duplicate?',
      message: 'The job shows as Duplicate even if it moves forward in other modules.',
      details: [{ label: 'Job', value: row.jobId }],
      confirmLabel: 'Mark as duplicate',
      reason: true,
      reasonLabel: 'Note',
    });
    if (!confirmed || !reason) return;
    this._jobService.markJobDuplicate(row._id, reason).subscribe({
      next: (res) => {
        this.toast.success(res?.message || 'Job marked as duplicate');
        this.getJobs(true);
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to mark job as duplicate'),
    });
  }

  /** Pending jobs aren't allocated yet and Lost ones are closed, so only the stages in between take a manual status. Once a purchase request exists, operations take over. */
  canChangeStatus(row: getJob): boolean {
    return this.canUpdateJobStatus && row.status !== JobStatus.completed && !row.preRevokeStatus;
  }

  /** Only users with the allocate/reallocate privilege can hold; not an already held, paid, completed or lost job. */
  canHold(row: getJob): boolean {
    return this.canAllocateJobs && this.canChangeStatus(row) && !row.advancePaid && row.allocateStatus !== allocateStatus.OnHold &&
      row.allocateStatus !== allocateStatus.Completed && row.allocateStatus !== allocateStatus.Lost;
  }

  onAddNote(row: getJob): void {
    const quote = row.quotation as any;
    if (!quote?._id) return;
    this.modal.open<QuoteNoteModalResult>(QuoteNoteModalComponent, {
      width: '520px',
      data: { context: quote.dealData?.dealId || quote.quoteId },
    }).afterClosed().subscribe((result) => {
      if (!result) return;
      this.quoteService.addQuoteNote(quote._id, result).subscribe({
        next: (response) => { quote.notes = response.notes; this.toast.success('Note added'); },
        error: (err) => this.toast.error(err?.error?.message || 'Could not save the note'),
      });
    });
  }

  onUpdateStatus(row: getJob): void {
    if (!this.canChangeStatus(row)) {
      this.toast.warning('You cannot update the status of this job');
      return;
    }
    // The shared status modal injects MatDialogRef, so it must be opened through MatDialog (as the quotation list does).
    this.matDialog.open<StatusChangeModalComponent, any, StatusChangeResult | null>(StatusChangeModalComponent, {
      width: '480px',
      data: {
        // Allocate status: Pending / In Progress follow allocation, so only these three are set by hand.
        currentStatus: row.allocateStatus,
        // Lost is saved through the mark-lost flow.
        // Pending is offered only to lift a hold, which also drops the job from Finance > Invoices > New Jobs.
        statuses: MANUAL_STATUSES.filter((s) => (s !== LOST_STATUS || this.canMarkLost(row)) && (s !== allocateStatus.Pending || row.allocateStatus === allocateStatus.OnHold)),
        formatStatus: allocateStatusLabel,
        requireReasonFor: [JobStatus.onHold, LOST_STATUS],
        reasonLabels: {
          [JobStatus.onHold]: { label: 'Reason for holding', placeholder: 'Why is this job being put on hold?' },
          [LOST_STATUS]: { label: 'Reason', placeholder: 'Why was this job lost?' },
        },
        warnings: {
          [allocateStatus.Pending]: 'The hold is lifted and the job returns to the Pending tab. It leaves Finance > Invoices > New Jobs.',
          [JobStatus.completed]: 'The job moves to the Completed tab.',
          [JobStatus.onHold]: 'The job moves to the On Hold tab. Saving purchase requests will not resume it.',
          [LOST_STATUS]: 'The quotation and enquiry behind this job are marked lost too, and its open purchase requests, purchase orders, delivery notes and invoices are cancelled.',
        },
        choices: { [JobStatus.onHold]: holdChoices(this.canHold(row)) },
        title: `Update status — ${row.jobId}`,
        subtitle: 'Choose where this job stands now.',
      },
    }).afterClosed().subscribe((result) => {
      if (!result) return;
      if (result.status === LOST_STATUS) {
        this._jobService.markJobLost({ id: row._id, reason: result.reason }).subscribe({
          next: (res) => {
            this.toast.success(res?.message || 'Job marked lost');
            this.getJobs(true);
          },
          error: (err) => this.toast.error(err?.error?.message || 'Failed to mark job as lost'),
        });
        return;
      }
      const advance = result.status === JobStatus.onHold && result.choice === 'advance-payment';
      const request$ = advance
        ? this._jobService.updateJobStatus(row._id, JobStatus.onHold, 'Proceed for advance payment', { holdType: 'advance-payment', note: result.reason })
        : this._jobService.updateJobStatus(row._id, result.status as JobStatus, result.reason);
      request$.subscribe({
        next: () => {
          this.toast.success(advance ? 'Job on hold and sent to Finance for an advance payment' : 'Job status updated');
          this.getJobs(true);
        },
        error: (err) => this.toast.error(err?.error?.message || 'Failed to update job status'),
      });
    });
  }

  /** A job with allocate history (allocateType is set on first allocation) is reallocated, never allocated again. */
  canAllocate(row: getJob): boolean {
    return this.canAllocateJobs && !row.preRevokeStatus && row.status !== JobStatus.completed && !row.allocateType && (row.allocateStatus === allocateStatus.Pending || row.allocateStatus === allocateStatus.OnHold);
  }

  /** Losing a job is the other way out of Pending, so it shares the allocate permission. */
  canMarkLost(row: getJob): boolean {
    return this.canAllocateJobs && row.allocateStatus !== allocateStatus.Completed && row.allocateStatus !== allocateStatus.Lost;
  }

  openAllocateTypeSelecter(row: getJob): void {
    if (!this.canAllocate(row)) {
      this.toast.warning('You do not have permission to allocate this job');
      return;
    }
    this.modal.open<AllocateTypeResult>(AllocateTypeModalComponent, { width: '520px', data: row }).afterClosed().subscribe((result) => {
      if (!result) return;
      this._jobService.updateAllocateType(result).subscribe({
        next: (res) => {
          if (res.success) {
            this.toast.success('Job Allocated successfully');
            this.getJobs(true);
          }
        },
        error: (err) => this.toast.error(err?.error?.message || 'Failed to allocate job'),
      });
    });
  }

  onTransferProcurementPerson(row: getJob): void {
    if (!this.canTransferProcurementPerson) {
      this.toast.warning('You do not have permission to assign or transfer procurement person');
      return;
    }
    this.modal.open<TransferProcurementPersonResult>(TransferProcurementPersonComponent, {
      width: '520px',
      data: {
        jobId: row._id, jobLabel: row.jobId, currentProcurementPerson: row.procurementPerson,
        allocateType: row.allocateType, productDistribution: row.productDistribution, projectInstallation: row.projectInstallation, amc: row.amc, deadline: row.deadline,
      },
    }).afterClosed().subscribe((result) => {
      if (!result) return;
      const { procurementPersonId, deadline, ...scope } = result;
      this._jobService.transferProcurementPerson(row._id, procurementPersonId, scope, deadline).subscribe({
        next: (response) => {
          if (response.success) {
            this.toast.success('Job reallocated successfully');
            this.getJobs(true);
          }
        },
        error: (error) => this.toast.error(error?.error?.message || 'Failed to reallocate job'),
      });
    });
  }

  canTransfer(row: getJob): boolean {
    // Only a job that has been allocated before can be reallocated (a new job gets Allocate instead); completed jobs get neither.
    // The server says why when a purchase request has locked it.
    return this.canTransferProcurementPerson && !row.preRevokeStatus && row.status !== JobStatus.completed && !!row.allocateType &&
      (row.allocateStatus === allocateStatus.Pending || row.allocateStatus === allocateStatus.OpenToWork || row.allocateStatus === allocateStatus.WorkInProgress || row.allocateStatus === allocateStatus.OnHold);
  }

  transferLabel(row: getJob): string {
    return row.procurementPerson ? 'Transfer Procurement' : 'Assign Procurement';
  }

  // ---- Details tab -----------------------------------------------------------------------

  private customerBillSections(row: getJob): DetailOverviewSection[] {
    const state = this.customerBills.get(row._id);
    if (!state || state.status) return [{
      title: 'Advance',
      fields: [{ type: 'field', label: 'Advance', value: state?.status || 'Loading advance…' }],
    }];
    return state.bills.map((pi, index) => ({
      title: state.bills.length > 1 ? `Advance (${index + 1})` : 'Advance',
      columns: '2',
      fields: [
        { type: 'field', label: 'PI Number', value: pi.piNo },
        { type: 'field', label: 'PI Date', value: this.datePipe.transform(pi.createdAt, 'dd MMM yyyy') || '—' },
        { type: 'field', label: 'Created By', value: this.fullName(pi.createdBy) || '—' },
        { type: 'field', label: 'Payment Term', value: pi.paymentTerms || '—' },
        { type: 'field', label: 'Expected Date', value: this.datePipe.transform(pi.expectedDate, 'dd MMM yyyy') || '—' },
        { type: 'field', label: 'Expected Amount', value: `${this.numberFormat.transform(pi.expectedAmount ?? 0)} ${pi.currency || DEFAULT_CURRENCY}`, numeric: true },
        { type: 'field', label: 'Status', value: pi.status, pill: true, tone: this.piStatusTone(pi.status) },
      ],
    }));
  }

  private piStatusTone(status: string): DetailTone {
    switch (status) {
      case 'Completed':
      case 'Received': return 'good';
      case 'Accepted': return 'active';
      case 'Sent': return 'info';
      case 'Pending': return 'warn';
      case 'Rejected': return 'bad';
      default: return 'neutral';
    }
  }

  overviewSections(row: getJob): DetailOverviewSection[] {
    return [
      {
        title: 'General',
        columns: '2',
        fields: [
          { type: 'field', label: 'Job Id', value: row.jobId, numeric: true },
          { type: 'dg', key: 'allocateStatus' },
          { type: 'field', label: 'Job Status', value: row.status || '—' },
          { type: 'field', label: 'Allocate Type', value: row.allocateType || '—' },
          { type: 'field', label: 'Customer', value: row.clientDetails?.companyName },
          { type: 'field', label: 'Sales Person', value: this.fullName(row.salesPersonDetails?.[0]) },
          { type: 'field', label: 'Department', value: row.departmentDetails?.[0]?.departmentName ?? '' },
          { type: 'field', label: 'Created Date', value: (row as any).createdDate ? (this.datePipe.transform((row as any).createdDate, 'dd MMM yyyy') ?? '—') : '—' },
          { type: 'field', label: 'Last Updated', value: row.updatedDate ? (this.datePipe.transform(row.updatedDate, 'dd MMM yyyy') ?? '—') : '—' },
          { type: 'field', label: 'Procurement Person', value: this.fullName(row.procurementPerson) || '—', visible: !!row.procurementPerson },
          { type: 'field', label: 'Allocated By', value: this.fullName(row.allocatedBy) || '—', visible: !!row.allocatedBy },
          { type: 'field', label: 'Hold Reason', value: row.holdReason || '—', noHover: true, visible: row.allocateStatus === 'On Hold' },
          { type: 'field', label: 'Lost Reason', value: row.lostReason || '—', noHover: true, visible: row.allocateStatus === 'Lost' },
        ],
      },
      ...this.customerBillSections(row),
      {
        title: 'Quotation',
        columns: '2',
        fields: [
          { type: 'field', label: 'Quote Id', value: row.quotation?.quoteId, numeric: true },
          { type: 'field', label: 'Deal Id', value: (row.quotation?.dealData as any)?.dealId || '—' },
          { type: 'field', label: 'Subject', value: row.quotation?.subject },
          { type: 'field', label: 'Payment Terms', value: (row.quotation?.dealData as any)?.paymentTerms || '—' },
          { type: 'field', label: 'LPO Value', value: `${this.numberFormat.transform(row.lpoValue ?? 0)} QAR`, numeric: true },
        ],
      },
    ];
  }

  // ---- Comments tab -----------------------------------------------------------------------

  commentSections(row: getJob): DetailOverviewSection[] {
    return [
      {
        title: 'Comment',
        fields: [
          { type: 'field', label: 'Comment', value: row.comment || '—' },
        ],
      },
    ];
  }

  // ---- Documents / LPO tab ------------------------------------------------------------------

  lpoDocuments(row: getJob): DetailDocument[] {
    return (row.quotation?.lpoFiles || []).map((file: any) => ({
      id: file.fileName,
      name: file.originalname,
      kind: this.lpoFileKind(file),
    }));
  }

  private lpoFileKind(file: any): string {
    const name: string = file?.originalname || file?.fileName || '';
    const ext = name.split('.').pop();
    return ext ? ext.toUpperCase().slice(0, 4) : 'FILE';
  }

  private findLpoFile(row: getJob, doc: DetailDocument): any {
    return row.quotation?.lpoFiles?.find((file: any) => file.fileName === doc.id);
  }

  onLpoPreviewDoc(row: getJob, doc: DetailDocument): void {
    const file = this.findLpoFile(row, doc);
    if (!file) return;
    this.fileOpener.openFile(file.fileName, file.originalname || doc.name);
  }

  onLpoDownloadDoc(row: getJob, doc: DetailDocument): void {
    const file = this.findLpoFile(row, doc);
    if (!file) return;
    this._jobService.downloadFile(file.fileName).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.Response) {
          FileSaver.saveAs(new Blob([event.body]), file.originalname);
        }
      },
      error: (error) => {
        if (error.status === 404) this.toast.warning('Sorry, the requested file was not found on the server.');
        else this.toast.error('An error occurred while downloading the file.');
      },
    });
  }

  // ---- Workflow tab -----------------------------------------------------------------------

  private workflowCache = new Map<string, BehaviorSubject<WorkflowState>>();

  workflowFor(row: getJob): Observable<WorkflowState> {
    const id = row._id;
    let subject = this.workflowCache.get(id);
    if (!subject) {
      subject = new BehaviorSubject<WorkflowState>({ status: 'loading', timeline: null });
      this.workflowCache.set(id, subject);
      this._jobHistoryService.getJobHistory(id).subscribe({
        next: (res) => subject!.next(res.success
          ? { status: 'ready', timeline: { ...res.data, timeline: [...(res.data?.timeline ?? [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()) } }
          : { status: 'error', timeline: null }),
        error: () => subject!.next({ status: 'error', timeline: null }),
      });
    }
    return subject; // same instance every call, so the async pipe in the template does not resubscribe on each change detection
  }

  // ---- History tab (global audit log: allocation, transfer, status, deletion) ------------------

  private historyCache = new Map<string, BehaviorSubject<DetailTimelineEntry[]>>();

  historyFor(row: getJob): Observable<DetailTimelineEntry[]> {
    let subject = this.historyCache.get(row._id);
    if (!subject) {
      subject = new BehaviorSubject<DetailTimelineEntry[]>([]);
      this.historyCache.set(row._id, subject);
      this.auditLog.getHistory('job', row._id).subscribe({
        next: (entries) => subject!.next(toTimelineEntries(entries)),
        error: () => this.historyCache.delete(row._id),
      });
    }
    return subject;
  }

  eventTone(event: TimelineEvent): string {
    switch (event.status) {
      case 'success': return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
      case 'error': return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
      case 'warning': return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
      default: return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    }
  }

  eventPerformedBy(event: TimelineEvent): string {
    return event.performedBy ? this.fullName(event.performedBy) : '';
  }

  trackByEventId = (_: number, e: TimelineEvent) => e.id;
}
