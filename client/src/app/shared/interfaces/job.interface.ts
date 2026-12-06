import { Quotatation, QuoteItem } from "./quotation.interface";

export interface filterJob {
    search: string;
    page: number;
    row: number;
    status?: number | string | null;
    selectedMonth?: number;
    selectedYear?: number;
    salesPerson?: string | null;
    access?: string;
    userId?: string;
    allocateStatus?: allocateStatus | null;
    allocateStatuses?: allocateStatus[];
    withoutPi?: boolean;
    piState?: 'exists' | 'none' | 'inProcess' | 'received' | 'completed';
    /** With On Hold among allocateStatuses, keeps only the held jobs of this type. */
    onHoldType?: 'advance-payment' | 'other';
    /** Returns only `total`/`totalLpo`: no rows and no per-status totals. */
    countOnly?: boolean;
    /** Skips the per-status totals (`statusTotals`/`viewCounts`) when the caller doesn't use them. */
    skipStatusCounts?: boolean;
    sortKey?: string | null;
    sortDir?: 'asc' | 'desc' | null;
    filters?: { key: string; op: string; value?: unknown }[];
    customer?: string | null;
    department?: string | null;
    fromDate?: string | null;
    toDate?: string | null;
}

export interface getJob {
    _id: string;
    jobId: string;
    quoteId: any;
    quotation: Quotatation;
    status: string;
    createdDate: string;
    updatedDate?: string;
    holdReason?: string;
    /** Set while a deal revoke holds the job; the job is view-only then. */
    preRevokeStatus?: string;
    holdType?: 'advance-payment' | 'other';
    lostReason?: string;
    clientDetails?: any;
    salesPersonDetails?: any;
    departmentDetails?: any;
    purchaseNo?: any;
    mr?: any
    supplierDiscounts?:any;
    allocateStatus: allocateStatus
    /** Display-only: one word for where the job is (allocate status, then PR → PO → GRN → DN → project → invoice). */
    journeyStatus?: string;
    /** Display-only: 'Project <status>' / 'AMC <status>' when the job has a project record. */
    projectStatus?: string;
    allocateType: allocateType
    productDistribution?: boolean;
    deadline?: string;
    projectInstallation?: boolean;
    amc?: boolean;
    hasPurchaseRequest?: boolean;
    /** A proforma invoice exists for the job and its advance payment is confirmed. */
    advancePaid?: boolean;
    comment?: string;
    lpoValue?: number;
    procurementPerson?: {
        _id: string;
        firstName: string;
        lastName: string;
    };
    allocatedBy?: {
        _id: string;
        firstName: string;
        lastName: string;
    };
}

export interface Files {
    fieldname: string,
    originalname: string,
}

export interface JobTable {
    total: number;
    totalLpo: number;
    job: getJob[];
    viewCounts?: Record<string, number>;
}

export enum JobStatus {
    WorkInProgress = 'Work In Progress',
    Delivered = 'Delivered',
    partiallyDelivered = 'Partially Delivered',
    completed = 'Completed',
    cancelled = 'Cancelled',
    onHold = 'On Hold',
    partiallyInvoiced = 'Partially Invoiced',
    invoiced = 'Invoiced'
}

export enum allocateType {
    SupplyOnly = 'Supply Only',
    ProjectWithSupply = 'Project With Supply',
    ProjectsWithOutSupply = 'Projects With Out Supply',
    AMC = 'AMC'
}

export interface PreviousJobItems {
    _id: string;
    jobId: string;
    status: string;
    createdDate: string;
    items: QuoteItem[];
}

export enum allocateStatus {
    Pending = 'Pending',
    WorkInProgress = 'Work In Progress',
    OpenToWork = 'OpenToWork',
    Completed = 'Completed',
    Lost = 'Lost',
    OnHold = 'On Hold',
}
