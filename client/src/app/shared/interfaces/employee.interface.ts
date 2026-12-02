import { Department } from "./department.interface";

export interface getEmployee {
  _id?: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  designation: string;
  dob: string;
  department: string;
  contactNo: number | string;
  category: GetCategory;
  dateOfJoining: string;
  reportingTo: string | null | undefined;
  targets: Target[];
  isBlocked?: boolean;
  preferences?: EmployeePreferences;
}

export interface EmployeePreferences {
  defaultLandingPage?: string;
  dateFormat?: string;
  timezone?: string;
  language?: string;
}

/** The signed-in user's own profile, from GET /employee/me/profile. */
export interface MyProfile {
  _id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  contactNo: number | string;
  dob: string;
  photo: string | null;
  employment: {
    designation: string;
    department: string | null;
    reportingTo: { name: string; designation: string } | null;
    dateOfJoining: string;
    contractType: string | null;
    contractStart: string | null;
    contractEnd: string | null;
    probationEnd: string | null;
    approvalLimit: { maxAmount: number | null; maxDiscountPercent: number | null } | null;
    isTechnician: boolean;
    isDriver: boolean;
    isProjectManager: boolean;
  };
  role: string | null;
  access: {
    privileges: Record<string, any>;
    extraPrivileges: Record<string, any>;
    extraPrivilegesExpiresAt: string | null;
    extraPrivilegesExpired: boolean;
  };
  targets: Target[];
  preferences: EmployeePreferences;
  security: {
    lastLoginAt: string | null;
    passwordChangedAt: string | null;
    microsoftLinked: boolean;
  };
}

export interface UpdateMyProfile {
  firstName?: string;
  lastName?: string;
  contactNo?: string | number;
  preferences?: EmployeePreferences;
}

export interface getEmployeeDetails {
  _id?: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  designation: string;
  dob: string;
  department: Department;
  contactNo: number | string;
  category: GetCategory;
  dateOfJoining: string;
  reportingTo: getEmployee | null;
  salesValue: number;
  profitValue: number;
  targets: Target[];
  isBlocked?: boolean;
  contractType?: ContractType;
  contractStart?: string;
  contractEnd?: string;
  probationEnd?: string;
  isTechnician?: boolean;
  isDriver?: boolean;
  isProjectManager?: boolean;
  driverLicense?: DriverLicense;
  /** Only present when the viewer has employee.viewCompensation. */
  compensation?: Compensation;
  employmentHistory?: EmploymentHistoryEntry[];
  /** Individual grants on top of the role's privileges. Additive only — see server employee.model.ts. */
  extraPrivileges?: Record<string, any>;
  /** Azure AD object id this employee is linked to for Microsoft sign-in, if any. */
  microsoftId?: string | null;
}

export type ContractType = 'permanent' | 'fixed-term' | 'probation' | 'contractor' | 'intern';

export interface DriverLicense {
  number?: string;
  licenseClass?: string;
  expiry?: string;
}

export interface Compensation {
  costRatePerHour?: number;
  billingRate?: number;
}

export interface EmploymentHistoryEntry {
  effectiveDate: string;
  fromDesignation?: string;
  toDesignation?: string;
  fromDepartment?: string;
  toDepartment?: string;
  fromReportingTo?: string | null;
  toReportingTo?: string | null;
  reason?: string;
  changedBy?: string;
  changedAt: string;
}


export interface Target {
  _id?: string;
  year: string;
  salesRevenue: RangeTarget;
  grossProfit: RangeTarget;
}

export interface RangeTarget {
  targetValue: number;
  criticalRange: number;
  moderateRange: number;
}


export interface CreateEmployee {
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  designation: string;
  dob: string;
  department: string;
  contactNo: number | string;
  category: string;
  dateOfJoining: string;
  reportingTo: string | null | undefined;
  createdBy: string | undefined;
  contractType?: ContractType;
  contractStart?: string;
  contractEnd?: string;
  probationEnd?: string;
  isTechnician?: boolean;
  isDriver?: boolean;
  isProjectManager?: boolean;
  driverLicense?: DriverLicense;
  compensation?: Compensation;
  effectiveDate?: string;
  changeReason?: string;
}


export interface getCreators {
  _id: string,
  fullName: string
}

export interface getEmployeeObject {
  employeeData: getEmployee
}


export interface FilterEmployee {
  page?: number;
  row?: number;
  search?: string;
  access?: string | undefined;
  userId?: string | undefined;
  department?: string | null;
  status?: 'active' | 'blocked' | null;
  sortKey?: string | null;
  sortDir?: 'asc' | 'desc' | null;
  /** The grid's column filters, applied on the server. */
  filters?: unknown[];
}

export interface GetCategory {
  _id?: string;
  categoryName: string;
  role: string;
  isSalespersonWithTarget: boolean;
  /** Keys from the Responsibility master list. Older roles may still hold the retired object shape. */
  responsibilities?: string[] | Record<string, boolean>;
  employeeCount?: number;
  employees?: { _id: string; employeeId: string; firstName: string; lastName: string; designation?: string; isBlocked?: boolean }[];
  privileges: Privileges;
}

export interface ApprovalLimit {
  maxAmount: number | null;
  maxDiscountPercent: number | null;
}

export interface Responsibility {
  _id?: string;
  key: string;
  label: string;
  description?: string;
  isActive: boolean;
}

export interface getEmployeeByID {
  access: boolean;
  employeeData: getEmployeeDetails
}

export interface Privileges {
  dashboard: {
    viewReport: string;
    compareAgainst: string;
  };
  employee: {
    viewReport: string;
    create: boolean;
    edit?: boolean;
    delete?: boolean;
    block?: boolean;
    viewCompensation?: boolean;
  };
  announcement: {
    viewReport: string;
    create: boolean;
    deleteOrEdit: boolean;
  };
  customer: {
    viewReport: string;
    create: boolean;
    edit?: boolean;
    delete?: boolean;
    share: boolean;
    transfer: boolean;
  };
  enquiry: {
    viewReport: string;
    create: boolean;
    edit?: boolean;
    reassign?: boolean;
    feedback?: boolean;
    revision?: boolean;
    delete?: boolean;
  };
  assignedJob: {
    viewReport: string;
    assign?: boolean;
    reject?: boolean;
    estimate?: boolean;
  };
  quotation: {
    viewReport: string;
    create: boolean;
    /** Only shows the Create Quote button on the quotation list; restricts nothing. */
    showCreateButton?: boolean;
    edit?: boolean;
    statusUpdate?: boolean;
    lpo?: boolean;
    delete?: boolean;
  };
  jobSheet: {
    viewReport: string;
    allocateJobs: boolean;
    transferProcurementPerson: boolean;
    /** Unset means allowed; only an explicit false hides the Update status action. */
    statusUpdate?: boolean;
    /** Legacy switch for all document tabs; only read as the fallback when the two below are unset. */
    viewOtherModules?: boolean;
    /** PR/PO/GRN tabs of the job view. Unset falls back to viewOtherModules, then allowed. */
    viewPurchaseTabs?: boolean;
    /** PI/DN/Invoice tabs of the job view. Unset falls back to viewOtherModules, then allowed. */
    viewSalesTabs?: boolean;
  };
  /** Roles saved before the split hold a bare boolean (true = view + approve + reject + revoke). */
  dealSheet: boolean | { viewReport: string; approve?: boolean; reject?: boolean; revoke?: boolean; update?: boolean };
  purchase: {
    viewReport: string;
    create: boolean;
    canApprovePR: boolean;
    // Undefined = allowed; explicit false denies.
    edit?: boolean;
    award?: boolean;
    resetWorkflow?: boolean;
  };
  purchaseOrder: {
    viewReport: string;
    canInitiateLPO: boolean;
    canApprovePOs: boolean;
    canReissueAndRevoke: boolean;
    canCancel?: boolean;
    edit?: boolean;
    resetWorkflow?: boolean;
    uploadInvoice?: boolean;
  };
  grn: {
    viewReport: string;
    canUploadInvoice: boolean;
    create?: boolean;
    edit?: boolean;
  };
  technical: {
    canViewOpenToWorkAndAssign: boolean;
    canTransferToEngineer: boolean;
    viewReport: string;
    canApproveMRRequests: boolean;
  };
  supplier: {
    viewReport: string;
    canApproveSupplier: boolean;
  };
  inventory: {
    products: {
      viewReport: string;
    };
    stockEntries: {
      viewReport: string;
    };
    // Split out of stockEntries; undefined on roles saved before the split.
    stockBalance?: {
      viewReport: string;
    };
    stockMovements?: {
      viewReport: string;
    };
  };
  dispatch: {
    viewReport: string;
    createDeliveryNote: boolean;
    // Undefined = falls back to invoice.createInvoice (roles saved before the split).
    createInvoice?: boolean;
    editDeliveryNote?: boolean;
    cancelDeliveryNote?: boolean;
    dispatchDeliveryNote?: boolean;
    uploadPod?: boolean;
    rejectDeliveryItems?: boolean;
  };
  invoice: {
    viewReport: string;
    createInvoice: boolean;
    piCreateEdit?: boolean;
    piApprove?: boolean;
    pdcApprove?: boolean;
    editInvoice?: boolean;
    cancelInvoice?: boolean;
    rejectInvoice?: boolean;
    reissueInvoice?: boolean;
    viewSupplierBill?: boolean;
  };
  claims: {
    viewReport: string;
    canApprove: boolean;
  };
  /** Home / Dashboard sidebar switches. Missing = enabled. */
  main?: { home?: boolean; dashboard?: boolean };
  /** Sidebar group switches. Missing = enabled (roles saved before these existed). */
  groups?: {
    [group in 'sales' | 'operations' | 'projects' | 'finance' | 'administration']?: { enabled?: boolean; dashboard?: boolean };
  };
  departments?: {
    view: boolean;
    create: boolean;
    edit: boolean;
    delete: boolean;
  };
  roles?: {
    view: boolean;
    create: boolean;
    edit: boolean;
    delete: boolean;
  };
  portalManagement: {
    department?: boolean;
    notesAndTerms: boolean;
    companyTarget: boolean;
    customerType: boolean;
    numbering: boolean;
    masterData: boolean;
    documentation?: boolean;
    approvalRules: boolean;
    audit: boolean;
    companyProfileEdit?: boolean;
    numberingEdit?: boolean;
    masterDataEdit?: boolean;
    approvalRulesEdit?: boolean;
    auditEdit?: boolean;
    recycle?: boolean;
    bugReports?: boolean;
  };
}
