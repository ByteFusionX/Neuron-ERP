import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Observable, Subject, Subscription, catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { AuditLogService } from 'src/app/core/services/audit-log.service';
import { toTimelineEntries } from 'src/app/shared/utils/audit-timeline.util';
import { DetailTimelineComponent } from 'src/app/shared/components/detail-panel/detail-timeline.component';
import { DetailTimelineEntry } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { JobService } from 'src/app/core/services/job/job.service';
import { ProjectService } from 'src/app/core/services/project.service';
import { TechnicalService } from 'src/app/core/services/technical.service';
import { allocateType } from 'src/app/modules/job-sheet/pages/allocate-type-modal/allocate-type-modal.component';
import { ConfirmDialogService } from 'src/app/shared/components/confirm-dialog';
import { DataGridComponent } from 'src/app/shared/components/data-grid/data-grid.component';
import {
  DataGridBreadcrumb,
  DataGridColumn,
  DataGridDetailTab,
  DataGridFilter,
  DataGridQuery,
  DataGridRowAction,
  DataGridRowActionEvent,
  DataGridView,
} from 'src/app/shared/components/data-grid/data-grid.model';
import { DetailOverviewComponent } from 'src/app/shared/components/detail-panel/detail-overview.component';
import { DetailMetaComponent } from 'src/app/shared/components/detail-panel/detail-meta.component';
import { DetailMetaItem } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { DetailOverviewSection } from 'src/app/shared/components/detail-panel/detail-panel.model';
import { ProjectStatus } from 'src/app/shared/interfaces/project.interface';
import { CreateProjectComponent } from '../../create-project/create-project.component';
import { MaterialRequestDrawerComponent } from '../../material-request-drawer/material-request-drawer.component';
import { ModalService } from 'src/app/shared/components/modal';
import { AssignEngineerDialogComponent, AssignEngineerDialogResult } from '../../dialogs/assign-engineer-dialog/assign-engineer-dialog.component';
import { TransferEngineerComponent, TransferEngineerDialogResult } from '../../dialogs/transfer-engineer/transfer-engineer.component';

type ViewId = 'newProject' | 'all' | 'pending' | 'openToWork' | 'inProgress' | 'completed' | 'rejected' | 'amc' | 'materials';

interface PageResult {
  rows: any[];
  total: number;
}

// Open To Work tab stays removed; its code stays for now.
const VIEW_IDS: ViewId[] = ['newProject', 'all', 'pending', 'inProgress', 'completed', 'rejected', 'amc', 'materials'];

// Started projects live in their own collection; every other tab reads the assignment records.
const WORK_STATUS_BY_VIEW: Partial<Record<ViewId, string[]>> = {
  inProgress: ['In Progress'],
  completed: ['Completed', 'Lost'],
};

const STATUS_BADGE_CLASSES: Record<string, string> = {
  'In Progress': 'bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  Completed: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  Lost: 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  Rejected: 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  Pending: 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  Accepted: 'bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
};

/** Assignment status 'Approved' is shown as 'Accepted' (display only; stored value unchanged). */
const statusLabel = (s?: string): string => (s === 'Approved' ? 'Accepted' : s || '-');

const PRIORITY_BADGE_CLASSES: Record<string, string> = {
  High: 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  Medium: 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  Low: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
};

@Component({
  selector: 'app-technical-project',
  standalone: true,
  imports: [CommonModule, DataGridComponent, DetailOverviewComponent, DetailMetaComponent, DetailTimelineComponent, CreateProjectComponent, MaterialRequestDrawerComponent],
  templateUrl: './project.component.html',
  styleUrl: './project.component.css',
})
export class TechnicalProjectComponent implements OnInit, OnDestroy {
  @ViewChild('grid') grid?: DataGridComponent<any>;

  private auditLog = inject(AuditLogService);
  private jobService = inject(JobService);
  private projectService = inject(ProjectService);
  private technicalService = inject(TechnicalService);
  private employeeService = inject(EmployeeService);
  private confirmDialog = inject(ConfirmDialogService);
  private toaster = inject(ToastrService);
  private dialog = inject(MatDialog);
  private modal = inject(ModalService);
  private router = inject(Router);
  private subscriptions = new Subscription();
  private load$ = new Subject<void>();

  rows: any[] = [];
  total = 0;
  isLoading = true;
  loadError = '';

  columns: DataGridColumn<any>[] = [];
  rowActions: DataGridRowAction<any>[] = [];
  views: DataGridView<any>[] = [];
  detailTabs: DataGridDetailTab[] = [
    { id: 'overview', label: 'Details', icon: 'info' },
    { id: 'history', label: 'History', icon: 'history' },
  ];
  private historyCache = new Map<string, BehaviorSubject<DetailTimelineEntry[]>>();
  breadcrumbs: DataGridBreadcrumb[] = [{ label: 'Home', link: '/' }, { label: 'Projects' }, { label: 'All Projects' }];

  activeViewId: ViewId = 'newProject';
  page = 1;
  row = 15;
  searchQuery = '';
  filters: DataGridFilter[] = [];
  sortKey: string | null = null;
  sortDir: 'asc' | 'desc' | null = null;

  canAssign = false;
  canTransfer = false;
  canApproveMr = false;
  private userId = '';
  private engineerOptions: { label: string; value: string }[] = [];
  private counts: Partial<Record<ViewId, number>> = {};
  private privilegesLoaded = false;
  private initialLoadDone = false;

  readonly scopeOptions = [
    { label: 'Project With Supply', value: 'Project With Supply' },
    { label: 'Projects With Out Supply', value: 'Projects With Out Supply' },
    { label: 'AMC', value: 'AMC' },
  ];

  readonly priorityOptions = [
    { label: 'High', value: 'High' },
    { label: 'Medium', value: 'Medium' },
    { label: 'Low', value: 'Low' },
  ];

  ngOnInit(): void {
    this.buildRowActions();
    this.columns = this.columnsFor(this.activeViewId);

    // Only the latest request per view counts, so a slow reply for a previous tab never overwrites the current rows.
    this.subscriptions.add(
      this.load$.pipe(
        switchMap(() => {
          this.isLoading = true;
          return this.fetchView(this.activeViewId, this.page, this.row, this.searchQuery, true).pipe(
            map((result) => ({ result, failed: false })),
            catchError((error) => {
              if (error?.status !== 204) this.toaster.error('Failed to load records');
              return of({ result: { rows: [], total: 0 } as PageResult, failed: error?.status !== 204 });
            }),
          );
        }),
      ).subscribe(({ result, failed }) => {
        this.rows = result.rows;
        this.total = result.total;
        this.loadError = failed ? 'Could not load records.' : '';
        this.isLoading = false;
        this.counts[this.activeViewId] = this.searchQuery || this.filters.length ? this.counts[this.activeViewId] : result.total;
        this.refreshViews();
      }),
    );

    this.subscriptions.add(
      this.employeeService.employeeData$.subscribe((employee: any) => {
        if (!employee) return;
        const isSuperAdmin = /^superadmin$/i.test(employee?.category?.role ?? '');
        const technical = employee?.category?.privileges?.technical ?? {};
        const extra = employee?.extraPrivileges?.technical ?? {};
        const has = (key: string) => isSuperAdmin || technical[key] === true || extra[key] === true;
        this.userId = employee._id;
        this.canAssign = has('canViewOpenToWorkAndAssign');
        this.canTransfer = has('canTransferToEngineer');
        this.canApproveMr = has('canApproveMRRequests');
        if (this.canAssign && !this.engineerOptions.length) this.loadEngineers();
        this.privilegesLoaded = true;
        this.refreshViews();
        this.loadCounts();
      }),
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.load$.complete();
  }

  get createLabel(): string {
    return this.activeViewId === 'newProject' && this.canAssign ? 'Add Project' : '';
  }

  get emptyMessage(): string {
    switch (this.activeViewId) {
      case 'all': return 'No projects found';
      case 'newProject': return 'No jobs are waiting to be assigned';
      case 'pending': return 'No projects are waiting for an engineer to respond';
      case 'openToWork': return 'Nothing is waiting for your response';
      case 'inProgress': return 'No projects in progress';
      case 'completed': return 'No completed projects';
      case 'rejected': return 'No rejected projects';
      case 'amc': return 'No AMC found';
      default: return 'No material approval requests found';
    }
  }

  // ---- views ----

  private visibleViewIds(): ViewId[] {
    return VIEW_IDS.filter((id) => (id === 'newProject' ? this.canAssign : id === 'materials' ? this.canApproveMr : true));
  }

  private labelFor(id: ViewId): string {
    switch (id) {
      case 'newProject': return 'New';
      case 'all': return 'All';
      case 'pending': return 'Pending';
      case 'openToWork': return 'Open To Work';
      case 'inProgress': return 'In Progress';
      case 'completed': return 'Completed';
      case 'rejected': return 'Rejected';
      case 'amc': return 'AMC';
      default: return 'Materials';
    }
  }

  private refreshViews(): void {
    if (!this.privilegesLoaded) return;
    this.views = this.visibleViewIds().map((id) => ({ id, label: this.labelFor(id), count: this.counts[id], hideCount: this.counts[id] === undefined }));
  }

  /** Counts for every tab, so each shows how much is waiting without opening it. */
  private loadCounts(): void {
    const requests = this.visibleViewIds().reduce((acc, id) => {
      acc[id] = this.fetchView(id, 1, 1, '').pipe(map((r) => r.total), catchError(() => of(undefined)));
      return acc;
    }, {} as Record<string, Observable<number | undefined>>);

    this.subscriptions.add(
      forkJoin(requests).subscribe((results) => {
        (Object.keys(results) as ViewId[]).forEach((id) => (this.counts[id] = results[id]));
        this.refreshViews();
      }),
    );
  }

  /** Fires when the grid settles on a tab (first load, or a click before the query event). */
  onViewChange(view: DataGridView<any>): void {
    const id = view.id as ViewId;
    if (!VIEW_IDS.includes(id)) return;
    if (id !== this.activeViewId) {
      this.activeViewId = id;
      this.columns = this.columnsFor(id);
      this.rows = [];
      this.total = 0;
      this.page = 1;
      this.sortKey = null;
      this.sortDir = null;
      this.filters = [];
      this.loadError = '';
      this.isLoading = true;
    }
    if (!this.initialLoadDone) {
      this.initialLoadDone = true;
      this.load$.next();
    }
  }

  onQueryChange(query: DataGridQuery): void {
    const id = VIEW_IDS.includes(query.viewId as ViewId) ? (query.viewId as ViewId) : this.activeViewId;
    if (id !== this.activeViewId) {
      this.activeViewId = id;
      this.columns = this.columnsFor(id);
      this.rows = [];
    }
    this.initialLoadDone = true;
    this.page = query.page;
    this.row = query.pageSize;
    this.searchQuery = query.search;
    this.filters = query.filters;
    this.sortKey = query.sort.key;
    this.sortDir = query.sort.direction;
    this.load$.next();
  }

  reload(): void {
    this.load$.next();
    this.loadCounts();
  }

  // ---- data ----

  /** `withQuery` adds the grid sort and filters; the tab counts are fetched without them. */
  /** Export pulls every record on the current tab with the grid's search, sort and filters. */
  exportFetch = (page: number, row: number): Observable<PageResult> =>
    this.fetchView(this.activeViewId, page, row, this.searchQuery, true);

  private fetchView(id: ViewId, page: number, row: number, search: string, withQuery = false): Observable<PageResult> {
    const text = search || undefined;
    const query = withQuery
      ? { filters: this.filters, sortKey: this.sortKey || undefined, sortDir: this.sortDir || undefined }
      : {};
    switch (id) {
      case 'newProject':
        return this.jobService.getUnassignedToTechnical({ page, row, search: text, ...query }).pipe(
          map((res) => ({ rows: res?.data ?? [], total: res?.total ?? 0 })),
        );
      case 'inProgress':
      case 'completed':
        return this.technicalService.getWorkProjects({ page, row, search: text, status: WORK_STATUS_BY_VIEW[id], ...query })
          .pipe(map((res) => ({ rows: res?.data ?? [], total: res?.total ?? res?.data?.length ?? 0 })));
      case 'all':
      case 'pending':
      case 'openToWork':
      case 'rejected':
      case 'amc': {
        const filter: Record<string, unknown> = {};
        if (id === 'pending') filter['status'] = ['Pending'];
        if (id === 'openToWork') { filter['status'] = ['Pending']; filter['assignedToId'] = 'me'; }
        if (id === 'rejected') filter['status'] = ['Rejected'];
        if (id === 'amc') filter['projectType'] = 'amc';
        return this.projectService.getProjects({ page, row, search: text, ...filter, ...query } as any)
          .pipe(map((res) => ({ rows: res?.data ?? [], total: res?.total ?? res?.data?.length ?? 0 })));
      }
      default:
        return this.technicalService.getPendingMaterialRequestProjects({
          page,
          row,
          search: text,
          viewId: 'pending',
          ...query,
        }).pipe(map((res) => ({ rows: res?.data ?? [], total: res?.total ?? res?.data?.length ?? 0 })));
    }
  }

  private loadEngineers(): void {
    this.subscriptions.add(
      this.technicalService.getEngineers().subscribe({
        next: (response) => {
          this.engineerOptions = (response?.data ?? []).map((engineer: any) => ({
            label: `${engineer.firstName} ${engineer.lastName}`,
            value: engineer._id,
          }));
        },
        error: () => this.toaster.error('Failed to load engineers'),
      }),
    );
  }

  // ---- columns ----

  private columnsFor(id: ViewId): DataGridColumn<any>[] {
    switch (id) {
      case 'newProject':
        return [
          { key: 'jobId', label: 'Job ID', sortable: true, locked: true },
          { key: 'customer', label: 'Customer', sortable: true, valueGetter: (r) => r.clientDetails?.companyName || '-' },
          { key: 'description', label: 'Subject', sortable: true, valueGetter: (r) => r.quotation?.subject || '-' },
          { key: 'salesPerson', label: 'Sales Person', sortable: true, valueGetter: (r) => this.personName(r.salesPersonDetails?.[0]) },
          { key: 'department', label: 'Department', sortable: true, valueGetter: (r) => r.departmentDetails?.[0]?.departmentName || '-' },
          { key: 'quotation', label: 'Quotation', sortable: true, valueGetter: (r) => r.quotation?.quoteId || '-' },
          { key: 'dealSheet', label: 'Deal Sheet', sortable: true, valueGetter: (r) => r.quotation?.dealData?.dealId || '-' },
          { key: 'allocateType', label: 'Scope', sortable: true, filterOptions: this.scopeOptions },
        ];
      case 'all':
      case 'pending':
      case 'openToWork':
      case 'inProgress':
      case 'completed':
      case 'rejected':
      case 'amc':
        return [
          { key: 'jobId', label: 'Job ID', sortable: true, locked: true, valueGetter: (r) => r.jobId?.jobId || '-' },
          { key: 'projectNumber', label: 'Project No', sortable: true, valueGetter: (r) => r.projectNumber || '-' },
          { key: 'customer', label: 'Project Name', sortable: true, valueGetter: (r) => r.customer?.companyName || '-' },
          { key: 'projectType', label: 'Type', sortable: true, valueGetter: (r) => (r.projectType || '-').toString().toUpperCase() },
          { key: 'allocateType', label: 'Scope', sortable: true, valueGetter: (r) => r.allocateType || '-' },
          { key: 'salesPerson', label: 'Sales Person', sortable: true, valueGetter: (r) => this.personName(r.salesPerson) },
          { key: 'assignedTo', label: 'Assigned Engineer', sortable: true, valueGetter: (r) => this.personName(r.assignedTo) },
          { key: 'assignedBy', label: 'Assigned By', sortable: true, valueGetter: (r) => this.personName(r.assignedBy) },
          { key: 'priority', label: 'Priority', type: 'badge', sortable: true, badgeClasses: PRIORITY_BADGE_CLASSES, filterOptions: this.priorityOptions, valueGetter: (r) => r.priority || '-' },
          { key: 'status', label: 'Status', type: 'badge' as const, badgeClasses: STATUS_BADGE_CLASSES, valueGetter: (r: any) => statusLabel(r.projectStatus || r.status) },
          { key: 'assignedAt', label: 'Assigned On', type: 'date', sortable: true, width: '130px' },
          { key: 'startedAt', label: 'Started On', type: 'date', sortable: true, width: '130px' },
          { key: 'updatedAt', label: 'Updated', type: 'date', sortable: true, width: '130px' },
        ];
      default:
        return [
          { key: 'jobId', label: 'Job ID', sortable: true, locked: true, valueGetter: (r) => this.jobNumber(r) },
          { key: 'customer', label: 'Project Name', sortable: true, valueGetter: (r) => r.customer?.companyName || '-' },
          { key: 'salesPerson', label: 'Sales Person', sortable: true, valueGetter: (r) => this.personName(r.salesPerson) },
          { key: 'materialRequest', label: 'Items', type: 'number', align: 'right', sortable: true, valueGetter: (r) => this.countOf(r.materialRequest) },
          { key: 'materialRequestAttachments', label: 'Files', type: 'number', align: 'right', sortable: true, valueGetter: (r) => this.countOf(r.materialRequestAttachements) },
          { key: 'updatedAt', label: 'Updated', type: 'date', sortable: true, width: '130px' },
        ];
    }
  }

  private buildRowActions(): void {
    const only = (id: ViewId) => () => this.activeViewId !== id;
    const assignmentView = () => !['all', 'pending', 'openToWork', 'rejected', 'amc'].includes(this.activeViewId);
    // Pending -> Start Project -> In Progress -> Complete Project -> Completed; Reject from Pending or In Progress.
    const workRow = () => this.activeViewId !== 'newProject' && this.activeViewId !== 'materials';
    const mayUpdate = (r: any) => workRow() && (r.assignedTo?._id === this.userId || this.canAssign);
    const current = (r: any) => r.projectStatus || r.status;
    // A job on hold (set by hand or by a deal revoke) is view-only: no assigning or status changes until it resumes.
    const held = (r: any) => {
      const job = this.activeViewId === 'newProject' ? r : r?.jobId;
      return !!job?.preRevokeStatus || job?.allocateStatus === 'On Hold';
    };
    const mayChange = (r: any) => mayUpdate(r) && !held(r);
    this.rowActions = [
      { id: 'assignEngineer', label: 'Assign to Engineer', icon: 'user', quick: true, panel: true, hidden: (r) => only('newProject')() || held(r) },
      { id: 'viewJob', label: 'View Job', icon: 'eye', hidden: (r) => !this.jobDbId(r) },
      { id: 'startProject', label: 'Start Project', icon: 'check', quick: true, hidden: (r) => !mayChange(r) || current(r) !== ProjectStatus.Pending },
      { id: 'completeProject', label: 'Complete Project', icon: 'check', quick: true, hidden: (r) => !mayChange(r) || current(r) !== 'In Progress' },
      { id: 'rejectProject', label: 'Reject', icon: 'close', variant: 'danger', hidden: (r) => !mayChange(r) || ![ProjectStatus.Pending as string, 'In Progress'].includes(current(r)) },
      { id: 'materialRequest', label: 'Material Request', icon: 'upload', quick: true, hidden: (r) => this.activeViewId === 'newProject' || r.status === ProjectStatus.Completed || held(r) },
      { id: 'editProject', label: 'Edit Project', icon: 'pencil', quick: true, panel: true, hidden: (r) => assignmentView() || r.status !== ProjectStatus.Pending || !this.canAssign || held(r) },
      { id: 'transferEngineer', label: 'Reassign to Engineer', icon: 'users', quick: true, hidden: (r) => this.activeViewId === 'newProject' || this.activeViewId === 'materials' || !this.canTransfer || !r.assignedTo || held(r) },
      { id: 'deleteProject', label: 'Delete Project', icon: 'trash', variant: 'danger', divider: true, hidden: (r) => assignmentView() || r.status !== ProjectStatus.Pending || !this.canAssign || held(r) },
      { id: 'viewMr', label: 'View MR', icon: 'eye', quick: true, panel: true, hidden: only('materials') },
    ];
  }

  /** Database id of the job behind a row: the row itself in the New tab, the populated job on assignment rows. */
  private jobDbId(row: any): string {
    if (this.activeViewId === 'newProject') return row?._id || '';
    const job = row?.jobId;
    return job && typeof job === 'object' ? job._id || '' : '';
  }

  // ---- actions ----

  onRowAction(event: DataGridRowActionEvent<any>): void {
    const { action, row } = event;
    switch (action.id) {
      case 'assignEngineer': this.openAssignEngineer(row); break;
      case 'viewJob': this.router.navigate(['/job-sheet/view', this.jobDbId(row)], { state: { returnUrl: this.router.url } }); break;
      case 'materialRequest': this.mrProjectId = this.assignmentIdOf(row); this.mrOpen = true; break;
      case 'editProject': this.editProjectId = row._id; this.createOpen = true; break;
      case 'transferEngineer': this.transferEngineer(row); break;
      case 'startProject': void this.startProject(row); break;
      case 'rejectProject': void this.rejectProject(row); break;
      case 'completeProject': void this.completeProject(row); break;
      case 'deleteProject': void this.deleteProject(row); break;
      case 'viewMr': this.router.navigate(['/technical/materials/view', row._id]); break;
    }
  }

  mrOpen = false;
  mrProjectId: string | null = null;

  onMaterialRequestSaved(): void {
    this.reload();
  }

  createOpen = false;
  /** Set while the drawer is editing an existing project; null means create. */
  editProjectId: string | null = null;

  addProject(): void {
    this.editProjectId = null;
    this.createOpen = true;
  }

  onProjectDrawerClosed(): void {
    this.createOpen = false;
    this.editProjectId = null;
  }

  onProjectCreated(): void {
    this.onProjectDrawerClosed();
    this.reload();
  }

  private openAssignEngineer(job: any): void {
    const projectType = job.allocateType === allocateType.AMC
      ? 'amc'
      : job.allocateType === allocateType.ProjectWithSupply || job.allocateType === allocateType.ProjectsWithOutSupply ? 'project' : '';
    this.modal.open<AssignEngineerDialogResult>(AssignEngineerDialogComponent, {
      width: '480px',
      data: { engineerOptions: this.engineerOptions, priorityOptions: this.priorityOptions, jobId: job.jobId },
    }).afterClosed().subscribe((result) => {
      if (!result) return;
      this.technicalService.assignEngineer({
        jobId: job._id,
        engineerId: result.engineerId,
        comment: result.comment,
        assignedBy: this.userId,
        projectType,
        customerId: job.clientDetails._id,
        priority: result.priority,
      }).subscribe({
        next: () => {
          const engineer = this.engineerOptions.find((e) => e.value === result.engineerId)?.label || 'Engineer';
          this.toaster.success(`Assigned to ${engineer} for job: ${job.jobId}`);
          this.reload();
        },
        error: () => this.toaster.error('Failed to assign engineer'),
      });
    });
  }

  private transferEngineer(project: any): void {
    this.modal.open<TransferEngineerDialogResult>(TransferEngineerComponent, {
      width: '480px',
      data: { projectId: this.assignmentIdOf(project), currentEngineer: project.assignedTo, jobId: project.jobId?.jobId },
    }).afterClosed().subscribe((result) => {
      if (!result?.engineerId) return;
      this.projectService.transferEngineer(this.assignmentIdOf(project), result.engineerId).subscribe({
        next: (response) => {
          if (response.success) {
            this.toaster.success('Engineer transferred successfully');
            this.reload();
          }
        },
        error: () => this.toaster.error('Failed to transfer engineer'),
      });
    });
  }

  private async startProject(row: any): Promise<void> {
    const { confirmed } = await this.confirmDialog.open({
      tone: 'approve',
      title: 'Start project',
      message: 'Confirm that you are starting this project. It moves to In Progress.',
      details: [
        { label: 'Job ID', value: row.jobId?.jobId || '-' },
        { label: 'Project', value: row.customer?.companyName || '-' },
      ],
      confirmLabel: 'Start project',
    });
    if (!confirmed) return;
    this.setStatus(row, 'In Progress', '', 'Project started');
  }

  private async completeProject(row: any): Promise<void> {
    const { confirmed } = await this.confirmDialog.open({
      tone: 'approve',
      title: 'Complete project',
      message: 'Confirm the work is finished. The project moves to Completed.',
      details: [
        { label: 'Job ID', value: row.jobId?.jobId || '-' },
        { label: 'Project', value: row.customer?.companyName || '-' },
      ],
      confirmLabel: 'Complete project',
    });
    if (!confirmed) return;
    this.setStatus(row, 'Completed', '', 'Project completed');
  }

  /** All three buttons go through the one status endpoint, keyed by the assignment id. */
  private setStatus(row: any, status: string, note: string, done: string): void {
    this.technicalService.updateAssignmentStatus(this.assignmentIdOf(row), status, note).subscribe({
      next: () => { this.toaster.success(done); this.reload(); },
      error: (e) => this.toaster.error(e?.error?.message || 'Failed to update project'),
    });
  }

  private async rejectProject(row: any): Promise<void> {
    const { confirmed, reason } = await this.confirmDialog.open({
      tone: 'reject',
      title: 'Reject project',
      message: 'The project moves to the Rejected tab.',
      details: [
        { label: 'Job ID', value: row.jobId?.jobId || '-' },
        { label: 'Project', value: row.customer?.companyName || '-' },
      ],
      reason: true,
      confirmLabel: 'Reject',
    });
    if (!confirmed || !reason) return;
    this.setStatus(row, 'Rejected', reason, 'Project rejected');
  }

  /** Started projects (In Progress / Completed tabs) carry the assignment id in `technical`. */
  private assignmentIdOf(row: any): string {
    return row.technical ?? row._id;
  }

  private async deleteProject(project: any): Promise<void> {
    const { confirmed } = await this.confirmDialog.open({
      tone: 'reject',
      title: 'Delete project',
      message: 'This permanently deletes the project and cannot be undone.',
      details: [
        { label: 'Job ID', value: project.jobId?.jobId || '-' },
        { label: 'Project', value: project.customer?.companyName || '-' },
      ],
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    this.projectService.deleteProject(project._id).subscribe({
      next: () => {
        this.toaster.success('Project deleted successfully');
        this.reload();
      },
      error: () => this.toaster.error('Failed to delete project'),
    });
  }

  // ---- detail panel ----

  detailTitle = (row: any): string => {
    if (this.activeViewId === 'newProject') return row.jobId || 'Job';
    return row.projectNumber || this.jobNumber(row) || 'Project';
  };

  detailSubtitle = (row: any): string =>
    (this.activeViewId === 'newProject' ? row.clientDetails?.companyName : row.customer?.companyName) || '';

  /** Key-facts strip shown under the detail panel header. */
  metaFor(row: any): DetailMetaItem[] {
    const status = row?.projectStatus || row?.status;
    const tone = status === 'Completed' ? 'good' : status === 'Rejected' || status === 'Lost' ? 'bad' : undefined;
    return [
      { label: 'Status', value: statusLabel(status), tone: tone as any },
      { label: 'Engineer', value: this.personName(row?.assignedTo) || '-' },
      { label: 'Priority', value: row?.priority || '-' },
      { label: 'Est. Cost', value: row?.estimatedCostForProject },
    ];
  }

  overviewSections(row: any): DetailOverviewSection[] {
    if (this.activeViewId === 'newProject') {
      return [{
        title: 'Job',
        columns: '2',
        fields: [
          { type: 'field', label: 'Job ID', value: row.jobId || '-' },
          { type: 'field', label: 'Customer', value: row.clientDetails?.companyName || '-' },
          { type: 'field', label: 'Subject', value: row.quotation?.subject || '-' },
          { type: 'field', label: 'Scope', value: row.allocateType || '-' },
          { type: 'field', label: 'Sales Person', value: this.personName(row.salesPersonDetails?.[0]) },
          { type: 'field', label: 'Department', value: row.departmentDetails?.[0]?.departmentName || '-' },
          { type: 'field', label: 'Quotation', value: row.quotation?.quoteId || '-' },
          { type: 'field', label: 'Deal Sheet', value: row.quotation?.dealData?.dealId || '-' },
        ],
      }];
    }
    if (this.activeViewId === 'materials') {
      return [
        {
          title: 'Project',
          columns: '2',
          fields: [
            { type: 'field', label: 'Job ID', value: this.jobNumber(row) || '-' },
            { type: 'field', label: 'Project Name', value: row.customer?.companyName || '-' },
            { type: 'field', label: 'Project Status', value: statusLabel(row.status) },
            { type: 'field', label: 'Priority', value: row.priority || '-' },
          ],
        },
        {
          title: 'Material Request',
          columns: '2',
          fields: [
            { type: 'field', label: 'Pending Items', value: this.countOf(row.materialRequest), numeric: true },
            { type: 'field', label: 'Pending Files', value: this.countOf(row.materialRequestAttachements), numeric: true },
            { type: 'field', label: 'Last Updated', value: row.updatedAt || '-' },
          ],
        },
      ];
    }
    const f = (label: string, value: any) => ({ type: 'field' as const, label, value: value || '-' });
    const sections: DetailOverviewSection[] = [
      {
        title: 'Project',
        columns: '2',
        fields: [
          f('Project No', row.projectNumber),
          f('Job ID', this.jobNumber(row)),
          f('Project Name', row.customer?.companyName),
          f('Type', (row.projectType || '').toString().toUpperCase()),
          f('Scope', row.allocateType),
          f('Priority', row.priority),
          f('Status', statusLabel(row.projectStatus || row.status)),
          { type: 'field', label: 'Estimated Cost', value: row.estimatedCostForProject ?? 0, numeric: true },
        ],
      },
      {
        title: 'Assignment',
        columns: '2',
        fields: [
          f('Assigned Engineer', this.personName(row.assignedTo)),
          f('Assigned By', this.personName(row.assignedBy)),
          f('Assigned On', this.fmtDate(row.assignedAt)),
          f('Responded On', this.fmtDate(row.respondedAt)),
        ],
      },
      {
        title: 'Timeline',
        columns: '2',
        fields: [
          f('Started On', this.fmtDate(row.startedAt)),
          f('Completed On', this.fmtDate(row.completedAt)),
          f('Lost On', this.fmtDate(row.lostAt)),
          f('Last Updated', this.fmtDate(row.updatedAt)),
        ],
      },
      {
        title: 'Notes',
        columns: '1',
        fields: [
          f('Assignment Notes', row.notes || row.comment),
          ...(row.rejectReason ? [f('Rejected Because', row.rejectReason)] : []),
          ...(row.closureRemarks ? [f('Closing Remarks', row.closureRemarks)] : []),
        ],
      },
    ];
    return sections;
  }

  /** Audit-log history of the project, keyed by its assignment record (started projects point back to it). */
  historyFor(row: any): Observable<DetailTimelineEntry[]> {
    const id: string = row?.projectNumber ? (row.technical?._id || row.technical || '') : (this.activeViewId === 'newProject' || this.activeViewId === 'materials' ? '' : row?._id || '');
    if (!id) return of([]);
    let subject = this.historyCache.get(id);
    if (!subject) {
      subject = new BehaviorSubject<DetailTimelineEntry[]>([]);
      this.historyCache.set(id, subject);
      this.auditLog.getHistory('project', id).subscribe({
        next: (e) => subject!.next(toTimelineEntries(e || [])),
        error: () => this.historyCache.delete(id),
      });
    }
    return subject.asObservable();
  }

  // ---- helpers ----

  private personName(person: any): string {
    return person?.firstName ? `${person.firstName} ${person.lastName ?? ''}`.trim() : '-';
  }

  private fmtDate(value: any): string {
    if (!value) return '';
    const d = new Date(value);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  private latestNote(row: any): string {
    const h = Array.isArray(row.statusHistory) ? row.statusHistory[row.statusHistory.length - 1] : null;
    return h?.remarks || row.rejectReason || row.closureRemarks || '-';
  }

  private jobNumber(row: any): string {
    return typeof row.jobId === 'string' ? row.jobId : row.jobId?.jobId || '';
  }

  private countOf(list: unknown): number {
    return Array.isArray(list) ? list.length : 0;
  }
}
