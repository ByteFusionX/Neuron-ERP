import { FollowUpTaskEntry } from '../utils/follow-up.util';
import { ApexChart, ApexDataLabels, ApexLegend, ApexNonAxisChartSeries, ApexPlotOptions, ApexTooltip } from "ng-apexcharts";
import { ContactDetail, getCustomer } from "./customer.interface";
import { getDepartment } from "./department.interface";
import { getEmployee } from "./employee.interface";
import { Files, getEnquiry } from "./enquiry.interface";

export interface QuoteItem {
    itemName: string;
    isOptional?: boolean;
    includeInTotal?: boolean;
    customerDecision?: 'pending' | 'accepted' | 'declined';
    customerDecisionAt?: string;
    itemDetails: QuoteItemDetail[]
}

export interface OptionalItems {
    items: QuoteItem[];
    totalDiscount: number;
}

export interface QuoteItemDetail {
    _id: string;
    /** Catalogue product this line came from; itemCode/partNo are snapshots taken at save time. */
    productId?: string;
    itemCode?: string;
    partNo?: string;
    detail: string;
    quantity: number;
    unitCost: number;
    profit: number;
    availability: string;
    dealSelected: boolean;
    /** Deal only: how the line's cost is made up. Already inside unitCost. */
    components?: { productId?: string | null; itemCode?: string; partNo?: string; uom?: string | null; description: string; quantity: number; unitCost: number; supplierId?: string | null }[];
    supplierName: string;
    supplierId?: string;
    phoneNo: string;
    unitSellingPrice: number;
    email: string;
    uom?: string;
    image?: {
        fileName: string;
        originalname: string;
        mimetype?: string;
    };
}

export interface File {
    fileName: string;
    originalname: string;
}

/** Commercial content of a quote as it stood at one revision. */
export interface QuoteRevisionSnapshot {
    subject: string;
    currency: string;
    optionalItems: OptionalItems[];
    customerNote: string;
    termsAndCondition: string;
    paymentTerms?: string;
    deliveryTerms?: string;
    deliveryLocation?: string;
    validityDate?: string;
    quotedDate?: string;
}

export interface QuoteRevision {
    revision: number;
    /** Null on the current revision, which has not been superseded yet. */
    savedAt: string | null;
    savedBy: { firstName?: string; lastName?: string } | null;
    reason: string;
    /** True for the live content rather than a stored snapshot. */
    current: boolean;
    snapshot: QuoteRevisionSnapshot;
}

export interface QuoteRevisionsResponse {
    revision: number;
    revisions: QuoteRevision[];
}

export interface FieldChange {
    field: string;
    from: string;
    to: string;
}

export interface EditHistoryEntry {
    editedBy: getEmployee;
    editedAt: string;
    action: 'Created' | 'Updated' | 'StatusChanged' | 'QuoteSent' | 'ApprovalRequested' | 'ApprovalApproved' | 'ApprovalRejected' | 'FollowUpUpdated' | 'CustomerAccepted' | 'CustomerRejected' | 'CustomerNoResponse' | 'OptionalItemsDecided' | 'DealApproved' | 'DealRejected' | 'DealRevoked';
    fromStatus?: string;
    toStatus?: string;
    reason?: string;
    /** Set only on edits that produced a new revision. */
    revision?: number;
    changes?: FieldChange[];
}

export interface Quotatation {
    _id?: string;
    quoteId?: string;
    client: getCustomer;
    attention: ContactDetail;
    date: string;
    department: getDepartment;
    departments?: getDepartment[];
    subject: string;
    currency: string;
    /** QAR per 1 USD when the quote was saved; absent on quotes not edited since the rate was added. */
    exchangeRate?: number;
    exchangeRateAt?: string | Date;
    quoteCompany: string;
    optionalItems: OptionalItems[];
    customerNote: DefaultAndText;
    termsAndCondition: DefaultAndText;
    paymentTerms?: string;
    deliveryTerms?: string;
    deliveryLocation?: string;
    validityDate?: string;
    expiryReminderDate?: string;
    sendHistory?: QuoteSendRecord[];
    currentSentRevision?: number;
    approval?: QuoteApproval;
    followUp?: QuoteFollowUp;
    customerDecision?: QuoteCustomerDecision;
    lostReason?: string;
    lostAt?: string;
    lostBy?: getEmployee | string;
    createdBy: getEmployee;
    createdByUser?: getEmployee | string;
    status: QuoteStatus;
    /** Derived by the server from the Valid Until date; the stored status is kept. */
    isExpired?: boolean;
    lpoFiles: File[];
    lpoValue: string;
    lpoSubmitted: boolean;
    customerAcceptance?: {
        acceptedRevision?: number;
        acceptedAt?: string;
        acceptedBy?: getEmployee | string;
        customerPoNumber?: string;
        acceptedByName?: string;
        lpoFiles?: [];
    };
    enqId: string;
    dealData: dealData;
    rfqNo: string;
    closingDate: string;
    eventId?: any;
    saveNote?: string;
    job?: { _id?: string; allocateStatus?: string };
    editHistory?: EditHistoryEntry[];
    /** Free-text notes added from the detail panel's Notes tab. */
    notes?: QuoteNote[];
    /** Bumped when a sent quote's commercial content is edited. 0 on quotes that never were. */
    revision?: number;
    /** Presale-update request state (status In Presales / Estimated). */
    presaleRevision?: PresaleRevision;
    /** The date printed on the PDF. `date` is the created date and never changes. Older quotes fall back to `date`. */
    quotedDate?: string;
}

export interface QuoteNote {
    _id?: string;
    title: string;
    note: string;
    createdByName?: string;
    /** Written by the deal approval flow: delete-only. */
    system?: boolean;
    createdAt: string;
}

export interface getQuotatation {
    _id?: string;
    quoteId?: string;
    client: getCustomer;
    attention: ContactDetail;
    date: string;
    quotedDate?: string;
    department: getDepartment;
    departments?: getDepartment[];
    subject: string;
    currency: string;
    /** QAR per 1 USD when the quote was saved; absent on quotes not edited since the rate was added. */
    exchangeRate?: number;
    exchangeRateAt?: string | Date;
    quoteCompany: string;
    optionalItems: OptionalItems[];
    customerNote: DefaultAndText;
    termsAndCondition: DefaultAndText;
    paymentTerms?: string;
    deliveryTerms?: string;
    deliveryLocation?: string;
    validityDate?: string;
    expiryReminderDate?: string;
    sendHistory?: QuoteSendRecord[];
    currentSentRevision?: number;
    approval?: QuoteApproval;
    followUp?: QuoteFollowUp;
    customerDecision?: QuoteCustomerDecision;
    lostReason?: string;
    lostAt?: string;
    lostBy?: getEmployee | string;
    createdBy: getEmployee;
    createdByUser?: getEmployee | string;
    status: QuoteStatus;
    lpoFiles: [];
    lpoSubmitted: boolean;
    customerAcceptance?: {
        acceptedRevision?: number;
        acceptedAt?: string;
        acceptedBy?: getEmployee | string;
        customerPoNumber?: string;
        acceptedByName?: string;
        lpoFiles?: [];
    };
    enqId: getEnquiry;
    dealData: dealData;
    rfqNo: string;
    closingDate: string;
    eventId?: any;
    saveNote?: string;
    editHistory?: EditHistoryEntry[];
    /** Bumped when a sent quote's commercial content is edited. 0 on quotes that never were. */
    revision?: number;
    presaleRevision?: PresaleRevision;
    events?: any[];
}

export interface DefaultAndText {
    defaultNote: string;
    text: string;
}

export interface getQuotation {
    quotations: Quotatation[];
    total: number;
    viewCounts?: Record<string, number>;
}

export interface getDealSheet {
    dealSheet: Quotatation[];
    total: number;
    viewCounts?: Record<string, number>;
}

export interface quotatationForm {
    _id?: string;
    quoteId?: string;
    client: string | getCustomer;
    attention: string | ContactDetail | undefined;
    date: string | null;
    department: string | getDepartment | undefined;
    departments?: (string | getDepartment)[];
    subject: string;
    currency: string;
    quoteCompany: string;
    optionalItems: OptionalItems[];
    customerNote: DefaultAndText;
    termsAndCondition: DefaultAndText;
    paymentTerms?: string;
    deliveryTerms?: string;
    deliveryLocation?: string;
    validityDate?: string;
    createdBy: string | getEmployee | undefined;
    createdByUser?: string | getEmployee | undefined;
    accountingManager?: string | undefined;
    status: QuoteStatus;
    rfqNo: string;
    closingDate: string;
    saveNote?: string;
    editHistory?: EditHistoryEntry[];
}

export interface QuoteSendRecord {
    revision: number;
    sentAt: string;
    sentBy?: getEmployee | string;
    recipient: string;
    emailStatus: 'prepared' | 'sent' | 'failed';
    pdfFileName?: string;
    note?: string;
}

export interface QuoteApproval {
    status: 'not_required' | 'required' | 'pending' | 'approved' | 'rejected';
    requestedAt?: string;
    requestedBy?: getEmployee | string;
    approvedAt?: string;
    approvedBy?: getEmployee | string;
    rejectedAt?: string;
    rejectedBy?: getEmployee | string;
    reason?: string;
    breaches?: { type?: string; message?: string; actual?: number; threshold?: number; approverRole?: string }[];
}

export interface QuoteFollowUp {
    nextFollowUpDate?: string;
    reminderOwner?: getEmployee | string;
    lastActivityDate?: string;
    note?: string;
    lastOutcome?: string;
    history?: FollowUpTaskEntry[];
}

export interface QuoteCustomerDecision {
    decision: 'accepted' | 'rejected' | 'no_response';
    decidedAt: string;
    decidedBy?: getEmployee | string;
    reason?: string;
    competitor?: string;
    expectedValueLost?: number;
}

export enum QuoteStatus {
    Draft = 'Draft',
    WorkInProgress = 'Work In Progress',
    // Listed in pipeline order: dropdowns and filters render Object.values(QuoteStatus) as-is.
    ReadyForSubmission = 'Ready for submission',
    QuoteSubmitted = 'Quote Submitted',
    UnderReview = 'Under review',
    UnderNegotiation = 'Under negotiation',
    Won = 'Won',
    Lost = 'Lost',
    Expired = 'Expired',
    // Set only by the presale-update flow; never picked from the status menu.
    InPresales = 'In Presales',
    Estimated = 'Estimated',
}

export const quoteStatusLabel = (status: QuoteStatus | string): string => ({
    [QuoteStatus.ReadyForSubmission]: 'Ready For Submission',
    [QuoteStatus.UnderReview]: 'Under Review',
    [QuoteStatus.UnderNegotiation]: 'Under Negotiation',
}[status] || status);

export interface dealData {
    dealId: string;
    paymentTerms: string;
    /** The deal's own currency and the rate (QAR per 1 USD) saved with it; the quote keeps its own. */
    currency?: string;
    exchangeRate?: number;
    exchangeRateAt?: string | Date;
    updatedItems: QuoteItem[];
    totalDiscount: number;
    additionalCosts: {
        type: string; name: string, value: number, supplierId?: string, supplierDetails?: any
    }[];
    savedDate: string;
    /** First approval; never changes after a revoke/resubmit. */
    approvedDate?: string;
    /** Latest revoke cycle, tracked separately from the first dates. */
    revokedDate?: string;
    revokeResubmittedDate?: string;
    reapprovedDate?: string;
    seenByApprover: boolean;
    status: string;
    approvedBy?: any;
    approvalStatus?: any[];
    /** Where a pending deal is waiting right now (set by the server). */
    waiting?: DealWaiting | null;
    comments: string[]
    seenedBySalsePerson: boolean
    attachments: Files[]
}


export interface FilterQuote {
    page: number;
    row: number;
    search: string;
    salesPerson: string | string[] | null;
    customer: string | string[] | null;
    fromDate: string | null;
    toDate: string | null;
    salesPersonNot?: boolean;
    customerNot?: boolean;
    sortKey?: string | null;
    sortDir?: 'asc' | 'desc' | null;
    followUpView?: string | null;
    followUpFromDate?: string | null;
    followUpToDate?: string | null;
}

export interface FilterDeal {
    page: number;
    row: number;
    access?: string;
    userId?: string;
    search?: string;
    role?: string;
    searchQuery?: string;
    searchCriteria?: string;
    view?: string;
}

export interface nextQuoteData {
    department: getDepartment;
    createdBy: string | undefined;
    date: string;
}

export interface priceDetails {
    totalSellingPrice: number;
    totalCost: number;
    profit: number;
    perc: number;
}

export interface PieChartData {
    /** Status name. */
    name: string;
    /** Number of quotations at this status. */
    value: number;
    /** Their combined quoted value, in QAR. */
    amount: number;
}

/** Filters the report is generated for. Mirrors the quotation list's own filters. */
/** Report filters use the list's URL params: a value or a list of values, `<name>Not` to exclude them. */
export interface ReportFilter {
    salesPerson?: string | string[] | null;
    customer?: string | string[] | null;
    department?: string | string[] | null;
    quoteStatus?: string | string[] | null;
    dealStatus?: string | string[] | null;
    salesPersonNot?: string | null;
    customerNot?: string | null;
    departmentNot?: string | null;
    quoteStatusNot?: string | null;
    dealStatusNot?: string | null;
    fromDate?: string | null;
    toDate?: string | null;
    onDates?: string | null;
    access?: string;
    userId?: string;
}

export interface ReportKpi {
    totalValue: number;
    totalCount: number;
    wonValue: number;
    wonCount: number;
    lostValue: number;
    lostCount: number;
    /** Won + Lost. Quotes still open are not counted against the win rate. */
    closedCount: number;
    winRate: number;
    openValue: number;
    openCount: number;
    /** Deal sheet LPO value summed over the report's quotes that have a deal. */
    lpoValue: number;
    lpoCount: number;
    /** Null when no quotation has a logged outcome to measure. */
    avgDaysToClose: number | null;
}

export interface ReportFunnelStage {
    key: string;
    label: string;
    count: number;
    value: number;
    pct: number;
}

export interface ReportDealStatus {
    key: 'pending' | 'approved' | 'rejected';
    label: string;
    count: number;
    value: number;
}

export interface ReportTrendPoint {
    /** yyyy-MM */
    month: string;
    createdCount: number;
    createdValue: number;
    wonCount: number;
    wonValue: number;
}

export interface ReportBreakdownRow {
    id: string;
    name: string;
    count: number;
    value: number;
    wonCount: number;
    wonValue: number;
    winRate: number;
}

/** A quotation that needs chasing: closing soon, past its closing date, or gone quiet. */
export interface ReportAttentionItem {
    _id: string;
    quoteId: string;
    customer: string;
    salesPerson: string;
    status: string;
    value: number;
    closingDate: string | null;
    /** Days until closing, days overdue, or days idle, depending on the list it came from. */
    days: number;
}

export interface ReportLostReason {
    reason: string;
    count: number;
    value: number;
}

export interface ReportDetails {
    /** Everything is reported in this currency; other currencies are converted at `usdRate`. */
    currency: string;
    usdRate: number;
    generatedAt: string;
    totalValue: number;
    pieChartData: PieChartData[];
    kpi: ReportKpi;
    funnel: ReportFunnelStage[];
    dealStatus: ReportDealStatus[];
    outcomes: {
        won: { count: number; value: number };
        lost: { count: number; value: number };
        expired: { count: number; value: number };
    };
    trend: ReportTrendPoint[];
    breakdown: {
        department: ReportBreakdownRow[];
        salesPerson: ReportBreakdownRow[];
        customer: ReportBreakdownRow[];
    };
    attention: {
        overdue: ReportAttentionItem[];
        closingSoon: ReportAttentionItem[];
        idle: ReportAttentionItem[];
        idleDays: number;
        soonDays: number;
    };
    lostReasons: ReportLostReason[];
}

export type PieChartOptions = {
    series: ApexNonAxisChartSeries;
    chart: ApexChart;
    labels: string[];
    tooltip: ApexTooltip;
    legend: ApexLegend;
    dataLabels: ApexDataLabels;
    plotOptions: ApexPlotOptions;
    colors: any;
    responsive: any;
    stroke: any;
    states: any;
};


export const QuoteStatusColors: { [key in QuoteStatus]: string } = {
    [QuoteStatus.Draft]: '#9CA3AF', // Gray
    [QuoteStatus.WorkInProgress]: '#FFA500',  // Orange
    [QuoteStatus.QuoteSubmitted]: '#00BFFF',  // Deep Sky Blue
    [QuoteStatus.UnderNegotiation]: '#FFD700', // Gold
    [QuoteStatus.UnderReview]: '#32CD32',    // Lime Green
    [QuoteStatus.ReadyForSubmission]: '#FF6347', // Tomato
    [QuoteStatus.Won]: '#228B22',  // Forest Green
    [QuoteStatus.Lost]: '#FF0000', // Red
    [QuoteStatus.Expired]: '#6B7280', // Gray
    [QuoteStatus.InPresales]: '#8B5CF6', // Violet
    [QuoteStatus.Estimated]: '#14B8A6', // Teal
};

/** The estimate presales returned for a quote; staged until the owner accepts it. */
export interface PresaleProposedEstimate {
    optionalItems?: any[];
    currency?: string;
    totalDiscount?: number;
    presaleNote?: string;
    version?: number;
}

export interface PresaleRevision {
    note?: string;
    requestedAt?: string | Date;
    requestedBy?: any;
    previousStatus?: string;
    round?: number;
    proposedEstimate?: PresaleProposedEstimate;
    returnedAt?: string | Date;
    sendBackNote?: string;
    /** A rejected deal sheet is flagged while presales reworks the estimate; it is invalidated on accept. */
    dealUnderRevision?: boolean;
    history?: { round?: number; outcome?: string; outcomeNote?: string; returnedAt?: string | Date; requestNote?: string }[];
}

/** True while presales holds the quote (or a returned estimate waits for the owner): the quote is locked. */
export const isPresaleLocked = (q: { status?: string } | null | undefined): boolean =>
    q?.status === QuoteStatus.InPresales || q?.status === QuoteStatus.Estimated;

/**
 * Whether the Request Presale Update button is offered. Hidden (not disabled) when the quote is Won/Lost, already with
 * presales, or its Deal Sheet is pending or approved; the server applies the same rules.
 */
export const canRequestPresaleUpdate = (q: { status?: string; enqId?: unknown; dealData?: { status?: string } | null; approval?: { status?: string } | null } | null | undefined): boolean => {
    if (!q?.status) return false;
    // A quote made directly (no enquiry) has no presale job to reopen; the server refuses it too.
    if (!q.enqId) return false;
    if ([QuoteStatus.Won, QuoteStatus.Lost, QuoteStatus.InPresales, QuoteStatus.Estimated].includes(q.status as QuoteStatus)) return false;
    const deal = q.dealData?.status;
    if (deal === 'pending' || deal === 'approved') return false;
    return true;
};

/**
 * Whether the owner may still withdraw a presale request: the quote is with presales and nothing has come back yet.
 * The server is the final check (presales may already have started).
 */
export const canCancelPresaleRequest = (q: { status?: string; presaleRevision?: { sendBackNote?: string } | null } | null | undefined): boolean =>
    q?.status === QuoteStatus.InPresales && !q.presaleRevision?.sendBackNote;

export interface DealWaiting {
    step: number;
    roleIds: string[];
    approverIds: string[];
    roleName: string;
    escalated: boolean;
    dueAt: string | null;
}

/** One deal on the Deal Sheet report; money is already in QAR. */
export interface DealReportRow {
  _id: string;
  dealId: string;
  quoteId: string;
  customerId: string | null;
  customer: string;
  salesPersonId: string | null;
  salesPerson: string;
  departmentId: string | null;
  department: string;
  status: 'pending' | 'approved' | 'rejected';
  revoked: boolean;
  savedDate: string | null;
  approvedDate: string | null;
  value: number;
  cost: number;
  profit: number;
  margin: number;
  daysWaiting: number | null;
}
