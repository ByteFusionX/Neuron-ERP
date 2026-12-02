import { CommonModule, DatePipe } from '@angular/common';
import { Component, ViewChild, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, forkJoin, map, Observable, Subscription } from 'rxjs';
import { AuditLogService } from 'src/app/core/services/audit-log.service';
import { toTimelineEntries } from 'src/app/shared/utils/audit-timeline.util';
import { PurchaseService } from 'src/app/core/services/purchase/purchase.service';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { ConfirmDialogService } from 'src/app/shared/components/confirm-dialog';
import { ActionButtonComponent } from 'src/app/shared/components/action-button/action-button.component';
import { DataGridComponent } from 'src/app/shared/components/data-grid/data-grid.component';
import {
  DataGridBreadcrumb,
  DataGridColumn,
  DataGridDetailTab,
  DataGridQuery,
  DataGridRowAction,
  DataGridRowActionEvent,
  DataGridView,
} from 'src/app/shared/components/data-grid/data-grid.model';
import { DetailOverviewSection, DetailTableColumn, DetailTimelineEntry } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { DetailOverviewComponent } from 'src/app/shared/components/detail-panel/detail-overview.component';
import { DetailTableComponent } from 'src/app/shared/components/detail-panel/detail-table.component';
import { DetailTimelineComponent } from 'src/app/shared/components/detail-panel/detail-timeline.component';
import { CreatePurchaseComponent } from '../create-purchase/create-purchase.component';
import { ApprovalJourneyComponent } from 'src/app/shared/components/approval-journey/approval-journey.component';
import { ApprovalJourneyStage } from 'src/app/shared/components/approval-journey/approval-journey.model';
import { ModalService } from 'src/app/shared/components/modal';
import { ResetWorkflowComponent, ResetWorkflowModalData } from 'src/app/modules/presales/pages/reset-workflow/reset-workflow.component';
import { WorkflowService } from 'src/app/core/services/workflow.service';
import { WorkflowFeature } from 'src/app/shared/interfaces/workflow.interface';

// A saved draft is stored as 'In Progress' (the server turns New into In Progress on save).
const ALL_STATUSES = ['New', 'In Progress', 'Pending', 'Approved', 'Rejected', 'Revoked'];
const IN_PROGRESS_STATUSES = ['In Progress'];
const PENDING_STATUSES = ['Pending'];
const APPROVED_STATUSES = ['Approved'];

const STATUS_BADGE_CLASSES: Record<string, string> = {
  Approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900 dark:border-emerald-900',
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900 dark:border-amber-900',
  New: 'bg-sky-50 text-sky-700 ring-sky-200 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900 dark:border-sky-900',
  'In Progress': 'bg-sky-50 text-sky-700 ring-sky-200 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900 dark:border-sky-900',
  Rejected: 'bg-rose-50 text-rose-700 ring-rose-200 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900 dark:border-rose-900',
  Revoked: 'bg-rose-50 text-rose-700 ring-rose-200 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900 dark:border-rose-900',
};

@Component({
  selector: 'app-general-purchase-list',
  imports: [CommonModule, DataGridComponent, DetailOverviewComponent, DetailTableComponent, DetailTimelineComponent, ActionButtonComponent, CreatePurchaseComponent, ApprovalJourneyComponent],
  providers: [DatePipe],
  templateUrl: './general-purchase-list.component.html',
  styleUrl: './general-purchase-list.component.css',
})
export class GeneralPurchaseListComponent {
  @ViewChild('grid') grid!: DataGridComponent<any>;

  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private purchaseService = inject(PurchaseService);
  private notificationService = inject(ToastrService);
  private datePipe = inject(DatePipe);
  private auditLog = inject(AuditLogService);
  private employeeService = inject(EmployeeService);
  private confirmDialog = inject(ConfirmDialogService);
  private modal = inject(ModalService);
  private workflowService = inject(WorkflowService);
  private prWorkflowSteps: { id: string; label: string }[] = [];
  private subscriptions = new Subscription();

  isSuperAdmin = false;
  canApprovePR = false;
  myId = '';

  rows: any[] = [];
  total = 0;
  isLoading = false;
  detailLoading = false;

  breadcrumbs: DataGridBreadcrumb[] = [{ label: 'Home', link: '/' }, { label: 'Purchase' }, { label: 'General' }];
  views: DataGridView<any>[] = [
    { id: 'all', label: 'All' },
    { id: 'inProgress', label: 'In Progress' },
    { id: 'pending', label: 'Pending' },
    { id: 'approved', label: 'Approved' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'revoked', label: 'Revoked' },
  ];
  detailTabs: DataGridDetailTab[] = [
    { id: 'overview', label: 'Details', icon: 'info' },
    { id: 'items', label: 'Items', icon: 'card' },
    { id: 'approval', label: 'Workflow', icon: 'activity' },
    { id: 'history', label: 'History', icon: 'activity' },
  ];
  itemColumns: DetailTableColumn[] = [
    { key: 'item', label: 'Item', type: 'html', truncate: true },
    { key: 'qty', label: 'Qty', type: 'number' },
    { key: 'price', label: 'Price', type: 'currency' },
    { key: 'amount', label: 'Amount', type: 'currency', total: true },
  ];
  columns: DataGridColumn<any>[] = [];
  rowActions: DataGridRowAction<any>[] = [];

  private activeViewId = 'all';
  page = 1;
  row = 15;
  searchQuery = '';

  ngOnInit(): void {
    this.buildColumns();
    this.buildRowActions();

    this.subscriptions.add(
      this.employeeService.employeeData$.subscribe((data: any) => {
        this.isSuperAdmin = /^superadmin$/i.test(data?.category?.role ?? '');
        this.myId = data?._id ?? '';
        this.canApprovePR = this.isSuperAdmin
          || data?.category?.privileges?.purchase?.canApprovePR === true
          || data?.extraPrivileges?.purchase?.canApprovePR === true;
      })
    );

    this.subscriptions.add(
      this.workflowService.getWorkflows({ feature: WorkflowFeature.PURCHASE_APPROVAL }).subscribe((response) => {
        const steps = (response?.data?.[0]?.steps ?? []).filter((st: any) => st.enabled !== false && !/^superadmin$/i.test(st.role?.role ?? ''));
        this.prWorkflowSteps = [...steps].sort((a: any, b: any) => b.order - a.order)
          .map((st: any) => ({ id: String(st.role?._id ?? st.role), label: st.role?.categoryName ?? '—' }));
      })
    );

    this.route.queryParams.subscribe((params) => {
      this.page = params['page'] ? parseInt(params['page'], 10) : 1;
      this.row = [5, 15, 30, 50].includes(parseInt(params['row'], 10)) ? parseInt(params['row'], 10) : 15;
      this.searchQuery = params['search'] || '';
      this.activeViewId = params['view'] || 'all';
      if (this.grid) this.grid.page = this.page;
      this.getPurchases();
    });
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** The approver who last approved or rejected this PR. */
  private actionedBy(r: any): string {
    const acted = (r.approvalStatus ?? []).filter((a: any) => a.updatedBy && a.status && a.status !== 'pending');
    if (!acted.length) return '-';
    const time = (a: any) => new Date(a.updatedDate || a.updatedAt || 0).getTime();
    const last = acted.reduce((a: any, b: any) => (time(b) >= time(a) ? b : a));
    const p = last.updatedBy;
    return typeof p === 'object' ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || '-' : '-';
  }

  private buildColumns(): void {
    this.columns = [
      { key: 'date', label: 'Date', type: 'date', sortable: true, width: '120px', valueGetter: (r) => r.approvedDate || r.createdAt },
      { key: 'purchaseNo', label: 'Purchase No' },
      { key: 'createdBy', label: 'Created By', valueGetter: (r) => this.createdBy(r) },
      { key: 'actionedBy', label: 'Actioned By', valueGetter: (r) => this.actionedBy(r) },
      {
        key: 'totalLpo', label: 'LPO Value',
        valueGetter: (r) => this.formatAmount(r),
      },
      { key: 'remainingPoQuantity', label: 'Remaining', align: 'right', valueGetter: (r) => r.remainingPoQuantity ?? '-' },
      {
        key: 'status', label: 'Status', type: 'badge',
        valueGetter: (r) => this.capitalizeStatus(['New', 'In Progress', 'Rejected', 'Revoked'].includes(r.status) ? r.status : (r.overallStatus || r.status || 'Pending')),
        badgeClasses: STATUS_BADGE_CLASSES,
      },
    ];
  }

  /** 'PENDING' / 'in_progress' → 'Pending' / 'In Progress', so the pill reads the same and matches the badge colours. */
  private capitalizeStatus(value: string): string {
    return String(value ?? '')
      .replace(/[_-]+/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  private buildRowActions(): void {
    this.rowActions = [
      { id: 'view', label: 'View PR', icon: 'eye', quick: true },
      { id: 'edit', label: 'Edit', icon: 'pencil', quick: true, hidden: (r) => !this.canEdit(r) },
      // Same POs drawer as the PR list: one card per supplier with Create PO / Place order.
      { id: 'sendApproval', label: 'Send for approval', icon: 'send', quick: true, hidden: (r) => !['New', 'In Progress', 'Rejected', 'Revoked'].includes(r.status) || !this.hasItems(r) },
      { id: 'pos', label: 'Initiate PO', icon: 'send', quick: true, hidden: (r) => !this.isFullyApproved(r) },
      { id: 'approve', label: 'Approve', icon: 'check', quick: true, hidden: (r) => !this.canDecide(r) },
      { id: 'reject', label: 'Reject', icon: 'close', quick: true, variant: 'danger', hidden: (r) => !this.canDecide(r) },
      { id: 'revoke', label: 'Revoke', icon: 'close', quick: true, variant: 'danger', hidden: (r) => r.status !== 'Approved' || !this.canApprovePR },
      { id: 'resetWorkflow', label: 'Reset Workflow', icon: 'refresh', hidden: (r) => r.status !== 'Pending' || !this.isSuperAdmin },
    ];
  }

  /** Approved on the PR itself and no approval stage still waiting. */
  private isFullyApproved(r: any): boolean {
    return r.status === 'Approved' && String(r.overallStatus || 'approved').toLowerCase() === 'approved';
  }

  private hasItems(r: any): boolean {
    return Array.isArray(r.items) && r.items.length > 0;
  }

  /** Every product line has a chosen, priced supplier (or is marked short with a reason), same rule as the PR list. */
  private allAwarded(r: any): boolean {
    const lines = (r.items ?? []).flatMap((item: any) => item.itemDetails ?? []).filter((d: any) => Number(d.quantity) > 0);
    return lines.length > 0 && lines.every((d: any) => {
      if (d.short && String(d.shortReason || '').trim()) return true;
      const won = (d.comparisons ?? []).filter((c: any) => c.selected);
      if (!won.length) return false;
      if (won.some((c: any) => !c.supplierId || !(Number(c.unitPrice) > 0))) return false;
      if (!won.some((c: any) => c.awardedQty)) return true;
      return won.reduce((sum: number, c: any) => sum + (Number(c.awardedQty) || Number(d.quantity) || 0), 0) + 0.0001 >= Number(d.quantity);
    });
  }

  private hasCatalogueGaps(r: any): boolean {
    return (r.items ?? []).some((item: any) => (item.itemDetails ?? []).some((d: any) =>
      String(d.detail || '').trim() && !String(d.itemCode || '').trim()));
  }

  /** Moves a saved draft to Pending without opening the drawer. */
  async sendForApproval(row: any): Promise<void> {
    if (!this.hasItems(row)) {
      this.notificationService.error('Add at least one item before sending for approval');
      return;
    }
    if (!this.allAwarded(row)) {
      this.notificationService.error('Choose a priced supplier for every item before sending for approval');
      this.onEditPurchase(row);
      return;
    }
    if (this.hasCatalogueGaps(row)) {
      this.notificationService.warning('Some items are not in the product catalogue. Pick the product or use + Create product, then send for approval.');
      this.onEditPurchase(row);
      return;
    }
    const { confirmed, reason } = await this.confirmDialog.open({
      tone: 'approve',
      title: 'Send for approval?',
      message: 'The purchase request goes to the approver and can no longer be edited unless it is rejected or revoked.',
      details: [{ label: 'PR No', value: row.purchaseNo || '-' }],
      confirmLabel: 'Send for approval',
      reason: 'optional',
      reasonLabel: 'Note to approver',
      reasonMaxLength: 500,
    });
    if (!confirmed) return;
    this.subscriptions.add(
      this.purchaseService.updatePurchase(row._id, { status: 'Pending', submitNote: reason ?? '' } as any).subscribe({
        next: () => {
          this.notificationService.success('Sent for approval');
          row.status = 'Pending';
          this.getPurchases();
        },
        error: (error) => this.notificationService.error(error?.error?.message || 'Failed to send for approval'),
      })
    );
  }

  resetWorkflow(row: any): void {
    const data: ResetWorkflowModalData = {
      jobId: row._id,
      context: row.purchaseNo,
      contextLabel: 'Purchase request',
      description: 'Tick the approval stages that get another chance on this purchase request. Unticked stages are skipped for this request only.',
      stages: this.prWorkflowSteps,
      restart: (ids) => this.purchaseService.resetPurchaseWorkflow(row._id, ids),
    };
    this.modal.open<boolean>(ResetWorkflowComponent, { width: '520px', data })
      .afterClosed().subscribe((reset) => { if (reset) this.getPurchases(); });
  }

  /** Drafts, rejected and revoked requests can be edited; pending/approved ones are locked. */
  canEdit(r: any): boolean {
    return ['New', 'In Progress', 'Rejected', 'Revoked'].includes(r.status);
  }

  /** Takes an approved PR back out of approval so it can be edited and sent again. */
  async revoke(row: any): Promise<void> {
    const { confirmed, reason } = await this.confirmDialog.open({
      tone: 'reject',
      title: 'Revoke purchase request',
      message: 'This approved purchase request goes back to its creator to be edited and sent for approval again. Products already on a purchase order keep their quantity and ordered suppliers; the rest can change.',
      details: [{ label: 'PR No', value: row.purchaseNo || '-' }],
      confirmLabel: 'Revoke',
      reason: true,
      reasonLabel: 'Revoke reason',
    });
    if (!confirmed) return;
    if (!reason?.trim()) {
      this.notificationService.error('Revoke reason is required');
      return;
    }
    this.subscriptions.add(
      this.purchaseService.revokePurchase(row._id, reason.trim()).subscribe({
        next: () => {
          this.notificationService.success('Purchase request revoked');
          this.getPurchases();
        },
        error: (error) => this.notificationService.error(error?.error?.message || 'Failed to revoke purchase request'),
      })
    );
  }

  /** Pending PRs only, approvers only, and never the creator deciding their own PR (Super Admin excepted). */
  private canDecide(r: any): boolean {
    if (r.status !== 'Pending' || !this.canApprovePR) return false;
    if (this.isSuperAdmin) return true;
    const creator = r.createdBy?._id ?? r.createdBy;
    return !(creator && creator === this.myId);
  }

  async decide(row: any, status: 'approved' | 'rejected'): Promise<void> {
    const approve = status === 'approved';
    const { confirmed, reason } = await this.confirmDialog.open({
      tone: approve ? 'approve' : 'reject',
      title: approve ? 'Approve purchase request' : 'Reject purchase request',
      message: approve ? 'Your approval moves this purchase request on.' : 'This purchase request will be sent back to its creator.',
      details: [{ label: 'PR No', value: row.purchaseNo || '-' }],
      confirmLabel: approve ? 'Approve' : 'Reject',
      reason: approve ? 'optional' : true,
      reasonLabel: approve ? 'Approval comment' : 'Rejection reason',
    });
    if (!confirmed) return;
    if (!approve && !reason?.trim()) {
      this.notificationService.error('Rejection reason is required');
      return;
    }
    this.subscriptions.add(
      this.purchaseService.updatePurchaseStatus(row._id, status, reason ?? '').subscribe({
        next: () => {
          this.notificationService.success(approve ? 'Purchase approved successfully' : 'Purchase rejected successfully');
          this.getPurchases();
        },
        error: (error) => this.notificationService.error(error?.error?.message || `Failed to ${approve ? 'approve' : 'reject'} purchase`),
      })
    );
  }

  private statusesForView(viewId: string): string[] {
    switch (viewId) {
      case 'inProgress': return IN_PROGRESS_STATUSES;
      case 'pending': return PENDING_STATUSES;
      case 'rejected': return ['Rejected'];
      case 'revoked': return ['Revoked'];
      case 'approved': return APPROVED_STATUSES;
      default: return ALL_STATUSES;
    }
  }

  private poProgressForView(viewId: string): 'completed' | undefined {
    return viewId === 'completed' ? 'completed' : undefined;
  }

  /** Column filters from the grid, sent with the list and export (tab counts ignore them). */
  private gridFilters: unknown[] = [];

  /** Grid keys whose server field differs from the PR list's same-named key. */
  private static readonly SERVER_KEYS: Record<string, string> = { date: 'gpDate', status: 'gpStatus' };

  onQueryChange(query: DataGridQuery): void {
    this.gridFilters = (query.filters ?? []).map((f) => ({ ...f, key: GeneralPurchaseListComponent.SERVER_KEYS[f.key] ?? f.key }));
    this.searchQuery = query.search;
    this.page = query.page;
    this.row = query.pageSize;
    this.activeViewId = query.viewId || 'all';
    this.getPurchases();
    this.updateUrlParams();
  }

  private purchaseParams(page: number, row: number): any {
    return {
      page,
      row,
      status: this.statusesForView(this.activeViewId),
      search: this.searchQuery || undefined,
      sourceType: 'manual',
      poProgress: this.poProgressForView(this.activeViewId),
      filters: this.gridFilters.length ? this.gridFilters : undefined,
    };
  }

  /** Export pulls every general purchase on the current tab, not just the visible page. */
  exportFetch = (page: number, row: number): Observable<{ rows: any[]; total: number }> =>
    this.purchaseService.getPurchases(this.purchaseParams(page, row))
      .pipe(map((res: any) => ({ rows: res?.purchase?.data ?? [], total: res?.purchase?.total ?? 0 })));

  getPurchases(): void {
    this.isLoading = true;
    this.subscriptions.add(
      this.purchaseService.getPurchases(this.purchaseParams(this.page, this.row)).subscribe({
        next: (response) => {
          this.rows = response.purchase.data;
          this.historyCache.clear();
          this.total = response.purchase.total ?? 0;
          this.isLoading = false;
        },
        error: (error) => {
          this.notificationService.error('Failed to load general requests');
          console.error('Error loading general requests:', error);
          this.isLoading = false;
        },
      })
    );

    this.loadViewCounts();
  }

  private loadViewCounts(): void {
    const requests = this.views.reduce((acc, view) => {
      acc[view.id] = this.purchaseService.getPurchases({
        page: 1,
        row: 1,
        status: this.statusesForView(view.id),
        search: this.searchQuery || undefined,
        sourceType: 'manual',
        poProgress: this.poProgressForView(view.id),
      });
      return acc;
    }, {} as Record<string, ReturnType<PurchaseService['getPurchases']>>);

    this.subscriptions.add(
      forkJoin(requests).subscribe({
        next: (results) => {
          this.views = this.views.map((view) => ({
            ...view,
            count: results[view.id]?.purchase?.total ?? 0,
          }));
        },
        error: (error) => console.error('Error loading general counts:', error),
      })
    );
  }

  private updateUrlParams(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        page: this.page !== 1 ? this.page : null,
        row: this.row !== 15 ? this.row : null,
        search: this.searchQuery || null,
        view: this.activeViewId !== 'all' ? this.activeViewId : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  onRowAction(event: DataGridRowActionEvent<any>): void {
    const { action, row } = event;
    if (action.id === 'view') this.openFullPurchase(row);
    if (action.id === 'edit') this.onEditPurchase(row);
    if (action.id === 'pos') this.openPos(row);
    if (action.id === 'revoke') this.revoke(row);
    if (action.id === 'sendApproval') void this.sendForApproval(row);
    if (action.id === 'resetWorkflow') this.resetWorkflow(row);
    if (action.id === 'approve') this.decide(row, 'approved');
    if (action.id === 'reject') this.decide(row, 'rejected');
  }

  onRowOpen(): void {
    this.detailLoading = true;
    setTimeout(() => (this.detailLoading = false), 250);
  }

  openFullPurchase(row: any, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(['/purchase/view-purchase', row._id]);
  }

  purchaseTitle = (r: any) => r.purchaseNo ?? '';
  purchaseSubtitle = (r: any) => r.supplierId?.supplierName || this.createdBy(r);

  createdBy(row: any): string {
    return row.createdBy ? `${row.createdBy.firstName} ${row.createdBy.lastName}`.trim() : '-';
  }

  formatAmount(row: any): string {
    const value = this.netLpo(row);
    const formatted = value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return row?.currency ? `${formatted} ${row.currency}` : formatted;
  }

  /** LPO value after the General discount and any per-supplier discounts. */
  netLpo(row: any): number {
    const gross = typeof row?.totalLpo === 'number' ? row.totalLpo : parseFloat(row?.totalLpo) || 0;
    const sd = row?.supplierDiscounts ?? {};
    const perSupplier = (sd.suppliers ?? []).reduce((s: number, x: any) => s + (Number(x?.discount) || 0), 0);
    const discount = perSupplier + (Number(sd.totalDiscount) || 0);
    return Math.max(0, gross - discount);
  }

  itemRows(row: any): Record<string, any>[] {
    const rows: Record<string, any>[] = [];
    (row.items ?? []).forEach((item: any) => {
      (item.itemDetails ?? []).forEach((d: any) => {
        rows.push({ item: String(d.detail ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), qty: d.quantity, price: d.unitCost, amount: (d.quantity ?? 0) * (d.unitCost ?? 0) });
      });
    });
    return rows;
  }

  private historyCache = new Map<string, BehaviorSubject<DetailTimelineEntry[]>>();

  /** Audit-log events (approve/reject excluded, the approval steps below already show them). */
  auditFor(row: any): Observable<DetailTimelineEntry[]> {
    let subject = this.historyCache.get(row._id);
    if (!subject) {
      subject = new BehaviorSubject<DetailTimelineEntry[]>([]);
      this.historyCache.set(row._id, subject);
      this.auditLog.getHistory('generalPurchaseRequest', row._id).subscribe({
        next: (entries) => subject!.next(toTimelineEntries((entries || []).filter((e) => e.action !== 'approved'))),
        error: () => this.historyCache.delete(row._id),
      });
    }
    return subject.asObservable();
  }

  historyEntries(row: any): DetailTimelineEntry[] {
    const approvalStatus: any[] = row?.approvalStatus ?? [];
    return approvalStatus.map((approval) => {
      const by = approval.updatedBy ? `${approval.updatedBy.firstName} ${approval.updatedBy.lastName}` : 'Pending';
      const when = approval.updatedAt ? this.datePipe.transform(approval.updatedAt, 'dd MMM yyyy, h:mm a') : '';
      const tone = approval.status === 'approved' ? 'good' : approval.status === 'rejected' ? 'bad' : 'neutral';
      return {
        text: `Step ${approval.step} ${approval.status || 'pending'}`,
        meta: [by, when].filter(Boolean).join(' · '),
        tone,
      } as DetailTimelineEntry;
    });
  }

  /** Same approval journey as the PR list's Approval tab. */
  approvalJourney(row: any): ApprovalJourneyStage[] {
    const name = (p: any) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '');
    const when = (d: any) => (d ? this.datePipe.transform(d, 'dd MMM yyyy, h:mm a') ?? '' : '');
    const join = (...parts: any[]) => parts.filter(Boolean).join(' · ');
    const stages: ApprovalJourneyStage[] = [];
    const add = (variant: ApprovalJourneyStage['variant'], icon: string, title: string, subtitle?: string) =>
      stages.push({ key: `gp-${stages.length}`, variant, icon, title, subtitle: subtitle || undefined });

    add('done', 'check_circle', 'Purchase request created', join(name(row.createdBy), when(row.createdAt)));
    if (row.status === 'New' || row.status === 'In Progress') {
      add('current', 'schedule', 'Purchase request in progress');
      if (!(row.approvalStatus ?? []).length) {
        add('stage', 'schedule', 'Approval', 'Starts once the PR is sent for approval');
        return stages;
      }
    }

    (row.approvalStatus ?? []).forEach((approval: any, i: number, all: any[]) => {
      const status = approval.status || 'pending';
      const firstPending = status === 'pending' && all.findIndex((a) => (a.status || 'pending') === 'pending') === i;
      const title = approval.managerApproval ? 'Manager approval' : (approval.role?.categoryName || `Approval step ${approval.step}`);
      add(
        status === 'approved' ? 'done' : status === 'rejected' ? 'rejected' : firstPending ? 'current' : 'stage',
        status === 'approved' ? 'check_circle' : status === 'rejected' ? 'close' : 'schedule',
        title,
        approval.updatedBy
          ? join(`${status === 'approved' ? 'Approved' : 'Rejected'} by ${name(approval.updatedBy)}`, when(approval.updatedDate || approval.updatedAt))
          : 'Waiting for approval',
      );
    });
    return stages;
  }

  overviewSections(row: any): DetailOverviewSection[] {
    return [
      {
        title: 'General',
        columns: '2',
        fields: [
          { type: 'field', label: 'Purchase No', value: row.purchaseNo, numeric: true },
          { type: 'dg', key: 'status' },
          { type: 'field', label: 'Created By', value: this.createdBy(row) },
          { type: 'field', label: 'Date', value: this.datePipe.transform(row.approvedDate || row.createdAt, 'dd MMM yyyy') },
          { type: 'field', label: 'Remaining PO Qty', value: row.remainingPoQuantity ?? 0, numeric: true, noHover: true },
        ],
      },
      {
        title: 'Overview',
        fields: [
          { type: 'field', label: 'LPO Value', value: `${this.netLpo(row).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${row.currency ?? ''}`, numeric: true, noHover: true },
        ],
      },
    ];
  }

  createDrawerOpen = false;
  editDrawerOpen = false;
  editDrawerPurchaseId: string | null = null;

  onCreatePurchase(): void {
    this.createDrawerOpen = true;
  }

  onCreateDrawerSaved(): void {
    this.getPurchases();
  }

  onCreateDrawerClosed(): void {
    this.createDrawerOpen = false;
  }

  onEditPurchase(row: any, event?: Event): void {
    event?.stopPropagation();
    this.editDrawerPurchaseId = row._id;
    this.editDrawerOpen = true;
  }

  onEditDrawerSaved(): void {
    this.getPurchases();
  }

  onEditDrawerClosed(): void {
    this.editDrawerOpen = false;
    this.editDrawerPurchaseId = null;
  }
  /** The POs step of an approved request, as its own drawer (same as the PR list). */
  posDrawerOpen = false;

  openPos(row: any): void {
    this.editDrawerPurchaseId = row._id;
    this.posDrawerOpen = true;
  }

  onPosDrawerClosed(): void {
    this.posDrawerOpen = false;
    this.editDrawerPurchaseId = null;
    this.getPurchases();
  }
}
