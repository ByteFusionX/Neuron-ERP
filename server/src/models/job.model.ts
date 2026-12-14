import { Schema, Document, model, Types } from "mongoose";

interface Job extends Document {
    quoteId: Types.ObjectId;
    jobId: string;
    status: string;
    comment: string;
    createdDate: Date;
    updatedDate: Date;
    isDeleted: boolean;
    allocateStatus: string;
    allocateType : string;
    procurementPerson?: Types.ObjectId;
    allocatedBy?: Types.ObjectId;
    allocatedAt?: Date;
    productDistribution?: boolean;
    // Set at allocation when product distribution is chosen; older jobs have none.
    deadline?: Date;
    projectInstallation?: boolean;
    amc?: boolean;
    holdReason?: string;
    holdType?: string;
    lostReason?: string;
    lostAt?: Date;
    lostBy?: Types.ObjectId;
    // Marked duplicate by hand: shown as Duplicate whatever other modules do, until a manual status update clears it.
    isDuplicate?: boolean;
    duplicateReason?: string;
    duplicateAt?: Date;
    duplicateBy?: Types.ObjectId;
    // Set when a deal revoke puts the job on hold: where the job was, so a re-approval can put it back.
    preRevokeStatus?: string;
    preRevokeAllocateStatus?: string;
}

/** A job put on hold by a deal revoke is view-only until the deal is re-approved. */
export const REVOKE_HOLD_MESSAGE = 'Job is on hold — deal revoked. Actions are locked until the deal is re-approved.';
export const isRevokeHeld = (job: { preRevokeStatus?: string } | null | undefined): boolean => !!job?.preRevokeStatus;

export enum jobStatus {
    WorkInProgress = 'Work In Progress',
    Delivered = 'Delivered',
    PartiallyDelivered = 'Partially Delivered',
    Completed = 'Completed',
    Cancelled = 'Cancelled',
    OnHold = 'On Hold',
    PartiallyInvoiced = 'Partially Invoiced',
    Invoiced = 'Invoiced',
}

// Keep new values at the end: callers compare a job's position in this order against OpenToWork.
export enum allocateStatus {
    Pending = 'Pending',
    WorkInProgress = 'Work In Progress',
    OpenToWork = 'OpenToWork',
    Completed = 'Completed',
    Lost = 'Lost',
    OnHold = 'On Hold',
}

export enum allocateType {
    SupplyOnly = 'Supply Only',
    ProjectWithSupply = 'Project With Supply',
    ProjectsWithOutSupply = 'Projects With Out Supply',
    AMC = 'AMC'
}

const jobSchema = new Schema<Job>({
    quoteId: {
        type: Schema.Types.ObjectId,
        ref: 'Quotation',
        required: true,
    },
    jobId: {
        type: String,
        required: true,
        unique: true,
    },
    comment: {
        type: String,
    },
    status: {
        type: String,
        enum: Object.values(jobStatus),
        default: jobStatus.WorkInProgress,
    },
    createdDate: {
        type: Date,
        default: Date.now
    },
    updatedDate: {
        type: Date,
        default: Date.now
    },
    isDeleted: {
        type: Boolean,
        default: false
    },
    allocateStatus: {
        type: String,
        enum: Object.values(allocateStatus),
        default: allocateStatus.Pending
    },
    allocateType : {
        type : String,
        enum : Object.values(allocateType)
    },
    productDistribution: { type: Boolean },
    deadline: { type: Date },
    projectInstallation: { type: Boolean },
    amc: { type: Boolean },
    procurementPerson: {
        type: Schema.Types.ObjectId,
        ref: 'Employee'
    },
    allocatedBy: { type: Schema.Types.ObjectId, ref: 'Employee' },
    allocatedAt: { type: Date },
    holdReason: { type: String },
    // advance-payment: Finance raises a proforma, and receiving it returns the job to Pending.
    holdType: { type: String, enum: ['advance-payment', 'other'] },
    lostReason: { type: String },
    lostAt: { type: Date },
    lostBy: { type: Schema.Types.ObjectId, ref: 'Employee' },
    isDuplicate: { type: Boolean, default: false },
    duplicateReason: { type: String },
    duplicateAt: { type: Date },
    duplicateBy: { type: Schema.Types.ObjectId, ref: 'Employee' },
    preRevokeStatus: { type: String },
    preRevokeAllocateStatus: { type: String },
});

const JobModel = model<Job>("Job", jobSchema);

/** Jobs whose rows no PR or Projects table lists: Completed, Lost or marked duplicate. */
export const closedJobIds = async () =>
    JobModel.find({ $or: [{ allocateStatus: { $in: [allocateStatus.Completed, allocateStatus.Lost] } }, { isDuplicate: true }] }).distinct('_id');

export default JobModel;
