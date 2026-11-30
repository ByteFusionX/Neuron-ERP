import { Types } from "mongoose";
import { allocateStatus, jobStatus } from "../models/job.model";
import PurchaseRequest, { PurchaseRequestStatus } from "../models/purchaseRequest.model";
import PurchaseOrder from "../models/purchaseOrder.model";
import Project from "../models/project.model";
import Technical from "../models/technical.model";

/**
 * Display-only status for the Job Sheet: one word that says where the job is.
 * Nothing is stored; allocateStatus and status keep driving all the logic.
 *
 * Pending / Open To Work / In Progress come from allocateStatus. Once work is in progress,
 * the furthest step reached across PR → PO → GRN → DN → project → invoice is shown.
 * Completed only when both allocateStatus and status are Completed.
 */
const STEPS = [
    'In Progress',
    'PR Raised',
    'PR Approved',
    'Partially Ordered',
    'Ordered',
    'Partially Received',
    'Received',
    'Partially Delivered',
    'Delivered',
    'Project In Progress',
    'Project Completed',
    'Partially Invoiced',
    'Invoiced',
] as const;

const DEAD_PR = [PurchaseRequestStatus.Rejected, PurchaseRequestStatus.Revoked, PurchaseRequestStatus.OnHoldCancelled];
const ORDERED_PO = ['Placed', 'Closed'];
const OPEN_PO = ['Draft', 'Pending for Approval', 'Approved'];

const JOB_STATUS_STEP: Record<string, string> = {
    [jobStatus.PartiallyDelivered]: 'Partially Delivered',
    [jobStatus.Delivered]: 'Delivered',
    [jobStatus.PartiallyInvoiced]: 'Partially Invoiced',
    [jobStatus.Invoiced]: 'Invoiced',
};

/** Adds `journeyStatus` to each job row (one page of the list). */
export const attachJourneyStatus = async (rows: any[]): Promise<void> => {
    const active = rows.filter((r) => r.allocateStatus === allocateStatus.WorkInProgress);
    const ids = active.map((r) => new Types.ObjectId(String(r._id)));
    const allIds = rows.map((r) => new Types.ObjectId(String(r._id)));

    const [prs, projects, assignments] = await Promise.all([
        ids.length ? PurchaseRequest.find({ jobId: { $in: ids }, isDeleted: { $ne: true }, status: { $nin: DEAD_PR } }).select('_id jobId status').lean() : [],
        allIds.length ? Project.find({ jobId: { $in: allIds } }).select('jobId status projectType').lean() : [],
        // Newest engineer assignment per job: a rejected one (no project yet) still shows on the job.
        allIds.length ? Technical.find({ jobId: { $in: allIds } }).sort({ updatedAt: -1 }).select('jobId status projectType').lean() : [],
    ]);
    const pos = prs.length
        ? await PurchaseOrder.find({ purchaseId: { $in: prs.map((p: any) => p._id) }, poStatus: { $in: [...ORDERED_PO, ...OPEN_PO] } }).select('purchaseId poStatus items.quantity items.receivedQty').lean()
        : [];
    const prJob = new Map<string, string>(prs.map((p: any) => [String(p._id), String(p.jobId)] as [string, string]));

    for (const row of rows) {
        const project: any = projects.find((p: any) => String(p.jobId) === String(row._id));
        const latest: any = (assignments as any[]).find((a) => String(a.jobId) === String(row._id));
        const rejected = project ? project.status === 'Rejected' : latest?.status === 'Rejected';
        const kind = (project?.projectType ?? latest?.projectType) === 'amc' ? 'AMC' : 'Project';
        if (row.isDuplicate) {
            // A manual flag: stays Duplicate however far the job moves in other modules.
            row.journeyStatus = 'Duplicate';
        } else if (rejected &&![allocateStatus.Lost, allocateStatus.OnHold].includes(row.allocateStatus) && row.status !== jobStatus.Cancelled) {
            row.journeyStatus = `${kind} Rejected`;
        } else {
            row.journeyStatus = journeyFor(row, prs, pos, projects, prJob);
        }
        // Project / AMC status shown beside the job status (jobs without a project get none).
        row.projectStatus = project ? `${kind} ${project.status}` : rejected ? `${kind} Rejected` : undefined;
    }
};

const journeyFor = (row: any, prs: any[], pos: any[], projects: any[], prJob: Map<string, string>): string => {
    if (row.allocateStatus === allocateStatus.Lost) return 'Lost';
    if (row.status === jobStatus.Cancelled) return 'Cancelled';
    if (row.allocateStatus === allocateStatus.OnHold || row.status === jobStatus.OnHold) return 'On Hold';
    if (row.allocateStatus === allocateStatus.Completed && row.status === jobStatus.Completed) return 'Completed';
    if (row.allocateStatus === allocateStatus.Pending) return 'Pending';
    if (row.allocateStatus === allocateStatus.OpenToWork) return 'Open To Work';

    const id = String(row._id);
    let step = 0;
    const reach = (label: string) => { step = Math.max(step, STEPS.indexOf(label as any)); };

    const jobPrs = prs.filter((p) => String(p.jobId) === id);
    if (jobPrs.length) reach(jobPrs.every((p) => p.status === PurchaseRequestStatus.Approved) ? 'PR Approved' : 'PR Raised');

    const jobPos = pos.filter((po) => prJob.get(String(po.purchaseId)) === id);
    const ordered = jobPos.filter((po) => ORDERED_PO.includes(String(po.poStatus)));
    if (ordered.length) {
        reach(ordered.length < jobPos.length ? 'Partially Ordered' : 'Ordered');
        const lines = ordered.flatMap((po) => po.items ?? []);
        const qty = lines.reduce((t, l) => t + (Number(l.quantity) || 0), 0);
        const got = lines.reduce((t, l) => t + (Number(l.receivedQty) || 0), 0);
        if (got > 0) reach(got >= qty ? 'Received' : 'Partially Received');
    }

    const project = projects.find((p) => String(p.jobId) === id);
    if (project?.status === 'Completed') {
        // A completed and fully invoiced project / AMC closes the job, even while allocateStatus stays Work In Progress.
        if (row.status === jobStatus.Invoiced) return 'Completed';
        reach('Project Completed');
    } else if (project?.status === 'In Progress') reach('Project In Progress');

    if (JOB_STATUS_STEP[row.status]) reach(JOB_STATUS_STEP[row.status]);

    const label = STEPS[step];
    // AMC jobs run through the same project record.
    return project?.projectType === 'amc' ? label.replace('Project', 'AMC') : label;
};
