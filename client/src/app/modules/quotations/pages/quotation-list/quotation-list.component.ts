import { canSeeCreateQuoteButton } from 'src/app/shared/utils/privilege-fallback';
import { ALLOWED_UPLOAD_TYPES } from 'src/app/shared/constants/upload-types';
import { QuoteNoteModalComponent, QuoteNoteModalResult } from '../quote-notes/quote-note-modal.component';
import { QuoteNotesPanelComponent } from '../quote-notes/quote-notes-panel.component';
import { AfterViewInit, Component, Injector, ViewChild, inject } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { Router, ActivatedRoute, } from '@angular/router';
import { PdfPreviewComponent } from 'src/app/shared/components/pdf-preview/pdf-preview.component';
import { QuotationService } from 'src/app/core/services/quotation/quotation.service';
import { getCustomer } from 'src/app/shared/interfaces/customer.interface';
import { getDepartment } from 'src/app/shared/interfaces/department.interface';
import { getEmployee } from 'src/app/shared/interfaces/employee.interface';
import { StatusChangeModalComponent, StatusChangeResult } from 'src/app/shared/components/status-change-modal/status-change-modal.component';
import { canSelectQuoteStatus, quoteStatusModalData } from '../status-update-modal/quote-status-modal.config';
import { getQuotation, Quotatation, QuoteNote, QuoteStatus, quoteStatusLabel, isPresaleLocked, canRequestPresaleUpdate, canCancelPresaleRequest } from 'src/app/shared/interfaces/quotation.interface';
import { FollowUpCreateModalComponent, FollowUpModalResult } from 'src/app/shared/components/detail-panel/task-create-modal/follow-up-create-modal.component';
import { FollowUpPanelComponent } from 'src/app/shared/components/detail-panel/follow-up-panel/follow-up-panel.component';
import { FollowUpViewModel, followUpCellClass, followUpViewer } from 'src/app/shared/utils/follow-up.util';
import { dealSheetPriceDetails, selectedDealItems } from 'src/app/shared/utils/deal-pricing.util';
import { BehaviorSubject, Observable, Subscription, catchError, filter, forkJoin, map, of, shareReplay, switchMap, take } from 'rxjs';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { CustomerService } from 'src/app/core/services/customer/customer.service';
import { ProfileService } from 'src/app/core/services/profile/profile.service';
import { ConfirmDialogService } from 'src/app/shared/components/confirm-dialog';
import { ConfirmationDialogComponent } from 'src/app/shared/components/confirmation-dialog/confirmation-dialog.component';
import { LoadingBarService } from '@ngx-loading-bar/core';
import { DealFormComponent } from '../deal-form/deal-form.component';
import { ExcelExportService } from 'src/app/core/services/export/excel-export.service';
import * as FileSaver from 'file-saver';
import { AsyncPipe, DatePipe, DecimalPipe, NgClass, NgFor, NgIf, NgSwitch, NgSwitchCase } from '@angular/common';
import { NumberFormatterPipe } from 'src/app/shared/pipes/numFormatter.pipe';
import { ToastrService } from 'ngx-toastr';
import { EventsListComponent } from 'src/app/shared/components/events-list/events-list.component';
import { EventsService } from 'src/app/core/services/events/events.service';
import { EventActionsService } from 'src/app/core/services/events/event-actions.service';
import { ModalService } from 'src/app/shared/components/modal';
import { EventCreateModalComponent, EventModalResult } from 'src/app/shared/components/detail-panel/task-create-modal/event-create-modal.component';
import { LpoUploadModalComponent, LpoUploadModalResult } from './lpo-upload-modal.component';
import { Events } from 'src/app/shared/interfaces/evets.interface';
import { } from '@ng-icons/core';
import { DataGridComponent } from 'src/app/shared/components/data-grid/data-grid.component';
import { DataGridBreadcrumb, DataGridBulkAction, DataGridBulkActionEvent, DataGridCellEditEvent, DataGridColumn, DataGridFooterTotal, DataGridDetailTab, DataGridFilter, DataGridQuery, DataGridRowAction, DataGridRowActionEvent, DataGridView } from 'src/app/shared/components/data-grid/data-grid.model';
import { } from 'src/app/shared/components/data-grid/data-grid-field.component';
import { } from 'src/app/shared/components/detail-panel/detail-field.component';
import { } from 'src/app/shared/components/detail-panel/detail-section.component';
import { DetailOverviewComponent } from 'src/app/shared/components/detail-panel/detail-overview.component';
import { DetailDocumentsComponent } from 'src/app/shared/components/detail-panel/detail-documents.component';
import { DetailTableComponent } from 'src/app/shared/components/detail-panel/detail-table.component';
import { DealView, buildDealView, hasDeal } from '../deal-form/deal-view';
import { DetailTaskListComponent } from 'src/app/shared/components/detail-panel/detail-task-list.component';
import { DetailDocument, DetailOverviewSection, DetailTableColumn, DetailTaskItem } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { SmartFormModule } from 'src/app/shared/components/smart-form';
import { EnquiryService } from 'src/app/core/services/enquiry/enquiry.service';
import { HttpEventType } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { ActionButtonComponent } from 'src/app/shared/components/action-button/action-button.component';
import { ViewEstimationComponent } from 'src/app/modules/presales/pages/view-estimation/view-estimation.component';
import { QuoteFormDrawerComponent } from '../quote-form-drawer/quote-form-drawer.component';
import { getEnquiry } from 'src/app/shared/interfaces/enquiry.interface';
import { RevisionHistoryModalComponent, RevisionHistoryModalData } from 'src/app/shared/components/revision-history-modal/revision-history-modal.component';

import { AuditLogEntry, AuditLogService } from 'src/app/core/services/audit-log.service';
import { formatAuditDate, toTimelineEntries } from 'src/app/shared/utils/audit-timeline.util';
import { DetailTimelineComponent } from 'src/app/shared/components/detail-panel/detail-timeline.component';
import { presaleDocs, presaleFilesOf } from 'src/app/shared/utils/presale-documents';
import { DetailTimelineEntry } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { ViewToggleComponent } from 'src/app/shared/components/view-toggle/view-toggle.component';
import { filtersToParams, paramsToFilters } from 'src/app/shared/components/filter-bar/url-filters';
import { QUOTATION_URL_FILTERS } from '../../quotation-url-filters';
/** Statuses that offer Download PDF: from Ready For Submission onward, everything except Lost. */
const PDF_STATUSES: QuoteStatus[] = [
  QuoteStatus.ReadyForSubmission,
  QuoteStatus.QuoteSubmitted,
  QuoteStatus.UnderReview,
  QuoteStatus.UnderNegotiation,
  QuoteStatus.Won,
  QuoteStatus.Expired,
];

import { FileService } from 'src/app/core/services/file.service';
@Component({
    selector: 'app-quotation-list',
    templateUrl: './quotation-list.component.html',
    styleUrls: ['./quotation-list.component.css'],
    providers: [NumberFormatterPipe, DatePipe],
    imports: [ViewEstimationComponent, ViewToggleComponent,NgIf, NgClass, NgSwitch, NgSwitchCase, DatePipe, AsyncPipe, DataGridComponent, DetailOverviewComponent, DetailDocumentsComponent, DetailTaskListComponent, DetailTableComponent, ReactiveFormsModule, FormsModule, SmartFormModule, ActionButtonComponent, DealFormComponent, QuoteFormDrawerComponent, FollowUpPanelComponent, DetailTimelineComponent, QuoteNotesPanelComponent]
})
export class QuotationListComponent implements AfterViewInit {
  private fileOpener = inject(FileService);
  @ViewChild('grid') grid!: DataGridComponent<Quotatation>;

  customers$!: Observable<getCustomer[]>;
  salesPerson$!: Observable<getEmployee[]>;
  departments$!: Observable<getDepartment[]>;

  isLoading: boolean = true;
  isFiltered: boolean = false;
  isSuperAdmin: boolean = false;
  createQuotation: boolean | undefined = false;
  loader = this.loadingBar.useRef();
  searchQuery: string = '';
  userId: string | undefined = ''

  quoteStatuses = Object.values(QuoteStatus);
  selectableQuoteStatuses = Object.values(QuoteStatus).filter(status => status !== QuoteStatus.Expired && status !== QuoteStatus.InPresales && status !== QuoteStatus.Estimated);
  statusOrder = [
    QuoteStatus.Draft,
    QuoteStatus.WorkInProgress,
    QuoteStatus.QuoteSubmitted,
    QuoteStatus.UnderNegotiation,
    QuoteStatus.UnderReview,
    QuoteStatus.ReadyForSubmission,
    QuoteStatus.Won,
    QuoteStatus.Lost,
  ];
  dealStatuses = ['pending','approved','rejected'];

  rows: Quotatation[] = [];

  /** LPO value summed over the quotations on the current page, one figure per currency. */
  get pageTotals(): DataGridFooterTotal[] {
    const byCur = new Map<string, number>();
    const costByCur = new Map<string, number>();
    const discByCur = new Map<string, number>();
    for (const r of this.rows ?? []) {
      const cur = r.currency || 'QAR';
      byCur.set(cur, (byCur.get(cur) ?? 0) + (Number(this.calculateDiscoutPrice(r)) || 0));
      costByCur.set(cur, (costByCur.get(cur) ?? 0) + this.quoteCost(r));
      discByCur.set(cur, (discByCur.get(cur) ?? 0) + this.quoteDiscount(r));
    }
    const fmt = (m: Map<string, number>) =>
      m.size ? [...m].map(([cur, v]) => `${this.numberFormat.transform(v)} ${cur}`).join(' · ') : '0';
    return [
      { label: 'Total Cost', value: fmt(costByCur) },
      { label: 'Total LPO', value: fmt(byCur) },
      { label: 'Total Discount', value: fmt(discByCur) },
    ];
  }

  /** Deal sheet selling price (selected lines, less customer discounts and the deal discount), same as the deal sheet list. */
  dealValue(r: Quotatation): number {
    let total = 0;
    (r.dealData?.updatedItems ?? []).forEach((item) => {
      (item.itemDetails ?? []).forEach((d) => {
        if (d.dealSelected) total += (d.unitSellingPrice ?? 0) * (d.quantity ?? 0);
      });
    });
    (r.dealData?.additionalCosts ?? []).forEach((cost) => {
      if (cost.type === 'Customer Discount') total -= cost.value;
    });
    return total - (Number(r.dealData?.totalDiscount) || 0);
  }

  quoteDiscount(r: Quotatation): number {
    return Number(r.optionalItems?.[0]?.totalDiscount) || 0;
  }

  /** Unit cost × quantity over the quoted lines (first option, same lines the LPO value adds up). */
  quoteCost(r: Quotatation): number {
    return (r.optionalItems?.[0]?.items ?? []).reduce(
      (sum, item) => sum + (item.itemDetails ?? []).reduce((s, d: any) => s + (Number(d.unitCost) || 0) * (Number(d.quantity) || 0), 0),
      0,
    );
  }
  columns: DataGridColumn<Quotatation>[] = [];
  rowActions: DataGridRowAction<Quotatation>[] = [];
  views: DataGridView<Quotatation>[] = [
    { id: 'all', label: 'All' },
    { id: 'in-presales', label: 'In Presales' },
    { id: 'pending-deal', label: 'Pending Deal', filters: [{ id: 1, key: 'dealStatus', op: 'eq', value: 'pending' }] },
    { id: 'rejected-deal', label: 'Rejected Deal', filters: [{ id: 1, key: 'dealStatus', op: 'eq', value: 'rejected' }] },
    { id: 'ready-for-job', label: 'Ready For Job', filters: [{ id: 1, key: 'dealStatus', op: 'eq', value: 'approved' }] },
    { id: 'fu-overdue', label: 'Overdue' },
    { id: 'fu-today', label: 'Today' },
    { id: 'fu-upcoming', label: 'Upcoming' },
  ];
  bulkActions: DataGridBulkAction[] = [
    { id: 'delete', label: 'Delete', variant: 'danger' },
  ];
  breadcrumbs: DataGridBreadcrumb[] = [{ label: 'Home', link: '/' }, { label: 'Sales' }, { label: 'Quotations' }];
  density: 'comfortable' | 'compact' = 'comfortable';
  rowAccent = (r: Quotatation): 'danger' | 'warning' | 'info' | null =>
    r.dealData && !r.dealData.seenedBySalsePerson ? 'warning' : null;

  detailLoading = false;
  detailTabs: DataGridDetailTab[] = [
    { id: 'overview', label: 'Details', icon: 'info' },
    { id: 'items', label: 'Items', icon: 'card' },
    { id: 'followups', label: 'Follow-ups', icon: 'chat' },
    { id: 'events', label: 'Events', icon: 'calendar' },
    { id: 'documents', label: 'Documents', icon: 'files' },
    { id: 'notes', label: 'Notes', icon: 'chat' },
    { id: 'deal', label: 'Deal Sheet', icon: 'wallet' },
    { id: 'history', label: 'History', icon: 'clock' },
  ];

  readonly itemColumns: DetailTableColumn[] = [
    { key: 'item', label: 'Item', type: 'html', truncate: true, width: '22rem' },
    { key: 'qty', label: 'Qty', type: 'number' },
    { key: 'price', label: 'Price', type: 'currency' },
    { key: 'amount', label: 'Amount', type: 'currency', total: true },
  ];

  itemRows(row: Quotatation): Record<string, any>[] {
    const rows: Record<string, any>[] = [];
    (row.optionalItems ?? []).forEach((opt) => {
      (opt.items ?? []).forEach((item) => {
        (item.itemDetails ?? []).forEach((d) => {
          rows.push({ item: String(d.detail ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), qty: d.quantity, price: d.unitSellingPrice, amount: (d.quantity ?? 0) * (d.unitSellingPrice ?? 0) });
        });
      });
    });
    return rows;
  }
  quoteTitle = (r: Quotatation) => r.quoteId ?? '';
  quoteSubtitle = (r: Quotatation) => r.client?.companyName ?? '';
  readonly eventsListComponent = EventsListComponent;
  canSelectQuotationRow = (row: Quotatation): boolean => !this.isCreatorOnlyView(row);
  canOpenQuotationRow = (row: Quotatation): boolean => !this.isCreatorOnlyView(row);

  /** Ring-badge palette matching home-landing's `STATUS_CLASSES` pattern (bg-50/text-700/ring-200,
   *  plus dark variants and a `border-*` fallback for contexts that render a border instead of a ring). */
  readonly statusBadgeClasses: Record<string, string> = {
    [QuoteStatus.Won]: 'bg-emerald-50 text-emerald-700 ring-emerald-200 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900 dark:border-emerald-900',
    [QuoteStatus.Lost]: 'bg-red-50 text-red-700 ring-red-200 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900 dark:border-red-900',
    Expired: 'bg-gray-100 text-gray-700 ring-gray-200 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:border-gray-700',
    [QuoteStatus.InPresales]: 'bg-violet-50 text-violet-700 ring-violet-200 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900 dark:border-violet-900',
    [QuoteStatus.Estimated]: 'bg-teal-50 text-teal-700 ring-teal-200 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:ring-teal-900 dark:border-teal-900',
  };
  readonly dealStatusBadgeClasses: Record<string, string> = {
    pending: 'bg-amber-50 text-amber-700 ring-amber-200 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900 dark:border-amber-900',
    approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900 dark:border-emerald-900',
    rejected: 'bg-red-50 text-red-700 ring-red-200 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900 dark:border-red-900',
  };

  total: number = 0;
  private activeViewId = "all";
  page: number = 1;
  row: number = 15;
  sortKey: string | null = null;
  sortDir: 'asc' | 'desc' | null = null;
  fromDate: string | null = null
  toDate: string | null = null
  /** Dates picked with "on": a quote matches when it falls on any of them. */
  onDates: string[] = [];
  // A filter holds one value, or a list when several were picked in the grid's multi-select.
  selectedCustomer: string | string[] | null = null;
  selectedSalesPerson: string | string[] | null = null;
  selectedDepartment: string | string[] | null = null;
  selectedQuoteStatus: string | string[] | null = null;
  selectedDealStatus: string | string[] | null = null;
  /** "is not" filters: the server excludes the values instead of matching them. */
  quoteStatusNot = false;
  dealStatusNot = false;
  customerNot = false;
  salesPersonNot = false;
  departmentNot = false;

  private confirm = inject(ConfirmDialogService);
  private auditLog = inject(AuditLogService);
  private excelExport = inject(ExcelExportService);

  private subscriptions = new Subscription();

  constructor(
    private _quoteService: QuotationService,
    private _router: Router,
    private _route: ActivatedRoute,
    private _dialog: MatDialog,
    private _employeeService: EmployeeService,
    private _customerService: CustomerService,
    private _departetmentService: ProfileService,
    private loadingBar: LoadingBarService,
    private datePipe: DatePipe,
    private numberFormat: NumberFormatterPipe,
    private toaster: ToastrService,
    private _injector: Injector,
    private _enquiryService: EnquiryService,
    private _eventsService: EventsService,
    private _eventActions: EventActionsService,
    private modal: ModalService
  ) { }

  ngOnInit() {
    this.checkPermission();
    this.buildColumns();
    this.buildRowActions();
    // Users without employee access get a 403 here; the Sales Person filter is just left empty for them.
    this.salesPerson$ = this._employeeService.getAllEmployees().pipe(catchError(() => of([] as getEmployee[])));
    this.departments$ = this._departetmentService.getDepartments();
    // userId isn't known yet on first render, so wait for the employee before fetching (else the request hits /customer/ and fails)
    this.customers$ = this._employeeService.employeeData$.pipe(
      filter((e) => !!e?._id),
      take(1),
      switchMap((e) => this._customerService.getAllCustomers(e!._id as string, true)),
      shareReplay(1)
    );
    this.loadFilterOptions();

    // Read URL parameters and initialize filters
    this._route.queryParams.subscribe(params => {
      this.page = params['page'] ? parseInt(params['page']) : 1;
      this.row = params['row'] ? parseInt(params["row"]) : 15;
      if (this.grid) this.grid.page = this.page;
      this.searchQuery = params['search'] || '';
      this.fromDate = params['fromDate'] || null;
      this.toDate = params['toDate'] || null;
      this.onDates = params['onDates'] ? String(params['onDates']).split(',').filter(Boolean) : [];
      this.selectedCustomer = params['customer'] || null;
      this.selectedSalesPerson = params['salesPerson'] || null;
      this.selectedDepartment = params['department'] || null;
      this.selectedQuoteStatus = params['quoteStatus'] || null;
      this.selectedDealStatus = params['dealStatus'] || null;
      this.customerNot = !!params['customerNot'];
      this.salesPersonNot = !!params['salesPersonNot'];
      this.departmentNot = !!params['departmentNot'];
      this.quoteStatusNot = !!params['quoteStatusNot'];
      this.dealStatusNot = !!params['dealStatusNot'];

      // Set isFiltered flag if any filter is applied
      this.isFiltered = !!(this.searchQuery || this.fromDate || this.toDate || this.onDates.length ||
                         this.selectedCustomer || this.selectedSalesPerson ||
                         this.selectedDepartment || this.selectedQuoteStatus ||
                         this.selectedDealStatus);

      this.getQuotations();
    });
  }

  /** `this.page` (from `?page=`) is set in `ngOnInit`'s queryParams subscribe, which fires before
   *  `#grid` exists on first load — sync the grid's own pager here so deep-linking to `?page=2` moves
   *  its UI too, not just the fetched data. */
  ngAfterViewInit(): void {
    if (this.grid) this.grid.page = this.page;
    // Deferred so the toolbar chips update after this check pass, without NG0100.
    Promise.resolve().then(() => this.showUrlFiltersInGrid());

    this.watchForEnquiryHandoff();
  }

  /** A search or filter that arrived through the URL (reload, shared link, Back) filters the data; show it in the toolbar too. */
  private showUrlFiltersInGrid(): void {
    if (!this.grid) return;
    const filters = paramsToFilters(this._route.snapshot.queryParams, QUOTATION_URL_FILTERS);
    if (!this.searchQuery && !filters.length) return;
    this.grid.setQueryState(this.searchQuery, filters);
  }

  /** Populate id->label editor options for the grid's inline filter dropdowns. */
  private loadFilterOptions(): void {
    this.subscriptions.add(
      this.salesPerson$.subscribe((people) => {
        this.setColumnOptions('salesPerson', people.map((p) => ({ label: `${p.firstName} ${p.lastName}`, value: p._id })));
      })
    );
    this.subscriptions.add(
      this.customers$.subscribe((customers) => {
        this.setColumnOptions('customerName', customers.map((c) => ({ label: c.companyName, value: c._id })));
      })
    );
    this.subscriptions.add(
      this.departments$.subscribe((departments) => {
        this.setColumnOptions('department', departments.map((d) => ({ label: d.departmentName, value: d._id })));
      })
    );
  }

  // --- Quote form drawer (create and edit) ---------------------------------------

  formOpen = false;
  formMode: 'create' | 'edit' = 'create';
  /** The row being edited; the drawer reads it as the list API returns it. */
  formQuote: Quotatation | null = null;
  /** Set when the drawer was opened from an enquiry hand-off. */
  sourceEnquiry: getEnquiry | null = null;

  openCreateDrawer(): void {
    this.formMode = 'create';
    this.formQuote = null;
    this.formOpen = true;
  }

  openEditDrawer(row: Quotatation): void {
    if (this.isCreatorOnlyView(row)) return;
    this.formMode = 'edit';
    this.formQuote = row;
    this.sourceEnquiry = null;
    this.formOpen = true;
  }

  onFormClosed(): void {
    this.formOpen = false;
    // Cleared so handing the same enquiry over again is seen as a change.
    this.sourceEnquiry = null;
  }

  /**
   * Opens the drawer for an enquiry handed over by the enquiry list. The subject is consumed here
   * so returning to /quotations later does not reopen it.
   */
  private watchForEnquiryHandoff(): void {
    this.subscriptions.add(
      this._enquiryService.enquiryData$.subscribe((enquiry) => {
        if (!enquiry) return;
        this._enquiryService.quoteSubject.next(undefined);
        // Deferred: the enquiry can already be waiting when the view initialises, which would change bindings mid-check (NG0100).
        Promise.resolve().then(() => {
          this.formMode = 'create';
          this.formQuote = null;
          this.sourceEnquiry = enquiry;
          this.formOpen = true;
        });
      })
    );
  }


  private setColumnOptions(key: string, editorOptions: { label: string; value: any }[]): void {
    this.columns = this.columns.map((c) => (c.key === key ? { ...c, editorOptions } : c));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** Column shell for the data grid. `status` is editable inline from the detail panel
   *  (see `onCellEdit`), gated by `isStatusLocked`/`canSelectStatus`. `dealStatus` stays read-only. */
  private buildColumns(): void {
    this.columns = [
      { key: 'date', label: 'Quoted Date', type: 'date', sortable: true, width: '120px', valueGetter: (r) => r.quotedDate ?? r.date },
      { key: 'quoteId', label: 'Quote Id', sortable: true },
      { key: 'customerName', label: 'Customer', valueGetter: (r) => r.client?.companyName },
      // Status and Deal Status come right after the customer so they stay on screen at ~1400px.
      {
        key: 'status', label: 'Status', type: 'badge', editable: true, editor: 'select', width: '190px',
        editorOptions: this.selectableQuoteStatuses.map((s) => ({ label: quoteStatusLabel(s), value: s })),
        filterOptions: this.quoteStatuses.map((s) => ({ label: quoteStatusLabel(s), value: s })),
        badgeClasses: this.statusBadgeClasses,
        badgeLabel: quoteStatusLabel,
      },
      {
        key: 'dealStatus', label: 'Deal Status', type: 'badge',
        valueGetter: (r) => r.dealData?.status ?? null,
        editorOptions: this.dealStatuses.map((s) => ({ label: s.charAt(0).toUpperCase() + s.slice(1), value: s })),
        badgeClasses: this.dealStatusBadgeClasses,
        badgeLabel: (v) => (v ? String(v).charAt(0).toUpperCase() + String(v).slice(1) : ''),
      },
      { key: 'nextFollowUpDate', label: 'Next Follow-up', type: 'date', sortable: true, width: '140px', valueGetter: (r) => r.followUp?.nextFollowUpDate ?? null, cellClass: (r) => followUpCellClass(r.followUp?.nextFollowUpDate, this.isFollowUpClosed(r)) },
      { key: 'quoteCost', label: 'Total Cost', width: '150px', align: 'right', valueGetter: (r) => `${this.numberFormat.transform(this.quoteCost(r))} ${r.currency}` },
      { key: 'totalCost', label: 'LPO Value', width: '150px', align: 'right', valueGetter: (r) => `${this.numberFormat.transform(this.calculateDiscoutPrice(r))} ${r.currency}` },
      { key: 'quoteDiscount', label: 'Discount', width: '130px', align: 'right', valueGetter: (r) => this.quoteDiscount(r) ? `${this.numberFormat.transform(this.quoteDiscount(r))} ${r.currency}` : '—' },
      { key: 'description', label: 'Description', width: '220px', valueGetter: (r) => r.subject },
      { key: 'salesPerson', label: 'Sales Person', valueGetter: (r) => r.createdBy ? `${r.createdBy.firstName} ${r.createdBy.lastName}` : '' },
      { key: 'department', label: 'Department', width: '130px', valueGetter: (r) => this.departmentNames(r) },
      { key: 'closingDate', label: 'Closing Date', type: 'date', editable: true, editor: 'date' },
    ];
  }

  /** Row actions shown as quick hover icon buttons. Add actions open the relevant detail tab. */
  private buildRowActions(): void {
    this.rowActions = [
      {
        id: 'followUp', label: 'Follow-ups', icon: 'chat', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || this.isFollowUpClosed(r),
      },
      {
        id: 'detailView', label: 'Detail View', icon: 'eye', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r),
      },
      {
        id: 'addDocument', label: 'Upload LPO', icon: 'upload', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || !(r.status === 'Won' && !r.lpoFiles?.length),
      },
      {
        id: 'viewLpo', label: 'View Lpo', icon: 'eye',
        hidden: (r) => this.isCreatorOnlyView(r) || !(r.status === 'Won' && !!r.lpoFiles?.length),
      },
      {
        id: 'viewDeal', label: 'View Dealsheet', icon: 'clipboardCheck', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || !(r.dealData as any)?._id,
      },
      {
        id: 'convertToDealSheet', label: 'Convert To Deal Sheet', icon: 'refresh', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || !(r.status === 'Won' && r.lpoFiles?.length && (!r.dealData || !(r.dealData as any)._id)),
      },
      {
        // A rejected deal sheet is raised again from here; it keeps its deal number (the server reuses it).
        id: 'resubmitDealSheet', label: 'Resubmit Deal Sheet', icon: 'refresh', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || !(r.status === 'Won' && r.lpoFiles?.length && (r.dealData as any)?.status === 'rejected'),
      },
      {
        // Hidden (never disabled) when the quote is Won/Lost, already with presales, or its deal sheet is pending/approved.
        id: 'requestPresale', label: 'Request Presale Update', icon: 'refresh', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || !this.isQuoteOwnerOrAdmin(r) || !canRequestPresaleUpdate(r),
      },
      {
        id: 'cancelPresale', label: 'Cancel Presale Request', icon: 'refresh',
        hidden: (r) => !canCancelPresaleRequest(r) || !this.isQuoteOwnerOrAdmin(r),
      },
      {
        id: 'viewEstimation', label: 'View Estimation', icon: 'clipboardCheck', quick: true,
        hidden: (r) => r.status !== QuoteStatus.Estimated || !this.isQuoteOwnerOrAdmin(r),
      },
      {
        // Menu only, not a hover button. Disabled until stock reservation from quotes is built.
        id: 'reserveStock', label: 'Reserve Stock', icon: 'clipboardCheck',
        disabled: () => true, disabledReason: 'Coming soon',
        hidden: (r) => this.isCreatorOnlyView(r),
      },
      {
        id: 'updateStatus', label: 'Update Status', icon: 'refresh',
        hidden: (r) => this.isCreatorOnlyView(r) || r.status === 'Expired' || this.isStatusLocked(r),
      },
      {
        id: 'editQuote', label: 'Edit Quote', icon: 'pencil', quick: true,
        hidden: (r) => this.isCreatorOnlyView(r) || (r.status === QuoteStatus.Won && !this.isDealRejected(r)) || this.isEditLocked(r),
      },
      {
        id: 'previewPdf', label: 'Preview PDF', icon: 'eye',
        hidden: (r) => this.isCreatorOnlyView(r) || !PDF_STATUSES.includes(r.status as QuoteStatus),
      },
      {
        id: 'downloadPdf', label: 'Download PDF', icon: 'download',
        hidden: (r) => this.isCreatorOnlyView(r) || !PDF_STATUSES.includes(r.status as QuoteStatus),
      },
      {
        id: 'downloadStampedPdf', label: 'Download PDF with Stamp', icon: 'download',
        hidden: (r) => this.isCreatorOnlyView(r) || !PDF_STATUSES.includes(r.status as QuoteStatus),
      },
    ];
  }

  /** The list row is not fully populated, so the quote is loaded the way the view page does before the PDF is built. */
  private downloadPdf(row: Quotatation, includeStamp = false, preview = false): void {
    if (!row._id) return;
    this._employeeService.employeeData$.pipe(
      filter((employee) => !!employee),
      take(1),
      switchMap((employee) => this._quoteService.getQuotationById(row._id as string, employee?.category.privileges.quotation.viewReport, employee?._id)),
    ).subscribe({
      next: (quote) => {
        const data = quote as any;
        this._quoteService.generatePDF(data, includeStamp)
          .then((pdf) => {
            if (!preview) {
              pdf.download(`${String(data.quoteId || 'quotation').replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`);
              return;
            }
            pdf.getBlob((blob: Blob) => {
              this._dialog.open(PdfPreviewComponent, {
                data: { url: window.URL.createObjectURL(blob), formatedQuote: data },
              });
            });
          })
          .catch(() => this.toaster.error('Error generating PDF. Please try again.'));
      },
      error: () => this.toaster.error('Error generating PDF. Please try again.'),
    });
  }

  /** Read-only browser for the quote's past commercial content. */
  private openRevisions(row: Quotatation): void {
    if (!row._id) {
      return;
    }
    const data: RevisionHistoryModalData = {
      load: () => this._quoteService.getQuoteRevisions(row._id as string),
      entityLabel: 'quotation',
      ref: row.quoteId,
    };
    this._dialog.open(RevisionHistoryModalComponent, {
      data,
      width: '920px',
      maxWidth: '95vw',
      autoFocus: false,
    });
  }

  /** Full edit is blocked once the deal is approved, or the quote is Won (super admins excepted, like the view page). */
  private isDealRejected(r: Quotatation): boolean {
    return (r.dealData as any)?.status?.toLowerCase() === 'rejected';
  }

  private isEditLocked(r: Quotatation): boolean {
    if (isPresaleLocked(r)) return true;
    if ((r.dealData as any)?.status?.toLowerCase() === 'approved') return true;
    // A rejected deal reopens the quote for its owner or a Super Admin only.
    if (this.isDealRejected(r)) return !(this.isSuperAdmin || this.personId(r.createdBy) === this.userId);
    return r.status === 'Won' && !this.isSuperAdmin;
  }

  onRowAction(event: DataGridRowActionEvent<Quotatation>): void {
    const { action, row } = event;
    if (this.isCreatorOnlyView(row)) return;
    switch (action.id) {
      case 'detailView':
        this.openFullQuotation(row);
        break;
      case 'followUp':
        this.openDetailTab(row, 'followups');
        break;
      case 'addEvent':
        this.openDetailTab(row, 'events');
        break;
      case 'addDocument':
        this.startLpoUpload(row);
        break;
      case 'viewLpo':
        this.openDetailTab(row, 'documents');
        break;
      case 'viewDeal':
        this.openDealSheet(row);
        break;
      case 'updateStatus':
        this.updateStatus(row);
        break;
      case 'editQuote':
        this.openEditDrawer(row);
        break;
      case 'viewRevisions':
        this.openRevisions(row);
        break;
      case 'previewPdf':
        this.downloadPdf(row, false, true);
        break;
      case 'downloadPdf':
        this.downloadPdf(row);
        break;
      case 'downloadStampedPdf':
        this.downloadPdf(row, true);
        break;
      case 'requestPresale':
        void this.onRequestPresale(row);
        break;
      case 'cancelPresale':
        void this.onCancelPresale(row);
        break;
      case 'viewEstimation':
        this.estimateQuote = row;
        break;
      case 'convertToDealSheet':
      case 'resubmitDealSheet':
        this.dealQuote = row;
        break;
    }
  }

  private openDetailTab(row: Quotatation, tab: 'events' | 'documents' | 'followups'): void {
    if (this.isCreatorOnlyView(row)) return;
    this.grid.activeTab = tab;
    this.grid.openRow(row);
  }

  onBulkAction({ action, rows }: DataGridBulkActionEvent<Quotatation>, grid: DataGridComponent<Quotatation>): void {
    if (action.id !== 'delete') return;

    const count = `${rows.length} quotation${rows.length === 1 ? '' : 's'}`;
    this.confirm.open({
      tone: 'reject',
      title: `Delete ${count}?`,
      message: 'The selected quotations will be removed from the list.',
      consequence: 'This cannot be undone.',
      confirmLabel: 'Delete',
    }).then(({ confirmed }) => {
      if (!confirmed) return;

      this._employeeService.employeeData$.subscribe((employee) => {
        const employeeId = employee?._id as string;
        const deleteRequests = rows.map((r) => this._quoteService.deleteQuotation({ dataId: r._id as string, employeeId }));
        forkJoin(deleteRequests.length ? deleteRequests : [of(null)]).subscribe({
          next: () => {
            grid.clearSelection();
            grid.notify(`${count} deleted`);
            this.getQuotations();
          },
          error: () => {
            this.toaster.error('Failed to delete one or more quotations');
          },
        });
      }).unsubscribe();
    });
  }

  /** Row click now opens the in-page detail panel (grid handles this via detailTabs/detailTemplate);
   *  the previous full-page navigation is still available via "Open full quotation" in the panel footer. */
  onRowOpen(): void {
    this.detailLoading = true;
    setTimeout(() => (this.detailLoading = false), 250);
  }

  openFullQuotation(row: Quotatation, event?: Event): void {
    event?.stopPropagation();
    if (this.isCreatorOnlyView(row)) return;
    this._router.navigate(['/quotations/view', row._id]);
  }

  onCreateQuotation(): void {
    this.openCreateDrawer();
  }

  onQueryChange(query: DataGridQuery): void {
    this.searchQuery = query.search;
    this.page = query.page;
    this.row = query.pageSize;
    this.sortKey = query.sort.key;
    this.sortDir = query.sort.direction;
    this.activeViewId = query.viewId ?? 'all';

    this.selectedCustomer = null;
    this.selectedSalesPerson = null;
    this.selectedDepartment = null;
    this.selectedQuoteStatus = null;
    this.selectedDealStatus = null;
    this.quoteStatusNot = false;
    this.dealStatusNot = false;
    this.customerNot = false;
    this.salesPersonNot = false;
    this.departmentNot = false;
    this.fromDate = null;
    this.toDate = null;
    this.onDates = [];

    for (const f of query.filters) {
      switch (f.key) {
        case 'customerName': this.selectedCustomer = f.value; this.customerNot = f.op === 'isNot'; break;
        case 'salesPerson': this.selectedSalesPerson = f.value; this.salesPersonNot = f.op === 'isNot'; break;
        case 'department': this.selectedDepartment = f.value; this.departmentNot = f.op === 'isNot'; break;
        case 'status': this.selectedQuoteStatus = f.value; this.quoteStatusNot = f.op === 'isNot'; break;
        case 'dealStatus': this.selectedDealStatus = f.value; this.dealStatusNot = f.op === 'isNot'; break;
        case 'date':
          if (f.op === 'after') this.fromDate = f.value;
          if (f.op === 'before') this.toDate = f.value;
          if (f.op === 'on') this.onDates = (Array.isArray(f.value) ? f.value : [f.value]).map(String);
          break;
      }
    }

    this.isFiltered = !!(this.searchQuery || this.fromDate || this.toDate || this.onDates.length ||
      this.selectedCustomer || this.selectedSalesPerson || this.selectedDepartment ||
      this.selectedQuoteStatus || this.selectedDealStatus);

    this.getQuotations();
    this.updateUrlParams();
  }

  // Update URL parameters without reloading the page
  updateUrlParams() {
    const queryParams: any = {};
    
    // Add pagination params
    queryParams.page = this.page !== 1 ? this.page : null;
    queryParams.row = this.row !== 15 ? this.row : null;
    
    // Add filter params (only if they have values)
    queryParams.search = this.searchQuery ? this.searchQuery : null;
    if (this.fromDate) queryParams.fromDate = this.fromDate;
    if (this.toDate) queryParams.toDate = this.toDate;
    queryParams.onDates = this.onDates.length ? this.onDates.join(',') : null;
    queryParams.customer = this.selectedCustomer;
    queryParams.salesPerson = this.selectedSalesPerson;
    queryParams.department = this.selectedDepartment;
    queryParams.quoteStatus = this.selectedQuoteStatus;
    queryParams.dealStatus = this.selectedDealStatus;
    queryParams.customerNot = this.selectedCustomer && this.customerNot ? '1' : null;
    queryParams.salesPersonNot = this.selectedSalesPerson && this.salesPersonNot ? '1' : null;
    queryParams.departmentNot = this.selectedDepartment && this.departmentNot ? '1' : null;
    queryParams.quoteStatusNot = this.selectedQuoteStatus && this.quoteStatusNot ? '1' : null;
    queryParams.dealStatusNot = this.selectedDealStatus && this.dealStatusNot ? '1' : null;
    
    // Update URL without reloading the page
    this._router.navigate([], {
      relativeTo: this._route,
      queryParams: queryParams,
      queryParamsHandling: 'merge', // Keep existing query params
      replaceUrl: true // Replace the current URL in browser history
    });
  }

  /** Export walks every page of the current tab/filters with the same role scope as the list. */
  exportFetch = (page: number, row: number) =>
    this._quoteService.getQuotation(this.buildQuotationFilter(page, row)).pipe(
      map((data: getQuotation) => ({
        rows: (data?.quotations ?? []).map((q) => (q.isExpired ? { ...q, status: QuoteStatus.Expired } : q)),
        total: data?.total ?? 0,
      }))
    );

  getQuotations() {
    this.isLoading = true;
    const filterData = this.buildQuotationFilter(this.page, this.row);

    // Only the newest request may fill the grid: a slower, older one (e.g. the unfiltered first load that
    // runs while a restored filtered tab re-queries) must not overwrite it.
    this.loadSub?.unsubscribe();
    this.loadSub = this._quoteService.getQuotation(filterData)
      .subscribe({
        next: (data: getQuotation) => {
          // Expired is derived from the date on the server; the list shows it in place of the real status.
          this.rows = data ? data.quotations.map((q) => (q.isExpired ? { ...q, status: QuoteStatus.Expired } : q)) : [];
          this.total = data ? data.total : 0;
          this.viewCounts = data?.viewCounts ?? {};
          this.refreshViewCounts();
          this.isLoading = false;
        },
        error: () => {
          this.isLoading = false;
        }
      });
    this.subscriptions.add(this.loadSub);
  }

  private buildQuotationFilter(page: number, row: number) {
    let access;
    let userId;
    this._employeeService.employeeData$.subscribe((employee) => {
      access = employee?.category.privileges.quotation.viewReport;
      userId = employee?._id;
      this.userId = userId;
    });

    let filterData = {
      search: this.searchQuery,
      page,
      row,
      sortKey: this.sortKey,
      sortDir: this.sortDir,
      salesPerson: this.selectedSalesPerson,
      customer: this.selectedCustomer,
      fromDate: this.fromDate,
      toDate: this.toDate,
      onDates: this.onDates,
      department: this.selectedDepartment,
      customerNot: this.customerNot,
      salesPersonNot: this.salesPersonNot,
      departmentNot: this.departmentNot,
      quoteStatus: this.selectedQuoteStatus,
      quoteStatusNot: this.quoteStatusNot,
      dealStatus: this.selectedDealStatus,
      dealStatusNot: this.dealStatusNot,
      followUpView: this.activeViewId.startsWith('fu-') ? this.activeViewId.slice(3) : null,
      presaleView: this.activeViewId === 'in-presales',
      access: access,
      userId: userId
    };
    return filterData;
  }
  private loadSub?: Subscription;

  isStatusLocked(element: Quotatation): boolean {
    return isPresaleLocked(element) || !!element.dealData?.status && element.dealData.status !== 'rejected';
  }

  canSelectStatus(currentStatus: QuoteStatus, targetStatus: QuoteStatus): boolean {
    return canSelectQuoteStatus(currentStatus, targetStatus);
  }

  /** Opens the shared status modal (status + note). `target` preselects the status the user picked on the chip. */
  updateStatus(row: Quotatation, target?: QuoteStatus): void {
    this._dialog
      .open<StatusChangeModalComponent, any, StatusChangeResult<QuoteStatus> | null>(StatusChangeModalComponent, {
        data: quoteStatusModalData(row.status as QuoteStatus, target),
        width: '480px',
        maxWidth: '95vw',
        autoFocus: false,
      })
      .afterClosed()
      .subscribe((result) => {
        if (!result) return;
        const wasWon = row.status === QuoteStatus.Won;
        this._quoteService.updateQuoteStatus(row._id as string, result.status, result.reason).subscribe({
          next: (res: QuoteStatus) => {
            row.status = res;
            if (wasWon) { row.lpoFiles = [] as any; delete (row as any).dealData; }
            this.getQuotations();
          },
          error: (e) => this.toaster.error(e?.error?.message || 'Failed to update status.'),
        });
      });
  }

  /** Inline edits from the detail panel (status / closing date). Status still goes through
   *  the same lock/order checks and confirmation as the old row-action menu. */
  onCellEdit(e: DataGridCellEditEvent<Quotatation>): void {
    const { row, column, oldValue, newValue } = e;

    if (column.key === 'status') {
      row.status = oldValue;
      if (row.status === 'Expired' || this.isStatusLocked(row) || !this.canSelectStatus(oldValue, newValue)) {
        this.toaster.error(`Cannot change status to ${newValue}.`);
        return;
      }
      this.updateStatus(row, newValue as QuoteStatus);
      return;
    }

    if (column.key === 'closingDate') {
      this._quoteService.updateQuotation({ ...row, closingDate: newValue, editReason: 'Closing date updated' } as Quotatation, row._id as string).subscribe({
        error: () => { row.closingDate = oldValue; this.toaster.error('Failed to update closing date.'); },
      });
    }
  }

  /** Inline edit of the Description (subject) field from the detail panel's Overview section. */
  updateQuotationSubject(row: Quotatation, newValue: string): void {
    const oldValue = row.subject;
    row.subject = newValue;
    this._quoteService.updateQuotation({ ...row, subject: newValue, editReason: 'Description updated' } as Quotatation, row._id as string).subscribe({
      error: () => { row.subject = oldValue; this.toaster.error('Failed to update description.'); },
    });
  }

  onfilterApplied() {
    this.isFiltered = true;
    this.page = 1; // Reset to first page when applying filters
    if (this.grid) this.grid.page = 1;
    this.getQuotations();
    this.updateUrlParams();
  }

  /** Filters handed to the Report tab: the same params the list keeps in the URL, so the report applies
   *  exactly the grid's filters. Search and the active tab are list-only and stay behind. */
  get reportQueryParams(): Record<string, any> {
    const params = this._route.snapshot.queryParams;
    if (params !== this.reportParamsFrom) {
      this.reportParamsFrom = params;
      this.reportParamsCache = filtersToParams(paramsToFilters(params, QUOTATION_URL_FILTERS), QUOTATION_URL_FILTERS);
    }
    return this.reportParamsCache;
  }
  private reportParamsFrom: any = null;
  private reportParamsCache: Record<string, any> = {};

  onViewLpo(data: Quotatation, event: Event) {
    event.stopPropagation();
    const file = data.lpoFiles?.[0];
    if (!file) {
      this.toaster.warning('No LPO file has been uploaded for this quotation.');
      return;
    }
    this.onLpoPreview(file);
  }

  /** Injector for embedding `app-events-list` inline in the detail panel's Events tab
   *  (instead of only via `MatDialog.open`), supplying the same MAT_DIALOG_DATA it expects
   *  and a no-op MatDialogRef stub since there is no real dialog to close. */
  eventsInjector(row: Quotatation): Injector {
    return Injector.create({
      parent: this._injector,
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: { collectionId: row._id, from: 'Quotation' } },
        { provide: MatDialogRef, useValue: { close: () => {}, afterClosed: () => of(undefined) } },
      ],
    });
  }

  /** Events tab rendered through the shared home-landing style app-detail-task-list component, labeled "Events". */
  private eventsCache = new Map<string, BehaviorSubject<Events[]>>();

  eventsFor(row: Quotatation): Observable<Events[]> {
    const id = row._id as string;
    let subject = this.eventsCache.get(id);
    if (!subject) {
      subject = new BehaviorSubject<Events[]>([]);
      this.eventsCache.set(id, subject);
      this._eventsService.fetchEvents(id).subscribe((events: Events[]) => subject!.next(events || []));
    }
    return subject.asObservable();
  }

  eventItems(events: Events[]): DetailTaskItem[] {
    return this._eventActions.toItems(events);
  }


  private findEvent(row: Quotatation, item: DetailTaskItem): Events | undefined {
    return this.eventsCache.get(row._id as string)?.value.find((e) => e._id === item.id);
  }

  private updateEvents(row: Quotatation, fn: (events: Events[]) => Events[]): void {
    const subject = this.eventsCache.get(row._id as string);
    if (subject) { subject.next(fn(subject.value)); }
  }

  onAddNote(row: Quotatation): void {
    this.modal.open<QuoteNoteModalResult>(QuoteNoteModalComponent, {
      width: '520px',
      data: { context: row.quoteId || row._id },
    }).afterClosed().subscribe((result) => {
      if (!result) return;
      this._quoteService.addQuoteNote(row._id as string, result).subscribe({
        next: (response) => {
          row.notes = response.notes;
          this.toaster.success('Note added');
        },
        error: (err) => this.toaster.error(err?.error?.message || 'Could not save the note'),
      });
    });
  }

  onEditNote(row: Quotatation, note: QuoteNote): void {
    this.modal.open<QuoteNoteModalResult>(QuoteNoteModalComponent, {
      width: '520px',
      data: { context: row.quoteId || row._id, note },
    }).afterClosed().subscribe((result) => {
      if (!result || !note._id) return;
      this._quoteService.updateQuoteNote(row._id as string, note._id, result).subscribe({
        next: (response) => { row.notes = response.notes; this.toaster.success('Note updated'); },
        error: (err) => this.toaster.error(err?.error?.message || 'Could not update the note'),
      });
    });
  }

  async onDeleteNote(row: Quotatation, note: QuoteNote): Promise<void> {
    if (!note._id) return;
    const { confirmed } = await this.confirm.open({
      tone: 'reject',
      title: 'Delete note?',
      message: `"${note.title}" will be removed from this quotation.`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    this._quoteService.deleteQuoteNote(row._id as string, note._id).subscribe({
      next: (response) => { row.notes = response.notes; this.toaster.success('Note deleted'); },
      error: (err) => this.toaster.error(err?.error?.message || 'Could not delete the note'),
    });
  }

  onAddEvent(row: Quotatation): void {
    this._eventActions.create({
      from: 'Quotation',
      collectionId: row._id as string,
      context: row.quoteId || (row._id as string),
      contactDetails: row.client?.contactDetails,
    }).subscribe((created) => {
      if (!created) { return; }
      this.eventsCache.delete(row._id as string);
      this.eventsFor(row);
    });
  }

  onToggleEvent(row: Quotatation, item: DetailTaskItem): void {
    this._eventActions.markCompleted(item).subscribe((ok) => {
      if (ok) { this.updateEvents(row, (evs) => evs.map((e) => (e._id === item.id ? { ...e, status: 'completed' } : e))); }
    });
  }

  async onEventOutcome(row: Quotatation, item: DetailTaskItem, status: 'success' | 'cancelled'): Promise<void> {
    (await this._eventActions.setOutcome(item, status)).subscribe((ok) => {
      if (ok) { this.updateEvents(row, (evs) => evs.map((e) => (e._id === item.id ? { ...e, status } : e))); }
    });
  }

  async onDeleteEvent(row: Quotatation, item: DetailTaskItem): Promise<void> {
    (await this._eventActions.delete(item)).subscribe((ok) => {
      if (ok) { this.updateEvents(row, (evs) => evs.filter((e) => e._id !== item.id)); }
    });
  }

  onPreviewEventFile(file: { id: string; name: string }): void {
    this._eventActions.previewFile(file);
  }

  onDeleteEventFile(row: Quotatation, item: DetailTaskItem, file: { id: string; name: string }): void {
    this._eventActions.deleteFile(item, file).subscribe((ok) => {
      if (!ok) { return; }
      this.updateEvents(row, (evs) => evs.map((e) =>
        e._id === item.id ? { ...e, eventFiles: (e.eventFiles || []).filter((f) => f.fileName !== file.id) } : e));
    });
  }

  /** LPO tab renders files as an inline document list (same pattern as the home-landing
   *  single-view page's Documents tab) instead of embedding the upload dialog component. */
  lpoFileUrl(fileName: string): string {
    return `${environment.api}/file/${encodeURIComponent(fileName)}`;
  }

  isLpoApproved(row: Quotatation): boolean {
    return row.dealData?.status === 'approved';
  }

  lpoFileKind(file: any): string {
    const name: string = file?.originalname || file?.fileName || '';
    const ext = name.split('.').pop();
    return ext ? ext.toUpperCase().slice(0, 4) : 'FILE';
  }

  onLpoPreview(file: any): void {
    this.fileOpener.openFile(file.fileName, file.originalname);
  }

  onLpoDownload(file: any): void {
    this._enquiryService.downloadFile(file.fileName).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.Response) {
          const fileContent: Blob = new Blob([event.body]);
          FileSaver.saveAs(fileContent, file.originalname);
        }
      },
      error: (error) => {
        if (error.status === 404) {
          this.toaster.warning('Sorry, the requested file was not found on the server.');
        } else {
          this.toaster.error('An error occurred while downloading the file.');
        }
      }
    });
  }

  onLpoRemoveFile(row: Quotatation, index: number): void {
    const file = row.lpoFiles?.[index];
    if (!file) { return; }
    this._quoteService.removeLpo(file.fileName, row._id as string).subscribe((response: any) => {
      if (response?.success) {
        row.lpoFiles?.splice(index, 1);
      }
    });
  }

  /** Renders LPO files through the shared home-landing style app-detail-documents component. */
  lpoDocuments(row: Quotatation): DetailDocument[] {
    return (row.lpoFiles || []).map((file: any) => ({
      id: file.fileName,
      name: file.originalname,
      kind: this.lpoFileKind(file),
    })).concat(presaleDocs(row.enqId));
  }

  lpoRemoveDetails(row: Quotatation) {
    return (doc: DetailDocument) => [
      { label: 'Quotation Id', value: row.quoteId ?? '' },
      { label: 'Customer', value: row.client?.companyName ?? '' },
      { label: 'File Name', value: doc.name },
    ];
  }

  private findLpoFile(row: Quotatation, doc: DetailDocument): any {
    return row.lpoFiles?.find((file: any) => file.fileName === doc.id)
      ?? presaleFilesOf(row.enqId).find((file: any) => file.fileName === doc.id);
  }

  onLpoPreviewDoc(row: Quotatation, doc: DetailDocument): void {
    const file = this.findLpoFile(row, doc);
    if (file) { this.onLpoPreview(file); }
  }

  onLpoDownloadDoc(row: Quotatation, doc: DetailDocument): void {
    const file = this.findLpoFile(row, doc);
    if (file) { this.onLpoDownload(file); }
  }

  onLpoRemoveDoc(row: Quotatation, doc: DetailDocument): void {
    const index = row.lpoFiles?.findIndex((file: any) => file.fileName === doc.id) ?? -1;
    if (index < 0) {
      if (presaleFilesOf(row.enqId).some((file: any) => file.fileName === doc.id)) this.toaster.warning('Presale documents can only be removed by presales');
      return;
    }
    this.onLpoRemoveFile(row, index);
  }

  canUploadLpo(row: Quotatation): boolean {
    return row.status === 'Won' && !row.lpoFiles?.length;
  }

  isUploadingFiles = false;
  readonly acceptedFiles = ALLOWED_UPLOAD_TYPES;

  startLpoUpload(row: Quotatation): void {
    if (!this.canUploadLpo(row)) return;
    this.modal.open<LpoUploadModalResult>(LpoUploadModalComponent, {
      width: '680px',
      data: {
        context: row.quoteId || (row._id as string),
        acceptedFiles: this.acceptedFiles,
      },
    }).afterClosed().subscribe((result) => {
      if (result?.files?.length) { this.uploadLpoFiles(row, result); }
    });
  }


  uploadLpoFiles(row: Quotatation, result: LpoUploadModalResult): void {
    const files = result.files || [];
    if (!files.length || this.isUploadingFiles || !this.canUploadLpo(row)) return;
    const formData = new FormData();
    formData.append('quoteId', row._id as string);
    if (result.customerPoNumber) formData.append('customerPoNumber', result.customerPoNumber);
    if (result.acceptedByName) formData.append('acceptedByName', result.acceptedByName);
    files.forEach((file) => formData.append('files', file));

    this.isUploadingFiles = true;
    this._quoteService.uploadLpo(formData).subscribe({
      next: (quote: Quotatation) => {
        this.isUploadingFiles = false;
        if (quote) {
          // The list can be re-filtered/reloaded while the upload runs, so look the row up again.
          const uploaded = this.rows.find((r) => r._id === row._id) ?? row;
          uploaded.lpoFiles = quote.lpoFiles;
          uploaded.customerAcceptance = quote.customerAcceptance;
        }
        // The drawer is not opened for them: Convert To Deal Sheet is the next step, taken when they are ready.
        this.toaster.success(row.status === 'Won' && !(row.dealData as any)?._id ? 'LPO uploaded. Use Convert To Deal Sheet when you are ready.' : 'Files uploaded successfully');
      },
      error: () => {
        this.isUploadingFiles = false;
        this.toaster.error('Failed to upload files');
      },
    });
  }

  /** Quotation whose deal sheet is being built; the deal drawer is open while this is set. */
  dealQuote: Quotatation | null = null;

  onDealSaved(res: Quotatation): void {
    const row = this.dealQuote;
    this.dealQuote = null;
    if (!row) return;
    row.optionalItems = res.optionalItems;
    row.dealData = res.dealData;
    this.toaster.success(`Deal sheet created for ${row.quoteId ?? 'quotation'}`);
  }

  generateExcelReport() {
    this.loader.start();
    const columns = [
      { header: 'Date', key: 'date', width: 15 },
      { header: 'Quote Id', key: 'quoteId', width: 20 },
      { header: 'Customer Name', key: 'customerName', width: 25 },
      { header: 'Description', key: 'description', width: 30 },
      { header: 'Sales Person', key: 'salesPerson', width: 25 },
      { header: 'Department', key: 'department', width: 20 },
      { header: 'Total Cost', key: 'totalCost', width: 15 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Deal Status', key: 'dealStatus', width: 15 }
    ];

    let access;
    let userId;
    this._employeeService.employeeData$.subscribe((employee) => {
      access = employee?.category.privileges.quotation.viewReport;
      userId = employee?._id;
      this.userId = userId;
    });

    let filterData = {
      search: this.searchQuery,
      page: this.page,
      row: Number.MAX_SAFE_INTEGER,
      salesPerson: this.selectedSalesPerson,
      customer: this.selectedCustomer,
      fromDate: this.fromDate,
      toDate: this.toDate,
      onDates: this.onDates,
      department: this.selectedDepartment,
      customerNot: this.customerNot,
      salesPersonNot: this.salesPersonNot,
      departmentNot: this.departmentNot,
      quoteStatus: this.selectedQuoteStatus,
      quoteStatusNot: this.quoteStatusNot,
      dealStatus: this.selectedDealStatus,
      dealStatusNot: this.dealStatusNot,
      access: access,
      userId: userId
    };
    this.subscriptions.add(
      this._quoteService.getQuotation(filterData)
        .subscribe((data: getQuotation) => {
          if (data) {
            // Sort quotations by date
            data.quotations.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());

            const rows = data.quotations.map((element: any) => ({
              date: this.datePipe.transform(element.quotedDate ?? element.date, 'dd/MM/yyyy'),
              quoteId: element.quoteId,
              customerName: element.client.companyName,
              description: element.subject,
              salesPerson: element.createdBy.firstName + ' ' + element.createdBy.lastName,
              department: element.department.departmentName,
              totalCost: this.numberFormat.transform(this.calculateDiscoutPrice(element)) + ' ' + element.currency,
              status: element.isExpired ? QuoteStatus.Expired : element.status,
              dealStatus: element.dealData?.status || 'N/A'
            }));

            void this.excelExport.download('quotations_report.xlsx', [{ name: 'Quotations', columns, rows }]);
          } else {
            this.toaster.warning('There is no quotation.');
          }
        })
    );
    this.loader.complete();
  }

  // --- follow-ups: schedule → log → next, same flow as enquiries -----------------------------------------------------

  /** Won, lost and expired quotes are done being chased. */
  isFollowUpClosed(row: Quotatation): boolean {
    return ['Won', 'Lost', 'Expired'].includes(String(row.status));
  }

  private readonly followUpViewFor = followUpViewer();

  followUpView(row: Quotatation): FollowUpViewModel {
    return this.followUpViewFor(row, row.followUp, this.isFollowUpClosed(row));
  }

  onScheduleFollowUp(row: Quotatation): void {
    const open = this.followUpView(row).open;
    this.modal.open<FollowUpModalResult>(FollowUpCreateModalComponent, {
      width: '520px',
      data: { context: row.quoteId || row._id, mode: 'schedule', dueDate: open?.dueIso || null },
    }).afterClosed().subscribe((result) => {
      if (result?.mode === 'schedule') this.saveFollowUp(row, this._quoteService.scheduleQuoteFollowUp(row._id as string, { dueDate: result.dueDate, note: result.note }), 'Follow-up scheduled');
    });
  }

  onLogFollowUp(row: Quotatation): void {
    const open = this.followUpView(row).open;
    this.modal.open<FollowUpModalResult>(FollowUpCreateModalComponent, {
      width: '520px',
      data: { context: row.quoteId || row._id, mode: 'complete', plannedFor: open?.due || null },
    }).afterClosed().subscribe((result) => {
      if (result?.mode === 'schedule') this.saveFollowUp(row, this._quoteService.scheduleQuoteFollowUp(row._id as string, { dueDate: result.dueDate, note: result.note }), 'Follow-up scheduled');
      else if (result?.mode === 'complete') {
        this.saveFollowUp(row, this._quoteService.completeQuoteFollowUp(row._id as string, {
          date: result.date, outcome: result.outcome, note: result.note, nextFollowUpDate: result.nextFollowUpDate,
        }), 'Follow-up logged');
      }
    });
  }

  async onCancelFollowUp(row: Quotatation): Promise<void> {
    const open = this.followUpView(row).open;
    if (!open) return;
    const { confirmed, reason } = await this.confirm.open({
      tone: 'warning',
      title: 'Cancel Follow-up',
      message: 'Close this follow-up without logging an outcome?',
      details: [{ label: 'Planned for', value: open.due }],
      reason: 'optional',
      confirmLabel: 'Cancel follow-up',
      cancelLabel: 'Keep',
    });
    if (!confirmed) return;
    this.saveFollowUp(row, this._quoteService.cancelQuoteFollowUp(row._id as string, reason), 'Follow-up cancelled');
  }

  private followUpSaving = false;

  private saveFollowUp(row: Quotatation, request: Observable<{ success: boolean; followUp: any }>, successMessage: string): void {
    if (this.followUpSaving) return;
    this.followUpSaving = true;
    request.subscribe({
      next: (response) => {
        row.followUp = response.followUp;
        this.followUpSaving = false;
        this.toaster.success(successMessage);
        // The Overdue / Today / Upcoming views depend on the new date, so reload them.
        if (this.activeViewId.startsWith('fu-')) this.getQuotations();
        else this.rows = [...this.rows];
      },
      error: (err) => {
        this.followUpSaving = false;
        this.toaster.error(err?.error?.message || 'Failed to save follow-up');
      },
    });
  }

  onViewChange(view: DataGridView<Quotatation>) {
    this.activeViewId = view.id;
    this.refreshViewCounts();
  }

  private viewCounts: Record<string, number> = {};

  /** Every tab shows its count from the server; the active tab uses the live (filtered) total. */
  private refreshViewCounts() {
    this.views = this.views.map((v) => {
      const count = v.id === this.activeViewId ? this.total : this.viewCounts[v.id];
      return { ...v, count, hideCount: count === undefined };
    });
  }

  private historyCache = new Map<string, BehaviorSubject<DetailTimelineEntry[]>>();
  private readonly historyLabels: Record<string, string> = {
    Created: 'Created', Updated: 'Edited', StatusChanged: 'Status changed', QuoteSent: 'Quote sent', FollowUpUpdated: 'Follow-up updated',
    CustomerAccepted: 'Customer accepted', CustomerRejected: 'Customer rejected', CustomerNoResponse: 'No response',
    OptionalItemsDecided: 'Optional items decided', DealApproved: 'Deal approved', DealRejected: 'Deal rejected', DealRevoked: 'Approval revoked',
  };

  /** The History tab is shown to everyone who can open the quotation. */
  canSeeHistory(_row: Quotatation): boolean {
    return true;
  }

  /** Quote edit log (editHistory) merged with the global audit log, newest first. */
  historyFor(row: Quotatation): Observable<DetailTimelineEntry[]> {
    const id = row._id;
    if (!id || !this.canSeeHistory(row)) return of<DetailTimelineEntry[]>([]);
    let subject = this.historyCache.get(id);
    if (!subject) {
      subject = new BehaviorSubject<DetailTimelineEntry[]>([]);
      this.historyCache.set(id, subject);
      forkJoin({
        quote: this._quoteService.getQuotationById(id).pipe(catchError(() => of(null))),
        audit: this.auditLog.getHistory('quotation', id).pipe(catchError(() => of([] as AuditLogEntry[]))),
      }).subscribe({
        next: ({ quote, audit }) => {
          const stamped: { at: number; entry: DetailTimelineEntry }[] = [];
          for (const e of ((quote as any)?.editHistory || []) as any[]) {
            const who = [e.editedBy?.firstName, e.editedBy?.lastName].filter(Boolean).join(' ');
            const at = e.editedAt ? new Date(e.editedAt) : null;
            const label = this.historyLabels[e.action] || 'Updated';
            const move = e.fromStatus || e.toStatus ? ` (${e.fromStatus || '—'} → ${e.toStatus || '—'})` : '';
            stamped.push({
              at: at?.getTime() || 0,
              entry: {
                text: `${label}${move}${e.reason ? ` — ${e.reason}` : ''}`,
                meta: [who, at ? formatAuditDate(at.toISOString()) : ''].filter(Boolean).join(' · '),
                tone: e.action === 'DealRejected' || e.action === 'CustomerRejected' ? 'bad' : e.action === 'DealApproved' || e.action === 'CustomerAccepted' || e.action === 'Created' ? 'good' : e.action === 'DealRevoked' ? 'warn' : 'info',
                changes: (e.changes || []).map((c: any) => ({ label: String(c.field ?? c.label ?? ''), from: String(c.oldValue ?? c.from ?? '—'), to: String(c.newValue ?? c.to ?? '—') })),
              },
            });
          }
          // Deal approve/reject/revoke already come from editHistory.
          const global = (audit || []).filter((r) => !['deal-approved', 'deal-rejected', 'deal-revoked'].includes(r.action));
          global.forEach((r) => stamped.push({ at: Date.parse(r.at) || 0, entry: toTimelineEntries([r])[0] }));
          subject!.next(stamped.sort((a, b) => b.at - a.at).map((s) => s.entry));
        },
        error: () => this.historyCache.delete(id),
      });
    }
    return subject.asObservable();
  }

  checkPermission() {
    this._employeeService.employeeData$.subscribe((data) => {
      this.createQuotation = canSeeCreateQuoteButton(data);
      this.isSuperAdmin = /^superadmin$/i.test(String(data?.category.role ?? ''));
      if (data?._id && !this.views.some((view) => view.id === 'mine')) {
        this.views = [
          this.views[0],
          { id: 'mine', label: 'My Quotations', filters: [{ id: 1, key: 'salesPerson', op: 'eq', value: data._id }] },
          ...this.views.slice(1),
        ];
      }
    });
  }

  calculateTotalPrice(j: number, k: number, quoteData: Quotatation) {
    return quoteData.optionalItems[0].items[j].itemDetails[k].unitSellingPrice * quoteData.optionalItems[0].items[j].itemDetails[k].quantity;
  }

  calculateSellingPrice(quoteData: Quotatation): number {
    let totalCost = 0;
    quoteData.optionalItems[0].items.forEach((item, j) => {
      item.itemDetails.forEach((itemDetail, k) => {
        totalCost += this.calculateTotalPrice(j, k, quoteData);
      });
    });

    return totalCost;
  }

  calculateDiscoutPrice(quoteData: Quotatation): number {
    return this.calculateSellingPrice(quoteData) - quoteData.optionalItems[0].totalDiscount;
  }

  formatAmount(quoteData: Quotatation): string {
    return `${this.numberFormat.transform(this.calculateDiscoutPrice(quoteData))} ${quoteData.currency}`;
  }

  departmentNames(element: { department?: getDepartment; departments?: getDepartment[] }): string {
    const departments = element?.departments?.length
      ? element.departments
      : element?.department
        ? [element.department]
        : [];
    return departments.map((dept) => dept?.departmentName).filter(Boolean).join(', ');
  }

  // ---- Deal sheet summary (the full sheet lives on the quotation view page) ----

  /** Derived tables are built once per deal snapshot; the panel re-renders on every change detection. */
  private dealViews = new WeakMap<object, { source: unknown; view: DealView }>();

  hasDeal(row: Quotatation): boolean {
    return hasDeal(row);
  }

  dealView(row: Quotatation): DealView {
    const cached = this.dealViews.get(row);
    if (cached && cached.source === row.dealData) return cached.view;
    const view = buildDealView(row, {
      number: (n) => this.numberFormat.transform(n),
      date: (v) => this.datePipe.transform(v as string, 'dd MMM yyyy'),
    });
    this.dealViews.set(row, { source: row.dealData, view });
    return view;
  }

  /** The full deal sheet detail view; the page reads its data from router state, like the deal sheet list sends it. */
  openDealSheet(row: Quotatation, event?: Event): void {
    event?.stopPropagation();
    if (!row?._id || !row.dealData) return;
    this._router.navigate(['/deal-sheet/view', row._id], {
      state: {
        approval: row.dealData.status === 'pending',
        quoteData: row,
        quoteItems: selectedDealItems(row.dealData.updatedItems),
        priceDetails: dealSheetPriceDetails(row.dealData.updatedItems, row.dealData.additionalCosts, row.dealData.totalDiscount),
        jobId: (row as any).job?._id,
        quoteView: false,
        returnUrl: this._router.url,
      },
    });
  }

  /** Light deal summary for the Deal Sheet tab: status, price, terms and approver, with no tables. */
  dealSummarySection(row: Quotatation): DetailOverviewSection {
    const deal: any = row.dealData;
    const approver = deal?.approvedBy && typeof deal.approvedBy === 'object'
      ? `${deal.approvedBy.firstName ?? ''} ${deal.approvedBy.lastName ?? ''}`.trim() : '';
    const full = this.hasDeal(row);
    return {
      title: 'Deal Sheet',
      columns: '2',
      visible: !!row.dealData,
      emptyMessage: 'No deal data for this quotation yet.',
      fields: [
        { type: 'field', label: 'Deal Id', value: deal?.dealId, numeric: true, noHover: true, visible: full },
        { type: 'dg', key: 'dealStatus', label: 'Status', noHover: true },
        { type: 'field', label: 'Selling price', value: full ? this.dealView(row).sellingPrice : '', numeric: true, noHover: true, visible: full },
        { type: 'field', label: 'Payment terms', value: deal?.paymentTerms || '—', noHover: true, visible: full },
        { type: 'field', label: 'Approved by', value: approver, noHover: true, visible: !!approver },
      ],
    };
  }

  private handoverStep(row: Quotatation): { stage: string; next: string; tone: 'neutral' | 'info' | 'warn' | 'good' | 'bad' } {
    const dealStatus = row.dealData?.status?.toLowerCase();
    if (row.status !== QuoteStatus.Won) {
      return { stage: 'Quotation not won', next: 'Mark the quote Won after customer confirmation.', tone: row.status === QuoteStatus.Lost ? 'bad' : 'neutral' };
    }
    if (!row.lpoFiles?.length) {
      return { stage: 'Waiting for customer LPO', next: 'Upload the customer LPO to accept the quote.', tone: 'warn' };
    }
    if (!row.dealData || !(row.dealData as any)._id) {
      return { stage: 'LPO received', next: 'Convert the quotation to a deal sheet.', tone: 'info' };
    }
    if (dealStatus === 'pending') {
      return { stage: 'Deal sheet pending approval', next: 'Wait for deal sheet approval before job handover.', tone: 'warn' };
    }
    if (dealStatus === 'approved') {
      return { stage: 'Deal sheet approved', next: 'Create or continue the job sheet from the Job Sheet module.', tone: 'good' };
    }
    if (dealStatus === 'rejected') {
      return { stage: 'Deal sheet rejected', next: 'Revise and resubmit the deal sheet, or update the quote status.', tone: 'bad' };
    }
    return { stage: `Deal sheet ${dealStatus || 'in progress'}`, next: 'Review the deal sheet status.', tone: 'info' };
  }

  /** Details tab config for a quotation row: General/Description sections plus Deal Status when a deal exists. */
  overviewSections(row: Quotatation): DetailOverviewSection[] {
    const handover = this.handoverStep(row);
    return [
      {
        title: 'General',
        columns: '2',
        fields: [
          { type: 'field', label: 'Quote Id', value: row.quoteId, numeric: true },
          { type: 'field', label: 'Status', value: row.status || '—', noHover: true },
          { type: 'field', label: 'Customer', value: row.client?.companyName },
          { type: 'dg', key: 'salesPerson' },
          ...(row.createdByUser ? [{ type: 'field' as const, label: 'Created By User', value: this.fullName(row.createdByUser), noHover: true }] : []),
          { type: 'field', label: 'Department', value: this.departmentNames(row) },
          { type: 'field', label: 'Quoted Date', value: this.datePipe.transform(row.quotedDate ?? row.date, 'dd MMM yyyy') },
          { type: 'field', label: 'Closing / Valid Until', value: (row.closingDate || row.validityDate) ? this.datePipe.transform(row.closingDate || row.validityDate, 'dd MMM yyyy') : '—', noHover: true },
          { type: 'field', label: 'Payment Terms', value: row.paymentTerms || '—', noHover: true },
          { type: 'field', label: 'Delivery Terms', value: row.deliveryTerms || '—', noHover: true },
          // Only worth a row once the quote has actually been revised.
          ...(row.revision ? [{ type: 'field' as const, label: 'Revision', value: `Rev ${row.revision}`, noHover: true }] : []),
        ],
      },
      ...(isPresaleLocked(row) ? [{
        title: 'Presale update',
        columns: '2' as const,
        fields: [
          { type: 'field' as const, label: 'State', value: row.status === QuoteStatus.Estimated ? 'Estimate returned. Accept it to create a new revision, or send it back.' : 'With presales. The quote is locked until the estimate comes back.', noHover: true },
          { type: 'field' as const, label: 'Requested', value: row.presaleRevision?.note || '—', noHover: true },
          { type: 'field' as const, label: 'Presale note', value: row.presaleRevision?.proposedEstimate?.presaleNote || '—', noHover: true, visible: row.status === QuoteStatus.Estimated },
          { type: 'field' as const, label: 'Deal sheet', value: 'Under revision. It is invalidated when the new estimate is accepted.', noHover: true, visible: !!row.presaleRevision?.dealUnderRevision },
        ],
      }] : []),
      {
        title: 'Overview',
        fields: [
          { type: 'field', label: 'Subject', value: row.subject, noHover: true },
          { type: 'field', label: 'Amount', value: this.formatAmount(row), numeric: true, noHover: true },
          { type: 'field', label: 'Total Cost', value: `${this.numberFormat.transform(this.overviewCost(row))} ${row.currency}`, numeric: true, noHover: true },
          { type: 'field', label: 'Discount', value: this.overviewDiscount(row) ? `${this.numberFormat.transform(this.overviewDiscount(row))} ${row.currency}` : '—', numeric: true, noHover: true },
          { type: 'field', label: 'Lost Reason', value: row.lostReason || '—', noHover: true, visible: row.status === 'Lost' },
          { type: 'field', label: 'Customer PO', value: row.customerAcceptance?.customerPoNumber || '—', noHover: true, visible: !!row.customerAcceptance },
          { type: 'field', label: 'Accepted By', value: row.customerAcceptance?.acceptedByName || '—', noHover: true, visible: !!row.customerAcceptance },
        ],
      },
      {
        title: 'Deal Sheet',
        columns: '2',
        fields: [
          { type: 'field', label: 'Current step', value: handover.stage, tone: handover.tone, noHover: true },
          { type: 'field', label: 'LPO status', value: row.lpoFiles?.length ? `${row.lpoFiles.length} file(s) uploaded` : 'Not uploaded', noHover: true },
          { type: 'field', label: 'Deal sheet', value: row.dealData?.dealId || 'Not created', noHover: true },
          { type: 'field', label: 'Deal sheet price', value: row.dealData ? `${this.numberFormat.transform(this.dealValue(row))} ${row.currency}` : '—', numeric: true, noHover: true },
          { type: 'field', label: 'Total cost', value: row.dealData ? `${this.numberFormat.transform(this.dealCosts(row).total)} ${row.currency}` : '—', numeric: true, noHover: true },
          { type: 'field', label: 'Additional cost', value: row.dealData ? `${this.numberFormat.transform(this.dealCosts(row).additional)} ${row.currency}` : '—', numeric: true, noHover: true },
          { type: 'field', label: 'Supplier discount', value: row.dealData ? `${this.numberFormat.transform(this.dealCosts(row).supplierDiscount)} ${row.currency}` : '—', numeric: true, noHover: true },
        ],
      },
    ];
  }

  /** Quote cost: unit cost × quantity over the first option's lines. */
  private overviewCost(r: Quotatation): number {
    return (r.optionalItems?.[0]?.items ?? []).reduce(
      (sum: number, item: any) => sum + (item.itemDetails ?? []).reduce((s: number, d: any) => s + (Number(d.unitCost) || 0) * (Number(d.quantity) || 0), 0),
      0,
    );
  }

  private overviewDiscount(r: Quotatation): number {
    return Number(r.optionalItems?.[0]?.totalDiscount) || 0;
  }

  /** Deal sheet cost breakdown: net total cost (same as the deal sheet list), additional costs, supplier discounts. */
  private dealCosts(r: Quotatation): { total: number; additional: number; supplierDiscount: number } {
    const d: any = r.dealData;
    let additional = 0, supplierDiscount = 0;
    for (const c of d?.additionalCosts ?? []) {
      const v = Number(c.value) || 0;
      if (c.type === 'Supplier Discount') supplierDiscount += v;
      else if (c.type !== 'Customer Discount') additional += v;
    }
    const total = Number(dealSheetPriceDetails(d?.updatedItems, d?.additionalCosts, d?.totalDiscount).totalCost) || 0;
    return { total, additional, supplierDiscount };
  }

  private fullName(person?: { firstName?: string; lastName?: string } | string): string {
    if (!person || typeof person === 'string') return '—';
    return `${person.firstName || ''} ${person.lastName || ''}`.trim() || '—';
  }

  private personId(person?: { _id?: string } | string): string {
    return typeof person === 'string' ? person : person?._id ?? '';
  }

  /** Only the quote owner (or a Super Admin) works the presale-update flow. */
  private isQuoteOwnerOrAdmin(row: Quotatation): boolean {
    return this.isSuperAdmin || (!!this.userId && this.personId(row.createdBy) === this.userId);
  }

  async onRequestPresale(row: Quotatation): Promise<void> {
    const { confirmed, reason } = await this.confirm.open({
      tone: 'warning',
      title: 'Request presale update',
      message: 'Presales will rework the estimate for this quote. The quote is locked until they send it back.',
      details: [{ label: 'Quote', value: row.quoteId ?? '' }, { label: 'Current status', value: row.status }],
      reason: true,
      reasonLabel: 'What should presales change?',
      confirmLabel: 'Send to presales',
    });
    if (!confirmed || !reason) return;
    this._enquiryService.requestQuotePresale(row._id as string, reason).subscribe({
      next: () => { this.toaster.success('Quote sent to presales'); this.getQuotations(); },
      error: (e) => this.toaster.error(e?.error?.message || 'Failed to send the quote to presales.'),
    });
  }

  async onCancelPresale(row: Quotatation): Promise<void> {
    const { confirmed } = await this.confirm.open({
      tone: 'warning',
      title: 'Cancel presale request',
      message: 'The quote returns to its previous status. This only works while presales has not started on the estimate.',
      details: [{ label: 'Quote', value: row.quoteId ?? '' }],
      confirmLabel: 'Cancel request',
    });
    if (!confirmed) return;
    this._enquiryService.cancelQuotePresale(row._id as string).subscribe({
      next: () => { this.toaster.success('Presale request cancelled'); this.getQuotations(); },
      error: (e) => this.toaster.error(e?.error?.message || 'Failed to cancel the presale request.'),
    });
  }

  /** Quote whose returned estimation is open in the drawer. */
  estimateQuote: Quotatation | null = null;

  async onAcceptPresale(row: Quotatation): Promise<void> {
    const { confirmed } = await this.confirm.open({
      tone: 'approve',
      title: 'Accept the updated estimate',
      message: 'The returned estimate replaces the quote items and becomes a new revision in Work In Progress.',
      details: [{ label: 'Quote', value: row.quoteId ?? '' }, ...(row.dealData?.status ? [{ label: 'Deal sheet', value: 'The current deal sheet will be invalidated' }] : [])],
      confirmLabel: 'Submit',
    });
    if (!confirmed) return;
    this._enquiryService.acceptQuotePresale(row._id as string).subscribe({
      next: () => { this.estimateQuote = null; this.toaster.success('Estimate merged into the quote'); this.getQuotations(); },
      error: (e) => this.toaster.error(e?.error?.message || 'Failed to accept the estimate.'),
    });
  }

  async onSendBackPresale(row: Quotatation): Promise<void> {
    const { confirmed, reason } = await this.confirm.open({
      tone: 'warning',
      title: 'Send back to presales',
      message: 'The estimate returns to presales for another revision.',
      reason: true,
      reasonLabel: 'What is still wrong?',
      confirmLabel: 'Send back',
    });
    if (!confirmed || !reason) return;
    this._enquiryService.sendBackQuotePresale(row._id as string, reason).subscribe({
      next: () => { this.estimateQuote = null; this.toaster.success('Returned to presales as a new job'); this.getQuotations(); },
      error: (e) => this.toaster.error(e?.error?.message || 'Failed to send the estimate back.'),
    });
  }

  private isCreatorOnlyView(row: Quotatation): boolean {
    if (!this.userId) return false;
    return this.personId(row.createdByUser) === this.userId && this.personId(row.createdBy) !== this.userId;
  }
}
