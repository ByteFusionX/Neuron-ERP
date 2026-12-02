import { Schema, Document, model, Types } from "mongoose";
import { invalidateEmployeeCacheOnWrite } from "../common/utils/employeeCache";

interface Category extends Document {
  categoryName: string;
  role: string;
  isSalespersonWithTarget: boolean,
  responsibilities: string[];
  privileges: Privileges;
  isDeleted: boolean;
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
    // Retrofitted gates for previously ungated actions (Phase 0 workflow-engine
    // prerequisite). Undefined = allowed, matching pre-existing behavior on
    // roles saved before this field existed; explicit false denies.
    edit?: boolean;
    reassign?: boolean;
    feedback?: boolean;
    revision?: boolean;
    delete?: boolean;
  };
  assignedJob: {
    viewReport: string;
    assign?: boolean;
    // Undefined = allowed on roles saved before these existed; explicit false denies.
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
    statusUpdate?: boolean;
    // Legacy single switch for all job-view document tabs; only read as the fallback for the two below.
    viewOtherModules?: boolean;
    // PR/PO/GRN tabs of the job view. Undefined = falls back to viewOtherModules, then allowed.
    viewPurchaseTabs?: boolean;
    // PI/DN/Invoice tabs of the job view. Undefined = falls back to viewOtherModules, then allowed.
    viewSalesTabs?: boolean;
  };
  // Roles saved before the split hold a bare boolean (true = view + approve + reject + revoke).
  dealSheet: boolean | {
    viewReport: string;
    approve?: boolean;
    reject?: boolean;
    revoke?: boolean;
    update?: boolean;
  };
  purchase: {
    viewReport: string;
    create: boolean;
    canApprovePR: boolean;
    // Undefined = allowed (roles saved before these existed); explicit false denies.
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
    // Undefined = allowed (roles saved before these existed); explicit false denies.
    edit?: boolean;
    resetWorkflow?: boolean;
    uploadInvoice?: boolean;
  };
  grn: {
    viewReport: string;
    canUploadInvoice: boolean;
    // Undefined = allowed (roles saved before these existed); explicit false denies.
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
    // Undefined = allowed (roles saved before these existed); explicit false denies.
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
    // Undefined = allowed (roles saved before these existed); explicit false denies.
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
  stockHold: {
    viewReport: string;
    canInitiateHold: boolean;
    canIssueCreditNote: boolean;
    canCreateReplacementLPO: boolean;
  };
  // Home / Dashboard sidebar switches. Undefined = enabled.
  main?: { home?: boolean; dashboard?: boolean };
  // Sidebar group switches. Undefined = enabled on roles saved before these existed.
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

export enum UserRole {
  user,
  admin,
  superAdmin
}

const categorySchema = new Schema<Category>({
  categoryName: {
    type: String,
    unique: true,
    required: true,
  },
  role: {
    type: String,
    enum: UserRole,
    required: true,
  },
  isSalespersonWithTarget: {
    type: Boolean,
    default:false
  },
  // Keys from the Responsibility master list (Settings > Master Data).
  responsibilities: {
    type: [String],
    default: [],
  },
  privileges: {
    type: Object,
    required: true,
  },
  isDeleted: {
    type: Boolean,
    default: false
  }
});

invalidateEmployeeCacheOnWrite(categorySchema);

export default model<Category>("Category", categorySchema);
