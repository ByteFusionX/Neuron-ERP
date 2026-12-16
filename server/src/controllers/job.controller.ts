import { NextFunction, Request, Response } from "express"
import jobModel, { allocateStatus, allocateType, jobStatus, isRevokeHeld, REVOKE_HOLD_MESSAGE } from "../models/job.model"
import Employee from '../models/employee.model';
import { buildGridFilterMatch, buildGridSort, GridFieldMap } from "../common/utils/grid-query";
import { newTrash } from '../controllers/trash.controller';
import { calculateDiscountPrice, calculateDiscountPricePipe, getAllReportedEmployees, resolveViewAccess, getUSDRated, getEmployeeData, escapeRegex } from "../common/utils/util";
import technicalModel from '../models/technical.model';
import projectModel from '../models/project.model';
import PurchaseRequest, { PurchaseRequestStatus } from '../models/purchaseRequest.model';
import quotationModel, { quoteStatus } from '../models/quotation.model';
import enquiryModel from '../models/enquiry.model';
import { Invoice } from '../models/invoice.model';
import { CustomerInvoice } from '../models/customerInvoice.model';
import { releaseQuoteStockHolds } from './quoteStockHold.controller';
import { cancelOpenFollowUp } from '../services/enquiryFollowUp.service';
import { logEnquiryAudit } from '../services/enquiryAudit.service';
import Rfq, { RfqStage, RfqStatus } from '../models/rfq.model';
import PurchaseOrder from '../models/purchaseOrder.model';
import DeliveryNote from '../models/deliveryNote.model';
import GRN from '../models/grn.model';
import { ProformaInvoice } from '../models/proformaInvoice.model';
import { Server } from "socket.io";
import { createNotificationWithPrivileges } from "./notification.controller";
import { logAudit } from "../services/audit.service";
import { findPurchaseBuyer } from '../services/purchaseBuyer.service';
import { release as releaseStock, reverseByReference } from '../services/stock.service';
import { attachJourneyStatus } from '../services/jobJourney.service';

const employeeLabel = async (id: unknown): Promise<string> => {
    if (!id) return '—';
    const e: any = await Employee.findById(id).select('firstName lastName').lean();
    return e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—' : '—';
};


const { ObjectId } = require('mongodb')

/** Grid column key -> field on the joined job document (after the lookups in `jobBasePipeline`). */
const JOB_GRID_FIELDS: Record<string, string> = {
    updatedDate: 'updatedDate',
    createdDate: 'createdDate',
    jobId: 'jobId',
    customerName: 'clientDetails.companyName',
    description: 'quotation.subject',
    salesPerson: 'salesPersonName',
    department: 'departmentName',
    quoteId: 'quotation.quoteId',
    dealId: 'quotation.dealData.dealId',
    procurementPerson: 'procurementName',
    lpoValue: 'lpoValue',
    allocateStatus: 'allocateStatus',
    status: 'status',
    // Latest proforma, only present when the request asks for a piState (the Invoices page).
    piNo: '_piNo',
    piStatus: '_piStatus',
};

const JOB_ALLOCATE_STATUSES = Object.values(allocateStatus) as string[];

/** Search box + grid column filters + sort for the job list. Everything runs after the lookups. */
const buildJobGridQuery = (search: unknown, filters: unknown, sortKey: unknown, sortDir: unknown) => {
    const clauses: Record<string, any>[] = [];
    const text = String(search ?? '').trim();
    if (text) {
        const re = { $regex: escapeRegex(text), $options: 'i' };
        clauses.push({
            $or: [
                { jobId: re },
                { 'clientDetails.companyName': re },
                { 'quotation.subject': re },
                { 'quotation.quoteId': re },
                { 'quotation.dealData.dealId': re },
                { salesPersonName: re },
                { procurementName: re },
            ],
        });
    }

    // Consecutive `or` filters form a group; groups are AND'd together (same rule as the grid).
    const groups: Record<string, any>[][] = [];
    for (const f of Array.isArray(filters) ? filters : []) {
        const add = (c: Record<string, any>) => (f?.or && groups.length ? groups[groups.length - 1].push(c) : groups.push([c]));
        const key = String(f?.key ?? '');
        const op = String(f?.op ?? 'contains');
        const raw = f?.value;
        // Duplicate is a flag beside the statuses, not a status value.
        if (key === 'isDuplicate') {
            add(raw === true || raw === 'true' ? { isDuplicate: true } : { isDuplicate: { $ne: true } });
            continue;
        }
        const field = JOB_GRID_FIELDS[key];
        if (!field) continue;
        if (op === 'empty') {
            add({ [field]: { $in: [null, ''] } });
            continue;
        }
        if (raw === undefined || raw === null || raw === '') continue;
        if (key === 'updatedDate' || key === 'createdDate') {
            const DAY = 24 * 60 * 60 * 1000;
            // Two picked "on" days: everything from the first to the last, both days included.
            if (op === 'between' && Array.isArray(raw)) {
                const from = new Date(String(raw[0]));
                const to = new Date(String(raw[raw.length - 1]));
                if (!isNaN(from.getTime()) && !isNaN(to.getTime())) add({ [field]: { $gte: from, $lt: new Date(to.getTime() + DAY) } });
                continue;
            }
            const day = new Date(String(raw));
            if (isNaN(day.getTime())) continue;
            const next = new Date(day.getTime() + DAY);
            if (op === 'notOn') add({ $or: [{ [field]: { $lt: day } }, { [field]: { $gte: next } }, { [field]: null }] });
            if (op === 'on') add({ [field]: { $gte: day, $lt: next } });
            // Job sheet dates include the picked day: "after" = from that day, "before" = up to that day.
            else if (op === 'before') add({ [field]: { $lt: next } });
            else if (op === 'after') add({ [field]: { $gte: day } });
            continue;
        }
        if (key === 'lpoValue') {
            const n = Number(raw);
            if (isNaN(n)) continue;
            if (op === 'gt') add({ [field]: { $gt: n } });
            else if (op === 'lt') add({ [field]: { $lt: n } });
            else add({ [field]: n });
            continue;
        }
        // The Sales Person picker sends an employee id; typed text (older links) still matches by name.
        const idField = ({ salesPerson: 'salesPersonDetails._id', customerName: 'clientDetails._id', department: 'departmentDetails._id' } as Record<string, string>)[key];
        if (idField && ObjectId.isValid(String(raw))) {
            const id = new ObjectId(String(raw));
            add({ [idField]: op === 'isNot' || op === 'neq' ? { $ne: id } : id });
            continue;
        }
        const value = escapeRegex(String(raw).trim());
        const exact = op === 'is' || op === 'eq' || op === 'isNot';
        const negate = op === 'isNot' || op === 'notContains';
        const re = { $regex: exact ? `^${value}$` : value, $options: 'i' };
        add(negate ? { [field]: { $not: re } } : { [field]: re });
    }

    const sortField = JOB_GRID_FIELDS[String(sortKey ?? '')];
    // Default: newest activity first, which is the date the grid shows in its first column.
    const sort: Record<string, 1 | -1> = sortField
        ? { [sortField]: sortDir === 'desc' ? -1 : 1, _id: -1 }
        : { updatedDate: -1, _id: -1 };
    clauses.push(...groups.map((g) => (g.length > 1 ? { $or: g } : g[0])));
    return { filter: clauses.length ? { $and: clauses } : {}, sort };
};

/** Lookups + LPO value shared by the page query and the totals query, so "of N" always matches the rows. */
export const jobBasePipeline = (salesPerson: unknown, qatarUsdRate: number, jobOwnMatch: Record<string, any> = {}): any[] => [
    // Conditions on the job's own fields run before the joins so they only join the jobs that can match.
    ...(Object.keys(jobOwnMatch).length ? [{ $match: jobOwnMatch }] : []),
    { $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotation' } },
    { $unwind: '$quotation' },
    ...(salesPerson && ObjectId.isValid(String(salesPerson)) ? [{ $match: { 'quotation.createdBy': new ObjectId(String(salesPerson)) } }] : []),
    { $lookup: { from: 'customers', localField: 'quotation.client', foreignField: '_id', as: 'clientDetails' } },
    { $unwind: '$clientDetails' },
    { $lookup: { from: 'departments', localField: 'quotation.department', foreignField: '_id', as: 'departmentDetails' } },
    // Only the display fields: the list goes to the browser, so password hashes and the rest of the employee record stay out.
    {
        $lookup: {
            from: 'employees', let: { sid: '$quotation.createdBy' }, as: 'salesPersonDetails',
            pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$sid'] } } }, { $project: { employeeId: 1, firstName: 1, lastName: 1, email: 1, designation: 1 } }],
        },
    },
    {
        $lookup: {
            from: 'employees', let: { pid: '$procurementPerson' }, as: 'procurementPerson',
            pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$pid'] } } }, { $project: { employeeId: 1, firstName: 1, lastName: 1, email: 1, designation: 1 } }],
        },
    },
    { $unwind: { path: '$procurementPerson', preserveNullAndEmptyArrays: true } },
    {
        $lookup: {
            from: 'employees', let: { aid: '$allocatedBy' }, as: 'allocatedBy',
            pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$aid'] } } }, { $project: { employeeId: 1, firstName: 1, lastName: 1 } }],
        },
    },
    { $unwind: { path: '$allocatedBy', preserveNullAndEmptyArrays: true } },
    {
        $addFields: {
            departmentName: { $ifNull: [{ $arrayElemAt: ['$departmentDetails.departmentName', 0] }, ''] },
            salesPersonName: {
                $trim: { input: { $concat: [{ $ifNull: [{ $arrayElemAt: ['$salesPersonDetails.firstName', 0] }, ''] }, ' ', { $ifNull: [{ $arrayElemAt: ['$salesPersonDetails.lastName', 0] }, ''] }] } },
            },
            procurementName: {
                $trim: { input: { $concat: [{ $ifNull: ['$procurementPerson.firstName', ''] }, ' ', { $ifNull: ['$procurementPerson.lastName', ''] }] } },
            },
            lpoValue: {
                $let: {
                    vars: {
                        baseLpoValue: {
                            $sum: {
                                $cond: [
                                    { $eq: [{ $ifNull: ['$quotation.dealData.currency', '$quotation.currency'] }, 'USD'] },
                                    { $multiply: [calculateDiscountPricePipe('$quotation.dealData.updatedItems', '$quotation.dealData.totalDiscount'), { $ifNull: [{ $ifNull: ['$quotation.dealData.exchangeRate', '$quotation.exchangeRate'] }, qatarUsdRate] }] },
                                    calculateDiscountPricePipe('$quotation.dealData.updatedItems', '$quotation.dealData.totalDiscount'),
                                ],
                            },
                        },
                    },
                    in: {
                        $reduce: {
                            input: { $ifNull: ['$quotation.dealData.additionalCosts', []] },
                            initialValue: { $subtract: ['$$baseLpoValue', { $ifNull: ['$quotation.dealData.totalDiscount', 0] }] },
                            in: { $cond: [{ $eq: ['$$this.type', 'Customer Discount'] }, { $subtract: ['$$value', '$$this.value'] }, '$$value'] },
                        },
                    },
                },
            },
        },
    },
];

export const jobList = async (req: Request, res: Response, next: NextFunction) => {
    try {
        let { page, search, row, status, salesPerson, selectedMonth, selectedYear, access, userId, allocateStatus: allocateStatusFilter, allocateStatuses, filters: gridFilters, sortKey, sortDir, customer, department, fromDate, toDate } = req.body;
        access = await resolveViewAccess(access, userId);

        page = Math.max(1, parseInt(page) || 1);
        row = Math.min(10000, Math.max(1, parseInt(row) || 15));
        const skipNum: number = (page - 1) * row;

        if (allocateStatusFilter && !JOB_ALLOCATE_STATUSES.includes(String(allocateStatusFilter))) {
            return res.status(400).json({ message: 'Invalid allocate status' });
        }
        // Several tabs at once (e.g. Customer Bills: Pending + On Hold); a single allocateStatus still wins.
        if (!allocateStatusFilter && Array.isArray(allocateStatuses) && allocateStatuses.length) {
            if (!allocateStatuses.every((s: unknown) => JOB_ALLOCATE_STATUSES.includes(String(s)))) {
                return res.status(400).json({ message: 'Invalid allocate status' });
            }
            allocateStatusFilter = { $in: allocateStatuses.map(String) };
        }

        const matchFilters: any = {
            isDeleted: { $ne: true },
            $and: [
                { $or: [{ 'quotation.dealData.dealId': { $exists: true } }, { 'quotation.dealData': { $exists: true } }] },
            ],
        };
        const jobOwnClauses: any[] = [];
        if (status != null) { matchFilters.$and.push({ status }); jobOwnClauses.push({ status }); }
        if (allocateStatusFilter) matchFilters.allocateStatus = allocateStatusFilter;
        // Held jobs of one type only (New Jobs lists just the ones waiting on an advance payment); other statuses pass through.
        const onHoldType = ['advance-payment', 'other'].includes(String(req.body.onHoldType)) ? String(req.body.onHoldType) : null;
        if (onHoldType && allocateStatusFilter?.$in?.includes(allocateStatus.OnHold)) {
            matchFilters.$and.push({ $or: [{ allocateStatus: { $ne: allocateStatus.OnHold } }, { holdType: onHoldType }] });
        }
        if (customer && ObjectId.isValid(String(customer))) matchFilters['quotation.client'] = new ObjectId(String(customer));
        if (department && ObjectId.isValid(String(department))) matchFilters['quotation.department'] = new ObjectId(String(department));
        // Created-date window (the report's From / To); both ends inclusive.
        const from = fromDate ? new Date(String(fromDate)) : null;
        const to = toDate ? new Date(String(toDate)) : null;
        const pushOwn = (clause: any) => { matchFilters.$and.push(clause); jobOwnClauses.push(clause); };
        if (from && !isNaN(from.getTime())) pushOwn({ createdDate: { $gte: from } });
        if (to && !isNaN(to.getTime())) pushOwn({ createdDate: { $lt: new Date(to.getTime() + 24 * 60 * 60 * 1000) } });

        if (selectedMonth && selectedYear) {
            const startDate = new Date(selectedYear, selectedMonth - 1, 1);
            const endDate = new Date(selectedYear, selectedMonth, 0, 23, 59, 59);
            pushOwn({ createdDate: { $gte: startDate, $lte: endDate } });
        } else if (selectedYear) {
            const startDate = new Date(selectedYear, 0, 1);
            const endDate = new Date(selectedYear, 11, 31, 23, 59, 59);
            pushOwn({ createdDate: { $gte: startDate, $lte: endDate } });
        }

        let accessFilter: any = {};
        const reportedToUserIds = await getAllReportedEmployees(userId);

        switch (access) {
            case 'created':
                if (userId) accessFilter = { 'salesPersonDetails._id': new ObjectId(userId) };
                break;
            case 'reported':
                if (userId) accessFilter = { 'salesPersonDetails._id': { $in: reportedToUserIds } };
                break;
            case 'createdAndReported':
                if (!userId) break;
                reportedToUserIds.push(new ObjectId(userId));
                accessFilter = { 'salesPersonDetails._id': { $in: reportedToUserIds } };
                break;
            // Only jobs allocated to this user as procurement person.
            case 'allocated':
                if (userId) accessFilter = { 'procurementPerson._id': new ObjectId(userId) };
                break;
            default:
                break;
        }

        // A job must always be visible to the employee it's currently allocated to
        // as procurement person, regardless of their broader viewReport scope.
        if (userId && Object.keys(accessFilter).length > 0) {
            accessFilter = { $or: [accessFilter, { 'procurementPerson._id': new ObjectId(userId) }] };
        }

        const qatarUsdRate = await getUSDRated();
        const gridQuery = buildJobGridQuery(search, gridFilters, sortKey, sortDir);
        // piState filters by the presence or status of the latest non-deleted proforma.
        const piState: string | null = req.body.withoutPi === true ? 'none' : (['exists', 'none', 'inProcess', 'received', 'completed'].includes(req.body.piState) ? req.body.piState : null);
        const piStateMatch: Record<string, any> = {
            exists: { 'linkedPi.0': { $exists: true } },
            none: { 'linkedPi.0': { $exists: false } },
            inProcess: { 'linkedPi.0': { $exists: true }, 'linkedPi.0.status': { $nin: ['Received', 'Completed'] } },
            received: { 'linkedPi.0.status': 'Received' },
            completed: { 'linkedPi.0.status': 'Completed' },
        };
        const withoutPiStages: any[] = piState ? [
            { $lookup: {
                from: ProformaInvoice.collection.name,
                let: { jobId: '$_id' },
                pipeline: [
                    { $match: { $expr: { $eq: ['$job', '$$jobId'] }, isDeleted: { $ne: true } } },
                    { $sort: { createdAt: -1 } },
                    { $limit: 1 },
                    { $project: { _id: 1, status: 1, piNo: 1 } },
                ],
                as: 'linkedPi',
            } },
            { $match: piStateMatch[piState] },
            { $addFields: { _piNo: { $arrayElemAt: ['$linkedPi.piNo', 0] }, _piStatus: { $arrayElemAt: ['$linkedPi.status', 0] } } },
            { $project: { linkedPi: 0 } },
        ] : [];
        const ownMatch = (withAllocate: boolean) => ({
            isDeleted: { $ne: true },
            ...(jobOwnClauses.length ? { $and: jobOwnClauses } : {}),
            ...(withAllocate && allocateStatusFilter ? { allocateStatus: allocateStatusFilter } : {}),
        });
        const baseStages = [
            ...jobBasePipeline(salesPerson, qatarUsdRate, ownMatch(true)),
            ...withoutPiStages,
            { $match: { ...accessFilter, ...matchFilters } },
            { $match: gridQuery.filter },
            ...(piState ? [{ $project: { _piNo: 0, _piStatus: 0 } }] : []),
        ];

        // Tab badges: jobs per allocate status, scoped by access only.
        const { allocateStatus: _ignored, ...matchWithoutStatus } = matchFilters;
        // Callers that only need a badge number (countOnly) or never read the per-status totals (skipStatusCounts) skip those queries.
        const countOnly = req.body.countOnly === true;
        // The report only reads the job's own fields and the base lookups, so it skips the per-row extras.
        const lean = req.body.lean === true;
        const skipStatusCounts = countOnly || lean || req.body.skipStatusCounts === true;
        const statusCounts = skipStatusCounts ? Promise.resolve([]) : jobModel.aggregate([
            ...jobBasePipeline(salesPerson, qatarUsdRate, ownMatch(false)),
            ...withoutPiStages,
            { $match: { ...accessFilter, ...matchWithoutStatus } },
            { $group: { _id: '$allocateStatus', count: { $sum: 1 }, duplicates: { $sum: { $cond: [{ $eq: ['$isDuplicate', true] }, 1, 0] } } } },
        ]);

        const [jobData, jobTotal, statusRows] = await Promise.all([
            countOnly ? Promise.resolve([]) : lean ? jobModel.aggregate([
                ...baseStages,
                { $sort: gridQuery.sort },
                { $skip: skipNum },
                { $limit: row },
                { $project: {
                    _id: 1, jobId: 1, status: 1, allocateStatus: 1, preRevokeStatus: 1, holdReason: 1, lpoValue: 1, createdDate: 1, updatedDate: 1,
                    'clientDetails._id': 1, 'clientDetails.companyName': 1,
                    'salesPersonDetails._id': 1, 'salesPersonDetails.firstName': 1, 'salesPersonDetails.lastName': 1,
                    'departmentDetails._id': 1, 'departmentDetails.departmentName': 1,
                } },
            ]) : jobModel.aggregate([
                ...baseStages,
                { $sort: gridQuery.sort },
                { $skip: skipNum },
                { $limit: row },
                { $lookup: { from: 'suppliers', localField: 'quotation.dealData.additionalCosts.supplierId', foreignField: '_id', as: 'costSupplierDetails' } },
                {
                    $addFields: {
                        'quotation.dealData.additionalCosts': {
                            $map: {
                                input: { $ifNull: ['$quotation.dealData.additionalCosts', []] },
                                as: 'cost',
                                in: {
                                    $mergeObjects: [
                                        '$$cost',
                                        { supplierDetails: { $arrayElemAt: [{ $filter: { input: '$costSupplierDetails', as: 'supplier', cond: { $eq: ['$$supplier._id', '$$cost.supplierId'] } } }, 0] } },
                                    ],
                                },
                            },
                        },
                        attention: {
                            $arrayElemAt: [{ $filter: { input: '$clientDetails.contactDetails', as: 'contact', cond: { $eq: ['$$contact._id', '$quotation.attention'] } } }, 0],
                        },
                    },
                },
                { $lookup: { from: 'purchases', localField: '_id', foreignField: 'jobId', as: 'purchaseRequests' } },
                {
                    $addFields: {
                        hasPurchaseRequest: {
                            $gt: [{ $size: { $filter: { input: '$purchaseRequests', as: 'pr', cond: { $eq: ['$$pr.isDeleted', false] } } } }, 0],
                        },
                    },
                },
                { $lookup: {
                    from: ProformaInvoice.collection.name,
                    let: { jobId: '$_id' },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$job', '$$jobId'] }, isDeleted: { $ne: true }, status: { $in: ['Received', 'Completed'] } } },
                        { $limit: 1 },
                        { $project: { _id: 1 } },
                    ],
                    as: 'paidPi',
                } },
                { $addFields: { advancePaid: { $gt: [{ $size: '$paidPi' }, 0] } } },
                { $project: { paidPi: 0, purchaseRequests: 0, costSupplierDetails: 0, salesPersonName: 0, departmentName: 0, procurementName: 0 } },
            ]),
            jobModel.aggregate([
                ...baseStages,
                { $group: { _id: null, total: { $sum: 1 }, totalLpo: { $sum: { $ifNull: ['$lpoValue', 0] } } } },
            ]),
            statusCounts,
        ]);

        if (!lean) await attachJourneyStatus(jobData as any[]);
        const statusTotals: Record<string, number> = {};
        (statusRows as { _id: string; count: number; duplicates?: number }[]).forEach((r) => { statusTotals[r._id] = r.count - (r.duplicates ?? 0); });
        const duplicate = (statusRows as { duplicates?: number }[]).reduce((t, r) => t + (r.duplicates ?? 0), 0);
        const viewCounts = { ...statusTotals, all: Object.values(statusTotals).reduce((a, b) => a + b, 0) + duplicate, duplicate };
        return res.status(200).json({ total: jobTotal[0]?.total ?? 0, totalLpo: jobTotal[0]?.totalLpo ?? 0, job: jobData, statusTotals, viewCounts });
    } catch (error) {
        console.log(error)
        next(error);
    }
};

export const totalJob = async (req: Request, res: Response, next: NextFunction) => {
    try {
        let { access, userId, allocateStatus } = req.query as any;
        access = await resolveViewAccess(access, userId);

        let accessFilter = {};

        let reportedToUserIds = await getAllReportedEmployees(userId);

        switch (access) {
            case 'created':
                if (userId) accessFilter = { 'salesPersonDetails._id': new ObjectId(userId) };
                break;
            case 'reported':
                if (userId) accessFilter = { 'salesPersonDetails._id': { $in: reportedToUserIds } };
                break;
            case 'createdAndReported':
                if (!userId) break;
                reportedToUserIds.push(new ObjectId(userId));
                accessFilter = { 'salesPersonDetails._id': { $in: reportedToUserIds } };
                break;
            case 'allocated':
                if (userId) accessFilter = { 'procurementPerson._id': new ObjectId(userId as string) };
                break;

            default:
                break;
        }

        // A job must always be visible to the employee it's currently allocated to
        // as procurement person, regardless of their broader viewReport scope.
        if (userId && Object.keys(accessFilter).length > 0) {
            accessFilter = { $or: [accessFilter, { 'procurementPerson._id': new ObjectId(userId as string) }] };
        }

        const jobTotal: { total: number }[] = await jobModel.aggregate([
            {
                $match: { isDeleted: { $ne: true }, allocateStatus }
            },
            {
                $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotation' }
            },
            {
                $lookup: { from: 'employees', localField: 'quotation.createdBy', foreignField: '_id', as: 'salesPersonDetails' }
            },
            {
                $lookup: { from: 'employees', localField: 'procurementPerson', foreignField: '_id', as: 'procurementPerson' }
            },
            { $unwind: { path: '$procurementPerson', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'employees', localField: 'allocatedBy', foreignField: '_id', as: 'allocatedBy' } },
            { $unwind: { path: '$allocatedBy', preserveNullAndEmptyArrays: true } },
            {
                $match: accessFilter
            },
            {
                $group: { _id: null, total: { $sum: 1 } }
            },
            {
                $project: { total: 1, _id: 0 }
            }
        ]).exec();

        if (jobTotal.length === 0) {
            jobTotal.push({ total: 0 });
        }

        if (jobTotal) return res.status(200).json(jobTotal[0])

        return res.status(502).json()
    } catch (error) {
        console.log(error)
        next(error);
    }
};




/** Statuses a user can set by hand, and the list tab each one lands the job in. Cancelled is left to "Mark as lost". */
const JOB_STATUS_TAB: Record<string, string> = {
    [jobStatus.WorkInProgress]: allocateStatus.WorkInProgress,
    [jobStatus.Delivered]: allocateStatus.WorkInProgress,
    [jobStatus.PartiallyDelivered]: allocateStatus.WorkInProgress,
    [jobStatus.PartiallyInvoiced]: allocateStatus.WorkInProgress,
    [jobStatus.Invoiced]: allocateStatus.WorkInProgress,
    [jobStatus.Completed]: allocateStatus.Completed,
    [jobStatus.OnHold]: allocateStatus.OnHold,
    // Not a job status of its own: lifts a hold and puts the job back in the Pending tab.
    [allocateStatus.Pending]: allocateStatus.Pending,
};

export const updateJobStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { status } = req.body;
        const reason = String(req.body.reason ?? '').trim();
        const { jobId } = req.params;
        if (!ObjectId.isValid(jobId)) return res.status(400).json({ success: false, message: 'Invalid job ID' });
        let targetTab = JOB_STATUS_TAB[status];
        if (!targetTab) {
            return res.status(400).json({ success: false, message: `Status must be one of: ${Object.keys(JOB_STATUS_TAB).join(', ')}` });
        }
        if (status === jobStatus.OnHold && !reason) {
            return res.status(400).json({ success: false, message: 'A reason is required to put a job on hold' });
        }

        const job = await jobModel.findOne({ _id: jobId, isDeleted: { $ne: true } });
        if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
        if (isRevokeHeld(job)) return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });
        if (job.status === jobStatus.Completed) {
            return res.status(409).json({ success: false, message: `Status can't be changed while the job is ${job.status}` });
        }
        const backToPending = status === allocateStatus.Pending;
        if (backToPending && job.allocateStatus !== allocateStatus.OnHold) {
            return res.status(409).json({ success: false, message: 'Only a job that is on hold can be moved back to Pending' });
        }
        // A job allocated while on hold goes straight to Open To Work when the hold is lifted.
        if (backToPending && job.allocateType) targetTab = allocateStatus.OpenToWork;
        if (job.status === status && job.allocateStatus === targetTab && !job.isDuplicate) {
            return res.status(200).json({ success: true, status, allocateStatus: targetTab });
        }
        // A manual status update is what lifts the Duplicate mark.
        if (job.isDuplicate) {
            await jobModel.updateOne({ _id: job._id }, { $set: { isDuplicate: false }, $unset: { duplicateReason: '', duplicateAt: '', duplicateBy: '' } });
        }
        // The job's own status stays Work In Progress when it returns from hold, as when an advance payment is confirmed.
        const newStatus = backToPending ? jobStatus.WorkInProgress : status;

        const holdType = req.body.holdType === 'advance-payment' ? 'advance-payment' : 'other';
        const holdNote = String(req.body.note ?? '').trim();
        const holdReason = holdNote ? `${reason} — ${holdNote}` : reason;
        await jobModel.updateOne({ _id: job._id }, status === jobStatus.OnHold
            ? { $set: { status, allocateStatus: targetTab, holdReason, holdType, updatedDate: new Date() } }
            : { $set: { status: newStatus, allocateStatus: targetTab, updatedDate: new Date() }, $unset: { holdReason: '', holdType: '' } });

        await logAudit(req, {
            entityType: 'job', entityId: job._id, entityLabel: job.jobId, action: 'status-changed',
            summary: `Status changed to ${status}${reason ? ` — ${status === jobStatus.OnHold ? holdReason : reason}` : ''}`,
            changes: [
                { label: 'Status', from: String(job.status), to: String(newStatus) },
                ...(job.allocateStatus !== targetTab ? [{ label: 'Allocation status', from: String(job.allocateStatus), to: targetTab }] : []),
                ...(reason ? [{ label: 'Reason', to: status === jobStatus.OnHold ? holdReason : reason }] : []),
            ],
        });
        return res.status(200).json({ success: true, status, allocateStatus: targetTab });
    } catch (error) {
        console.log(error)
        next(error)
    }
}


export const getJobSalesPerson = async (req: Request, res: Response, next: NextFunction) => {
    try {

        const customers = await jobModel.aggregate([
            {
                $match: { isDeleted: { $ne: true } }
            },
            {
                $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotaion' }
            },
            {
                $unwind: "$quotaion"
            },
            {
                $group: {
                    _id: "$quotaion.createdBy",
                    count: { $sum: 1 }
                },
            },
            {
                $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'createdBy' }
            },
            {
                $unwind: "$createdBy"
            },
            {
                $project: {
                    _id: 0,
                    createdBy: 1
                }
            },
            {
                $project: {
                    _id: "$createdBy._id",
                    fullName: { $concat: ["$createdBy.firstName", " ", "$createdBy.lastName"] }
                }
            }
        ]);
        if (customers.length > 0) {
            return res.status(200).json(customers);
        }
        return res.status(204).json()
    } catch (error) {
        console.log(error)
        next(error)
    }
}

export const deleteJob = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { dataId, employeeId } = req.body

        // Check if job exists and isn't already deleted
        if (!dataId || !ObjectId.isValid(String(dataId))) {
            return res.status(400).json({ message: 'A valid job id is required' });
        }

        const job = await jobModel.findOne({
            _id: dataId,
            isDeleted: { $ne: true },
        });

        if (!job) {
            return res.status(404).json({
                message: 'Job not found or already deleted'
            });
        }
        if (isRevokeHeld(job)) return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });

        // Purchase work hangs off the job; deleting it would orphan those records.
        const linkedPurchase = await PurchaseRequest.findOne({ jobId: job._id, isDeleted: false }).select('_id').lean();
        if (linkedPurchase) {
            return res.status(409).json({
                message: 'This job has purchase requests. Delete or cancel them first, then delete the job.'
            });
        }

        // Soft delete the job
        await jobModel.findByIdAndUpdate(dataId, {
            isDeleted: true
        });

        newTrash('Job', dataId, employeeId)
        await logAudit(req, { entityType: 'job', entityId: job._id, entityLabel: job.jobId, action: 'deleted', summary: `Job ${job.jobId} deleted` });

        return res.status(200).json({
            success: true,
            message: 'Job deleted successfully'
        });
    } catch (error) {
        next(error);
    }
}

export const getPreviousJobItemsByClient = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { clientId } = req.params;

        const jobs = await jobModel.aggregate([
            {
                $match: {
                    isDeleted: { $ne: true },
                    status: { $in: ['Work In Progress', 'Completed'] }
                }
            },
            {
                $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotation' }
            },
            { $unwind: '$quotation' },
            {
                $match: { 'quotation.client': new ObjectId(clientId) }
            },
            {
                $project: {
                    jobId: 1,
                    status: 1,
                    createdDate: 1,
                    items: { $ifNull: ['$quotation.dealData.updatedItems', []] }
                }
            },
            { $sort: { createdDate: -1 } }
        ]);

        return res.status(200).json({ jobs });
    } catch (error) {
        next(error);
    }
}

export const jobSheets = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const jobs = await jobModel.find({
            status: { $nin: ["Purchase Requested"] }
        }).select("_id jobId").sort({ createdDate: -1 });
        return res.status(200).json({ jobs: jobs })
    } catch (error) {
        next(error)
        console.error(error)
    }
}

export const jobSheetsWithCompletedPO = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const jobs = await jobModel.find({
            status: { $nin: ["Purchase Requested"] },
            isDeleted: { $ne: true }
        }).select("_id jobId").sort({ createdDate: -1 });

        if (!jobs.length) {
            return res.status(200).json({ jobs: [] });
        }

        const jobIds = jobs.map(j => j._id);

        const purchaseOrders = await PurchaseOrder.find({
            jobId: { $in: jobIds }
        }).select('jobId poStatus supplierInvoices');
        console.log(purchaseOrders);
        const jobIdToOrders = new Map<string, any[]>();
        purchaseOrders.forEach((po: any) => {
            const key = po.jobId.toString();
            if (!jobIdToOrders.has(key)) {
                jobIdToOrders.set(key, []);
            }
            jobIdToOrders.get(key)!.push(po);
        });

        console.log(jobIdToOrders);
        console.log(jobs);

        const filteredJobs = jobs.filter(job => {
            const orders = jobIdToOrders.get(job._id.toString()) || [];
            if (!orders.length) return false;

            for (const po of orders) {
                if (po.poStatus !== 'Closed') {
                    return false;
                }
            }

            return true;
        });

        console.log(filteredJobs);

        return res.status(200).json({ jobs: filteredJobs });
    } catch (error) {
        next(error);
        console.error(error);
    }
}

export const jobSheetsWithApprovedPOAndNoGRN = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const approvedPOs = await PurchaseOrder.find({
            // Goods are received only once the order is placed with the supplier.
            poStatus: 'Placed'
        }).select('_id jobId');

        if (!approvedPOs.length) {
            return res.status(200).json({ jobs: [] });
        }

        const poIds = approvedPOs.map(po => po._id);

        const grnsForPOs = await GRN.find({
            purchaseOrderId: { $in: poIds }
        }).select('purchaseOrderId');

        const poIdsWithGRN = new Set(grnsForPOs.map(g => g.purchaseOrderId.toString()));

        const jobIdSet = new Set<string>();
        approvedPOs.forEach(po => {
            if (po.jobId && !poIdsWithGRN.has(po._id.toString())) {
                jobIdSet.add(po.jobId.toString());
            }
        });

        if (!jobIdSet.size) {
            return res.status(200).json({ jobs: [] });
        }

        const jobs = await jobModel.find({
            _id: { $in: Array.from(jobIdSet) },
            isDeleted: { $ne: true }
        }).select('_id jobId').sort({ createdDate: -1 });

        return res.status(200).json({ jobs });
    } catch (error) {
        next(error);
        console.error(error);
    }
}

export const jobSheetsWithApprovedPR = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const approvedPRs = await PurchaseRequest.find({
            status: 'Approved',
            isDeleted: { $ne: true }
        }).distinct('jobId');

        if (!approvedPRs.length) {
            return res.status(200).json({ jobs: [] });
        }

        const jobs = await jobModel.find({
            _id: { $in: approvedPRs },
            isDeleted: { $ne: true }
        }).select('_id jobId').sort({ createdDate: -1 });

        return res.status(200).json({ jobs });
    } catch (error) {
        next(error);
        console.error(error);
    }
}

export const oneJobSheet = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { id } = req.params;
        const qatarUsdRate = await getUSDRated();
        const jobData = await jobModel.aggregate([
            {
                $match: { _id: new ObjectId(id), isDeleted: { $ne: true } }
            },
            {
                $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotation' }
            },
            {
                $unwind: "$quotation"
            },
            {
                $lookup: {
                    from: 'suppliers',
                    localField: 'quotation.dealData.additionalCosts.supplierId',
                    foreignField: '_id',
                    as: 'costSupplierDetails'
                }
            },
            {
                $lookup: {
                    from: 'suppliers',
                    localField: 'quotation.dealData.updatedItems.itemDetails.supplierId',
                    foreignField: '_id',
                    as: 'itemSupplierDetails'
                }
            },
            {
                $addFields: {
                    'quotation.dealData.additionalCosts': {
                        $map: {
                            input: '$quotation.dealData.additionalCosts',
                            as: 'cost',
                            in: {
                                $mergeObjects: [
                                    '$$cost',
                                    {
                                        supplierDetails: {
                                            $arrayElemAt: [
                                                {
                                                    $filter: {
                                                        input: '$costSupplierDetails',
                                                        as: 'supplier',
                                                        cond: { $eq: ['$$supplier._id', '$$cost.supplierId'] }
                                                    }
                                                },
                                                0
                                            ]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            },
            {
                $addFields: {
                    'quotation.dealData.updatedItems': {
                        $map: {
                            input: '$quotation.dealData.updatedItems',
                            as: 'item',
                            in: {
                                $mergeObjects: [
                                    '$$item',
                                    {
                                        itemDetails: {
                                            $map: {
                                                input: '$$item.itemDetails',
                                                as: 'detail',
                                                in: {
                                                    $mergeObjects: [
                                                        '$$detail',
                                                        {
                                                            supplierDetails: {
                                                                $arrayElemAt: [
                                                                    {
                                                                        $filter: {
                                                                            input: '$itemSupplierDetails',
                                                                            as: 'supplier',
                                                                            cond: { $eq: ['$$supplier._id', '$$detail.supplierId'] }
                                                                        }
                                                                    },
                                                                    0
                                                                ]
                                                            }
                                                        }
                                                    ]
                                                }
                                            }
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            },
            {
                $lookup: { from: 'customers', localField: 'quotation.client', foreignField: '_id', as: 'clientDetails' }
            },
            {
                $unwind: "$clientDetails"
            },
            {
                $sort: { createdDate: -1 }
            },
            {
                $lookup: { from: 'departments', localField: 'quotation.department', foreignField: '_id', as: 'departmentDetails' }
            },
            {
                $lookup: { from: 'employees', localField: 'quotation.createdBy', foreignField: '_id', as: 'salesPersonDetails' }
            },
            // The employee record goes to the browser; keep the password hash out.
            { $project: { 'salesPersonDetails.password': 0 } },
            {
                $addFields: {
                    attention: {
                        $arrayElemAt: [
                            {
                                $filter: {
                                    input: '$clientDetails.contactDetails',
                                    as: 'contact',
                                    cond: { $eq: ['$$contact._id', '$quotation.attention'] }
                                }
                            },
                            0
                        ]
                    },
                    lpoValue: {
                        $let: {
                            vars: {
                                baseLpoValue: {
                                    $sum: {
                                        $cond: [
                                            { $eq: [{ $ifNull: ['$quotation.dealData.currency', '$quotation.currency'] }, 'USD'] },
                                            {
                                                $multiply: [
                                                    calculateDiscountPricePipe('$quotation.dealData.updatedItems', '$quotation.dealData.totalDiscount'),
                                                    { $ifNull: [{ $ifNull: ['$quotation.dealData.exchangeRate', '$quotation.exchangeRate'] }, qatarUsdRate] }
                                                ]
                                            },
                                            calculateDiscountPricePipe('$quotation.dealData.updatedItems', '$quotation.dealData.totalDiscount')
                                        ]
                                    }
                                }
                            },
                            in: {
                                $reduce: {
                                    input: '$quotation.dealData.additionalCosts',
                                    initialValue: { $subtract: ['$$baseLpoValue', { $ifNull: ['$quotation.dealData.totalDiscount', 0] }] },
                                    in: {
                                        $cond: [
                                            { $eq: ['$$this.type', 'Customer Discount'] },
                                            { $subtract: ['$$value', '$$this.value'] },
                                            '$$value'
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }

            }
        ]);
        return res.status(200).json(jobData)
    } catch (error) {
        next(error)
    }
}

export const updateAllocateType = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { id } = req.body;
        const productDistribution = req.body.productDistribution === true;
        const projectInstallation = req.body.projectInstallation === true;
        const amc = req.body.amc === true;

        if (!id) {
            return res.status(400).json({ success: false, message: 'Job id is required' });
        }
        if (!productDistribution && !projectInstallation && !amc) {
            return res.status(400).json({ success: false, message: 'Select at least one of Product distribution, Project installation or AMC' });
        }
        if (!ObjectId.isValid(String(id))) {
            return res.status(400).json({ success: false, message: 'Invalid job id' });
        }

        // Product distribution hands the purchase work to one buyer, picked at allocation.
        let buyer: any = null;
        if (productDistribution) {
            const buyerId = String(req.body.procurementPersonId ?? '');
            if (!buyerId || !ObjectId.isValid(buyerId)) {
                return res.status(400).json({ success: false, message: 'Select the person who will handle the purchase' });
            }
            buyer = await findPurchaseBuyer(buyerId);
            if (!buyer) {
                return res.status(400).json({ success: false, message: 'Selected person cannot be assigned purchases' });
            }
        }

        // Product distribution carries the date the supply is due.
        let deadline: Date | null = null;
        if (productDistribution) {
            deadline = req.body.deadline ? new Date(req.body.deadline) : null;
            if (!deadline || isNaN(deadline.getTime())) {
                return res.status(400).json({ success: false, message: 'Select the deadline for product distribution' });
            }
        }

        const currentJob = await jobModel.findOne({ _id: id, isDeleted: { $ne: true } });
        if (!currentJob) {
            return res.status(404).json({ success: false, message: 'Job not found' });
        }

        // Allocation moves a job forward (Pending -> Open To Work); it must never pull a started or finished job back.
        // A job on hold can be allocated too: the scope is recorded and the hold stays until it is lifted.
        if (isRevokeHeld(currentJob)) {
            return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });
        }
        const wasOnHold = currentJob.allocateStatus === allocateStatus.OnHold;
        if (!wasOnHold && currentJob.allocateStatus !== allocateStatus.Pending && currentJob.allocateStatus !== allocateStatus.OpenToWork) {
            return res.status(409).json({
                success: false,
                message: `Job is already ${currentJob.allocateStatus}; it can no longer be allocated`
            });
        }

        // Downstream screens still key on the legacy type, so derive it from the two scopes.
        // AMC on its own keeps the AMC type; combined with the others, the supply/installation mix decides.
        const derivedType = productDistribution && projectInstallation ? allocateType.ProjectWithSupply
            : productDistribution ? allocateType.SupplyOnly
            : projectInstallation ? allocateType.ProjectsWithOutSupply
            : allocateType.AMC;
        const scopeLabel = [productDistribution && 'Product distribution', projectInstallation && 'Project installation', amc && 'AMC'].filter(Boolean).join(' + ');

        const allocator = await getEmployeeData(req.user);
        const updateJob = await jobModel.findByIdAndUpdate(
            { _id: id },
            {
                ...(allocator ? { allocatedBy: allocator._id } : {}), allocatedAt: new Date(),
                allocateType: derivedType, productDistribution, projectInstallation, amc, allocateStatus: wasOnHold ? allocateStatus.OnHold : allocateStatus.OpenToWork, updatedDate: new Date(),
                ...(buyer ? { procurementPerson: buyer._id } : {}),
                ...(deadline ? { deadline } : {}),
            },
            { new: true }
        );
        if (!updateJob) {
            return res.status(404).json({ success: false, message: 'Job not found' });
        }

        await logAudit(req, {
            entityType: 'job', entityId: updateJob._id, entityLabel: updateJob.jobId, action: 'allocated',
            summary: `Allocated: ${scopeLabel}`,
            changes: [
                { label: 'Scope', from: currentJob.allocateType || '—', to: scopeLabel },
                ...(wasOnHold ? [] : [{ label: 'Allocation status', from: String(currentJob.allocateStatus), to: allocateStatus.OpenToWork }]),
            ],
        });

        // Hand off to purchase: the job waits on the buyer's New tab until they create its PR.
        if (buyer) {
            const actor = allocator;
            const buyerId = buyer._id.toString();
            void createNotificationWithPrivileges(
                {
                    type: 'PurchaseRequestAllocated',
                    referenceModel: 'Job',
                    title: 'Job allocated to you for purchase',
                    message: `Job ${updateJob.jobId} has been allocated to you. Create its purchase request.`,
                    sentBy: actor?._id?.toString(),
                    referenceId: updateJob._id,
                },
                {
                    privilegeKey: 'purchase',
                    checkFunction: (_privileges, employeeId) => employeeId === buyerId,
                },
                req.app.get('io') as Server
            ).catch((err) => console.error('Job allocation notification failed:', err));
        }

        res.status(200).json({ success: true, message: 'Job allocated successfully', data: updateJob });
    } catch (error) {
        next(error);
    }
};

/** Flags a job as a duplicate. Only the flag changes; a manual status update clears it. */
export const markJobDuplicate = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { jobId } = req.params;
        const reason = String(req.body.reason ?? '').trim();
        if (!ObjectId.isValid(jobId)) return res.status(400).json({ success: false, message: 'Invalid job ID' });
        if (!reason) return res.status(400).json({ success: false, message: 'A reason is required to mark a job duplicate' });
        const job = await jobModel.findOne({ _id: jobId, isDeleted: { $ne: true } });
        if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
        if (isRevokeHeld(job)) return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });
        if (job.isDuplicate) return res.status(409).json({ success: false, message: 'Job is already marked duplicate' });

        const actor = await getEmployeeData(req.user);
        const now = new Date();
        await jobModel.updateOne({ _id: job._id }, { $set: { isDuplicate: true, duplicateReason: reason, duplicateAt: now, duplicateBy: actor?._id, updatedDate: now } });
        await logAudit(req, {
            entityType: 'job', entityId: job._id, entityLabel: job.jobId, action: 'status-changed',
            summary: `Marked as duplicate — ${reason}`,
            changes: [{ label: 'Status', from: String(job.status), to: 'Duplicate' }, { label: 'Reason', to: reason }],
        });
        return res.status(200).json({ success: true, message: 'Job marked as duplicate' });
    } catch (error) {
        console.log(error)
        next(error)
    }
}

export const markJobLost = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { id } = req.body;
        const reason = String(req.body.reason ?? '').trim();
        if (!id || !ObjectId.isValid(String(id))) {
            return res.status(400).json({ success: false, message: 'Invalid job id' });
        }
        if (!reason) {
            return res.status(400).json({ success: false, message: 'A reason is required to mark a job lost' });
        }
        const job = await jobModel.findOne({ _id: id, isDeleted: { $ne: true } });
        if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
        if (isRevokeHeld(job)) return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });
        if (job.allocateStatus === allocateStatus.Lost) {
            return res.status(409).json({ success: false, message: 'Job is already marked lost' });
        }
        if (job.allocateStatus === allocateStatus.Completed) {
            return res.status(409).json({ success: false, message: 'A completed job cannot be marked lost' });
        }

        // Once goods are ordered from a supplier, delivered, or billed, Lost can't undo that cleanly — block it.
        const [placedPos, deliveredDns, billedInvoices] = await Promise.all([
            PurchaseOrder.countDocuments({ jobId: job._id, poStatus: { $in: ['Placed', 'Closed'] } }),
            DeliveryNote.countDocuments({ jobId: job._id, status: { $in: ['Dispatched', 'Delivered', 'Partially Rejected'] } }),
            Invoice.countDocuments({ jobId: job._id, $or: [{ status: 'Submitted' }, { paymentStatus: { $in: ['Paid', 'Partially paid', 'Advance received'] } }] }),
        ]);
        const blockers = [
            placedPos && `${placedPos} placed purchase order(s)`,
            deliveredDns && `${deliveredDns} dispatched/delivered delivery note(s)`,
            billedInvoices && `${billedInvoices} submitted or paid invoice(s)`,
        ].filter(Boolean);
        if (blockers.length) {
            return res.status(409).json({ success: false, message: `Job can't be marked lost — it has ${blockers.join(', ')}. Cancel or settle these first.` });
        }

        const actor = await getEmployeeData(req.user);
        const now = new Date();
        const previous = String(job.allocateStatus);
        const updated = await jobModel.findByIdAndUpdate(id, {
            $set: { allocateStatus: allocateStatus.Lost, status: jobStatus.Cancelled, lostReason: reason, lostAt: now, lostBy: actor?._id, updatedDate: now },
            $unset: { holdReason: '', holdType: '' },
        }, { new: true });
        if (!updated) return res.status(404).json({ success: false, message: 'Job not found' });

        // Up the chain: quotation, then the enquiry it came from.
        const quote = await quotationModel.findById(job.quoteId);
        let enquiryLabel = '';
        if (quote) {
            await quotationModel.updateOne({ _id: quote._id }, {
                $set: {
                    status: quoteStatus.Lost, lostReason: reason, lostAt: now, lostBy: actor?._id,
                    customerDecision: { decision: 'rejected', decidedAt: now, decidedBy: actor?._id, reason },
                },
                $push: { editHistory: { editedBy: actor?._id, editedAt: now, action: 'StatusChanged', fromStatus: quote.status, toStatus: quoteStatus.Lost, reason: `Job ${job.jobId} marked lost — ${reason}` } },
            });
            await releaseQuoteStockHolds(quote._id, `Job ${job.jobId} marked lost`, actor?._id);
            if (quote.enqId) {
                const enquiry = await enquiryModel.findByIdAndUpdate(quote.enqId, { $set: { status: 'lost', lostReason: reason } }, { new: true });
                if (enquiry) {
                    enquiryLabel = String(enquiry.enquiryId);
                    await cancelOpenFollowUp(enquiry._id, 'Job lost');
                    await logEnquiryAudit(req, enquiry._id, 'status-changed', `Marked lost — job ${job.jobId} was lost`, [{ label: 'Status', from: String(enquiry.status), to: 'lost' }, { label: 'Lost reason', to: reason }]);
                }
            }
        }

        // The job's stock goes back: its reservation is released, and a delivery note posted but not yet
        // completed (Ready to Deliver) returns what it took out.
        await releaseStock({ job: job._id }, `Job ${job.jobId} marked lost`, actor?._id);
        const postedDns = await DeliveryNote.find({ jobId: job._id, status: 'Ready to Deliver' }).select('_id dnNo').lean();
        for (const dn of postedDns) {
            await reverseByReference('DeliveryNote', dn._id, actor?._id, `Job ${job.jobId} marked lost`);
        }

        // Down the chain: only documents that are still open.
        // A cancelled PR's RFQs stop too, so suppliers aren't chased for a purchase that won't happen.
        const openPrIds = (await PurchaseRequest.find({ jobId: job._id, status: { $in: [PurchaseRequestStatus.New, PurchaseRequestStatus.InProgress, PurchaseRequestStatus.Pending, PurchaseRequestStatus.Approved] } }).select('_id').lean()).map((p) => p._id);
        const rfqs = openPrIds.length
            ? await Rfq.updateMany(
                { purchaseRequestId: { $in: openPrIds }, status: { $in: [RfqStatus.Draft, RfqStatus.Open, RfqStatus.Quoted] }, isDeleted: { $ne: true } },
                { $set: { status: RfqStatus.Cancelled, stage: RfqStage.Cancelled, cancelReason: `Job ${job.jobId} marked lost` } })
            : { modifiedCount: 0 };
        const [prs, pos, dns, invoices] = await Promise.all([
            PurchaseRequest.updateMany({ jobId: job._id, status: { $in: [PurchaseRequestStatus.New, PurchaseRequestStatus.InProgress, PurchaseRequestStatus.Pending, PurchaseRequestStatus.Approved] } }, { $set: { status: PurchaseRequestStatus.OnHoldCancelled } }),
            PurchaseOrder.updateMany({ jobId: job._id, poStatus: { $in: ['Draft', 'Pending for Approval', 'Approved'] } }, { $set: { poStatus: 'Rejected' } }),
            DeliveryNote.updateMany({ jobId: job._id, status: { $in: ['Draft', 'Ready to Deliver'] } }, { $set: { status: 'Cancelled' } }),
            Invoice.updateMany({ jobId: job._id, status: { $in: ['Pending to submit', 'PI Submitted', 'Partial invoicing', 'Hold'] } }, { $set: { status: 'Cancelled' } }),
        ]);
        const cascade = [
            { label: 'Purchase requests cancelled', count: prs.modifiedCount },
            { label: 'RFQs cancelled', count: rfqs.modifiedCount },
            { label: 'Purchase orders rejected', count: pos.modifiedCount },
            { label: 'Delivery notes cancelled', count: dns.modifiedCount },
            { label: 'Invoices cancelled', count: invoices.modifiedCount },
        ].filter((c) => c.count > 0).map((c) => ({ label: c.label, to: String(c.count) }));

        await logAudit(req, {
            entityType: 'job', entityId: updated._id, entityLabel: updated.jobId, action: 'lost', summary: 'Job marked lost',
            changes: [{ label: 'Allocation status', from: previous, to: allocateStatus.Lost }, { label: 'Lost reason', to: reason }, ...cascade],
        });
        res.status(200).json({ success: true, message: `Job marked lost${enquiryLabel ? ` — enquiry ${enquiryLabel} updated` : ''}`, data: updated });
    } catch (error) {
        next(error);
    }
};

export const transferProcurementPerson = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { jobId, procurementPersonId } = req.body;
        // Reallocation can also change the job scope (same three choices as Allocate); omit all three to change the buyer only.
        const scopeGiven = ['productDistribution', 'projectInstallation', 'amc'].some((k) => typeof req.body[k] === 'boolean');
        const productDistribution = req.body.productDistribution === true;
        const projectInstallation = req.body.projectInstallation === true;
        const amc = req.body.amc === true;

        const tokenData = req.user;
        const employee = await getEmployeeData(tokenData);
        if (!employee) {
            return res.status(401).json({
                success: false,
                message: "Employee not found",
            });
        }

        const privileges = employee.category?.privileges;
        const isSuperAdmin = /^superadmin$/i.test(String((employee.category as any)?.role ?? ''));
        if (!isSuperAdmin && !privileges?.jobSheet?.transferProcurementPerson) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to transfer procurement person",
            });
        }

        // Validate required fields
        if (!jobId) {
            return res.status(400).json({ success: false, message: 'Job ID is required' });
        }
        if (scopeGiven && !productDistribution && !projectInstallation && !amc) {
            return res.status(400).json({ success: false, message: 'Select at least one of Product distribution, Project installation or AMC' });
        }
        // A buyer is needed unless the new scope has no product distribution.
        const needsBuyer = !scopeGiven || productDistribution;
        if (needsBuyer && !procurementPersonId) {
            return res.status(400).json({ success: false, message: 'Job ID and procurement person ID are required' });
        }

        const existingJob = await jobModel.findById(jobId);
        if (!existingJob) {
            return res.status(404).json({
                success: false,
                message: 'Job not found'
            });
        }

        if (needsBuyer && !ObjectId.isValid(String(procurementPersonId))) {
            return res.status(400).json({ success: false, message: 'Invalid employee id' });
        }
        if (existingJob.isDeleted) {
            return res.status(404).json({ success: false, message: 'Job not found' });
        }
        if (isRevokeHeld(existingJob)) {
            return res.status(409).json({ success: false, message: REVOKE_HOLD_MESSAGE });
        }
        // Saving the first PR moves the job to Work In Progress; the PR status below decides if reassignment is still allowed.
        if (![allocateStatus.Pending, allocateStatus.OpenToWork, allocateStatus.WorkInProgress, allocateStatus.OnHold].includes(existingJob.allocateStatus as allocateStatus)) {
            return res.status(409).json({ success: false, message: 'Procurement can only be reallocated while the job is Pending, Open To Work, Work In Progress or On Hold' });
        }
        // Product distribution needs a deadline; it can be changed on reallocation too.
        let deadline: Date | null = null;
        if (scopeGiven && productDistribution) {
            deadline = req.body.deadline ? new Date(req.body.deadline) : null;
            if (!deadline || isNaN(deadline.getTime())) {
                return res.status(400).json({ success: false, message: 'Select the deadline for product distribution' });
            }
        }
        const sameDeadline = !deadline || (!!existingJob.deadline && new Date(existingJob.deadline).toISOString().slice(0, 10) === deadline.toISOString().slice(0, 10));
        const sameBuyer = !!procurementPersonId && existingJob.procurementPerson?.toString() === String(procurementPersonId);
        const sameScope = scopeGiven && !!existingJob.productDistribution === productDistribution
            && !!existingJob.projectInstallation === projectInstallation && !!existingJob.amc === amc;
        if (needsBuyer && sameBuyer && (!scopeGiven || sameScope) && sameDeadline) {
            return res.status(400).json({ success: false, message: scopeGiven ? 'Nothing to change: same scope and procurement person' : 'That employee is already the procurement person for this job' });
        }
        if (needsBuyer) {
            const newPerson = await findPurchaseBuyer(String(procurementPersonId));
            if (!newPerson) {
                return res.status(400).json({ success: false, message: 'Selected employee cannot be assigned purchase work' });
            }
        }

        // Reassignment is allowed only while the job's PRs are New or In Progress, before anything goes for approval.
        const lockedPurchaseRequest = await PurchaseRequest.findOne({
            jobId: existingJob._id,
            isDeleted: false,
            status: { $nin: [PurchaseRequestStatus.New, PurchaseRequestStatus.InProgress] }
        });
        if (lockedPurchaseRequest) {
            return res.status(400).json({
                success: false,
                message: `Cannot reassign procurement person: purchase request ${lockedPurchaseRequest.purchaseNo} is already ${lockedPurchaseRequest.status}`
            });
        }

        // Handing distribution to a different buyer restarts the job at Pending; their open PRs carry over below. A hold stays.
        const buyerChanged = needsBuyer && existingJob.procurementPerson?.toString() !== String(procurementPersonId);
        const distribution = scopeGiven ? productDistribution : !!existingJob.productDistribution;
        const resetToPending = buyerChanged && distribution && existingJob.allocateStatus !== allocateStatus.OnHold;
        const updateJob = await jobModel.findByIdAndUpdate(
            { _id: jobId },
            {
                ...(needsBuyer ? { procurementPerson: procurementPersonId } : {}),
                ...(resetToPending ? { allocateStatus: allocateStatus.Pending } : {}),
                ...(scopeGiven ? {
                    productDistribution, projectInstallation, amc,
                    allocateType: productDistribution && projectInstallation ? allocateType.ProjectWithSupply
                        : productDistribution ? allocateType.SupplyOnly
                        : projectInstallation ? allocateType.ProjectsWithOutSupply
                        : allocateType.AMC,
                } : {}),
                ...(deadline ? { deadline } : {}),
                allocatedBy: employee._id, allocatedAt: new Date(),
                updatedDate: new Date()
            },
            {
                new: true,
            }
        );

        if (!updateJob) {
            return res.status(404).json({
                success: false,
                message: 'Job not found'
            });
        }

        // Open PRs follow the job to the new assignee.
        if (needsBuyer) {
            await PurchaseRequest.updateMany(
                { jobId: existingJob._id, isDeleted: false, status: { $in: [PurchaseRequestStatus.New, PurchaseRequestStatus.InProgress] } },
                { $set: { procurementPerson: procurementPersonId, allocatedBy: employee._id, allocatedAt: new Date() } }
            );
        }

        const newProcurementId = needsBuyer ? procurementPersonId.toString() : (existingJob.procurementPerson?.toString() ?? '');
        const previousProcurementId = existingJob.procurementPerson?.toString();
        const scopeLabel = [productDistribution && 'Product distribution', projectInstallation && 'Project installation', amc && 'AMC'].filter(Boolean).join(' + ');
        await logAudit(req, {
            entityType: 'job', entityId: updateJob._id, entityLabel: updateJob.jobId, action: 'procurement-transferred',
            summary: scopeGiven ? `Reallocated: ${scopeLabel}` : 'Procurement person transferred',
            changes: [
                ...(scopeGiven ? [{ label: 'Scope', from: existingJob.allocateType || '—', to: scopeLabel }] : []),
                ...(resetToPending && existingJob.allocateStatus !== allocateStatus.Pending ? [{ label: 'Allocation status', from: existingJob.allocateStatus, to: allocateStatus.Pending }] : []),
                ...(needsBuyer ? [{ label: 'Procurement person', from: await employeeLabel(previousProcurementId), to: await employeeLabel(newProcurementId) }] : []),
            ],
        });
        if (needsBuyer && newProcurementId !== previousProcurementId) {
            const socket = req.app.get('io') as Server;
            void createNotificationWithPrivileges(
                {
                    type: 'ProcurementTransferred',
                    referenceModel: 'Job',
                    title: 'Purchase / procurement transferred to you',
                    message: `Job ${updateJob.jobId}: procurement and related purchase work has been transferred to you.`,
                    sentBy: employee._id?.toString(),
                    referenceId: updateJob._id,
                    additionalData: { jobId: updateJob._id.toString() },
                },
                {
                    privilegeKey: 'purchase',
                    checkFunction: (privileges, employeeId) => {
                        return (
                            employeeId === newProcurementId &&
                            privileges.purchase?.viewReport !== 'none'
                        );
                    },
                },
                socket
            ).catch((err) => console.error("Procurement transfer notification failed:", err));
        }

        res.status(200).json({
            success: true,
            message: scopeGiven ? 'Job reallocated successfully' : 'Procurement person transferred successfully',
            data: updateJob
        });

    } catch (error) {
        next(error);
    }
};


export const getDropdownListForTechnical = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const availableJobs = await jobModel.aggregate([
            {
                $match: {
                    isDeleted: { $ne: true },
                    allocateType: { $ne: allocateType.SupplyOnly }
                }
            },
            {
                $lookup: {
                    from: 'quotations',
                    localField: 'quoteId',
                    foreignField: '_id',
                    as: 'quotation'
                }
            },
            {
                $unwind: "$quotation"
            },
            {
                $lookup: {
                    from: 'employees',
                    localField: 'quotation.createdBy',
                    foreignField: '_id',
                    as: 'salesPerson'
                }
            },
            {
                $unwind: "$salesPerson"
            },
            {
                $lookup: {
                    from: 'technicals',
                    localField: '_id',
                    foreignField: 'jobId',
                    as: 'technicalEntry'
                }
            },
            {
                $match: {
                    technicalEntry: { $size: 0 }
                }
            },
            {
                $project: {
                    _id: 1,
                    jobId: 1,
                    salesPersonName: {
                        $concat: ["$salesPerson.firstName", " ", "$salesPerson.lastName"]
                    }
                }
            },
            {
                $sort: { jobId: 1 }
            }
        ]);

        if (availableJobs.length > 0) {
            return res.status(200).json({
                success: true,
                data: availableJobs
            });
        } else {
            return res.status(204).json({
                success: true,
                message: 'No available jobs found for technical project creation',
                data: []
            });
        }
    } catch (error) {
        console.log(error);
        next(error);
    }
}

const OPEN_TO_WORK_GRID_FIELDS: GridFieldMap = {
    jobId: { path: 'jobId' },
    customer: { path: 'clientDetails.companyName' },
    description: { path: 'quotation.subject' },
    salesPerson: { path: 'salesPersonName' },
    department: { path: 'departmentName' },
    quotation: { path: 'quotation.quoteId' },
    dealSheet: { path: 'quotation.dealData.dealId' },
    allocateType: { path: 'allocateType' },
};

export const getUnassignedProjectAndAMCJobs = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { jobId, companyName, subject, salesPersonDetails, departmentDetails, quoteId, dealId, search, filters, sortKey, sortDir, page = 1, row = 10 } = req.body;
        const allocateTypeFilter = req.body.allocateType
        const searchRegex = { $regex: String(search ?? '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
        
        const tokenData = req.user;
        const employee = await getEmployeeData(tokenData);
        if (!employee) {
            return res.status(401).json({
                success: false,
                message: "Employee not found",
            });
        }

        const privileges = employee.category?.privileges;
        if (!privileges?.technical?.canViewOpenToWorkAndAssign) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to view open to work jobs",
            });
        }
        
        let matchFilters: any = {
            isDeleted: { $ne: true }
        };

        if (jobId) {
            matchFilters.jobId = { $regex: jobId, $options: 'i' };
        }

        if (allocateTypeFilter) {
            matchFilters.allocateType = allocateTypeFilter;
        }

        const technicalJobIds = await technicalModel.distinct('jobId');
        const pipeline: any[] = [
            {
                $match: {
                    isDeleted: { $ne: true },
                    // Listed by project scope and project assignment (none yet), not by the shared job allocate status.
                    // Scope flags first: product distribution + AMC derives as Supply Only, so the legacy type alone misses it.
                    $or: [
                        { projectInstallation: true },
                        { amc: true },
                        { allocateType: { $in: [allocateType.ProjectWithSupply, allocateType.ProjectsWithOutSupply, allocateType.AMC] } },
                    ],
                    // Closed (Completed / Lost) and duplicate jobs never need a project.
                    allocateStatus: { $nin: [allocateStatus.Completed, allocateStatus.Lost] },
                    isDuplicate: { $ne: true },
                    _id: { $nin: technicalJobIds }
                }
            },
            {
                $lookup: { from: 'quotations', localField: 'quoteId', foreignField: '_id', as: 'quotation' }
            },
            
            {
                $unwind: '$quotation'
            },
            {
                $lookup: { from: 'customers', localField: 'quotation.client', foreignField: '_id', as: 'clientDetails' }
            },
            {
                $unwind: '$clientDetails'
            },
            {
                $lookup: { from: 'departments', localField: 'quotation.department', foreignField: '_id', as: 'departmentDetails' }
            },
            {
                $lookup: { from: 'employees', localField: 'quotation.createdBy', foreignField: '_id', as: 'salesPersonDetails' }
            },
            // The employee record goes to the browser; keep the password hash out.
            { $project: { 'salesPersonDetails.password': 0 } },
            {
                $addFields: {
                    attention: {
                        $arrayElemAt: [
                            {
                                $filter: {
                                    input: '$clientDetails.contactDetails',
                                    as: 'contact',
                                    cond: { $eq: ['$$contact._id', '$quotation.attention'] }
                                }
                            },
                            0
                        ]
                    }
                }
            },
            {
                $addFields: {
                    salesPersonName: {
                        $trim: { input: { $concat: [{ $ifNull: [{ $arrayElemAt: ['$salesPersonDetails.firstName', 0] }, ''] }, ' ', { $ifNull: [{ $arrayElemAt: ['$salesPersonDetails.lastName', 0] }, ''] }] } }
                    },
                    departmentName: { $arrayElemAt: ['$departmentDetails.departmentName', 0] }
                }
            },
            {
                $match: {
                    ...matchFilters,
                    ...(companyName && { 'clientDetails.companyName': { $regex: companyName, $options: 'i' } }),
                    ...(subject && { 'quotation.subject': { $regex: subject, $options: 'i' } }),
                    ...(salesPersonDetails && { 'salesPersonDetails._id': new ObjectId(salesPersonDetails) }),
                    ...(departmentDetails && { 'departmentDetails._id': new ObjectId(departmentDetails) }),
                    ...(quoteId && { 'quotation.quoteId': { $regex: quoteId, $options: 'i' } }),
                    ...(dealId && { 'quotation.dealData.dealId': { $regex: dealId, $options: 'i' } }),
                    ...(typeof search === 'string' && search.trim() && {
                        $or: [
                            { jobId: searchRegex },
                            { 'clientDetails.companyName': searchRegex },
                            { 'quotation.subject': searchRegex },
                            { 'quotation.quoteId': searchRegex }
                        ]
                    })
                }
            }
        ];

        const gridMatch = buildGridFilterMatch(filters, OPEN_TO_WORK_GRID_FIELDS);
        if (gridMatch) pipeline.push({ $match: gridMatch });

        const countPipeline = [...pipeline];
        countPipeline.push({ $count: "total" });

        pipeline.push({ $sort: buildGridSort(sortKey, sortDir, OPEN_TO_WORK_GRID_FIELDS, { updatedDate: -1 }) });

        const totalResult = await jobModel.aggregate(countPipeline);
        const total = totalResult.length > 0 ? totalResult[0].total : 0;

        pipeline.push({
            $skip: (page - 1) * row
        });
        pipeline.push({
            $limit: row
        });

        const jobs = await jobModel.aggregate(pipeline);

        if (jobs.length > 0) {
            return res.status(200).json({ success: true, data: jobs, total: total, message: 'Jobs fetched successfully' });
        } else {
            return res.status(200).json({ success: true, message: 'No available jobs found', data: [], total: 0 });
        }
    } catch (error) {
        next(error);
    }
}

export const checkAndUpdateJobCompletionStatus = async (jobId: string) => {
    try {
        if (!jobId || !ObjectId.isValid(jobId)) {
            return;
        }

        const job = await jobModel.findById(jobId);
        if (!job || job.isDeleted) {
            return;
        }

        if (job.allocateStatus === allocateStatus.Completed || job.allocateStatus === allocateStatus.Lost || job.allocateStatus === allocateStatus.OnHold) {
            return;
        }

        const jobObjectId = new ObjectId(jobId);
        const [purchaseRequests, assignments, projects] = await Promise.all([
            // Rejected, revoked and on-hold-cancelled requests are dead: they never get a PO, so they don't block completion.
            PurchaseRequest.find({ jobId: jobObjectId, isDeleted: { $ne: true }, status: { $nin: ['Rejected', 'Revoked', 'OnHoldCancelled'] } }),
            technicalModel.find({ jobId: jobObjectId }).select('_id status').lean(),
            projectModel.find({ jobId: jobObjectId }).select('technical status').lean(),
        ]);

        // Supply side: every PO closed with a supplier invoice, and goods delivered to the customer.
        const hasSupply = purchaseRequests.length > 0;
        if (hasSupply) {
            const purchaseOrders = await PurchaseOrder.find({ purchaseId: { $in: purchaseRequests.map(pr => pr._id) } });
            if (purchaseOrders.length === 0) return;
            const posDone = purchaseOrders.every((po) =>
                po.poStatus === 'Closed' && Array.isArray(po.supplierInvoices) && po.supplierInvoices.length > 0);
            if (!posDone) return;
            if (!(await DeliveryNote.exists({ jobId: jobObjectId }))) return;
        }

        // Project / AMC side: every live assignment must have a project, and every project must be Completed.
        // Rejected assignments and projects don't count; a Lost project blocks completion.
        const liveProjects = (projects as any[]).filter((p) => p.status !== 'Rejected');
        const projectByAssignment = new Set(liveProjects.map((p) => String(p.technical)));
        const unstarted = (assignments as any[]).some((a) => a.status !== 'Rejected' && !projectByAssignment.has(String(a._id)));
        const hasProject = liveProjects.length > 0 || unstarted;
        if (hasProject) {
            if (unstarted) return;
            if (!liveProjects.every((p) => p.status === 'Completed')) return;
        }

        // Nothing to finish yet: neither supply nor a project has been raised.
        if (!hasSupply && !hasProject) {
            return;
        }

        await jobModel.findByIdAndUpdate(jobId, {
            $set: {
                allocateStatus: allocateStatus.Completed,
                status: jobStatus.Completed,
                updatedDate: new Date()
            }
        });
        // Anything still reserved for a finished job is free again.
        await releaseStock({ job: job._id }, `Job ${job.jobId} completed`);
        await logAudit(undefined, { entityType: 'job', entityId: job._id, entityLabel: job.jobId, action: 'completed', summary: `Job completed automatically — ${[hasSupply && 'all purchase orders closed, invoiced and delivered', hasProject && 'all projects completed'].filter(Boolean).join('; ')}`, changes: [{ label: 'Allocation status', from: String(job.allocateStatus), to: allocateStatus.Completed }] });
    } catch (error) {
        console.error('Error checking job completion status:', error);
    }
};

export const getJobHistory = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { jobId } = req.params;

        if (!jobId || !ObjectId.isValid(jobId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid job ID",
                status: 400
            });
        }

        const job = await jobModel.findById(jobId);
        if (!job || job.isDeleted) {
            return res.status(404).json({
                success: false,
                message: "Job not found",
                status: 404
            });
        }

        const timeline: any[] = [];
        let latestPRTimestamp: Date | null = null;
        let latestPOTimestamp: Date | null = null;
        const currentStatus: any = {
            purchaseRequest: null,
            purchaseOrder: null,
            technical: null,
            deliveryNote: 0
        };
        const summary: any = {
            totalPRs: 0,
            approvedPRs: 0,
            rejectedPRs: 0,
            totalPOs: 0,
            approvedPOs: 0,
            closedPOs: 0,
            totalGRNs: 0,
            totalDNs: 0,
            hasTechnical: false
        };

        // Technical and delivery notes don't depend on the PR chain, so they load alongside it
        // instead of after it (the history used to run ~15 sequential round trips to Atlas).
        const technicalPromise = technicalModel.findOne({
            jobId: new ObjectId(jobId)
        })
        .sort({ updatedAt: -1 })
        .populate('assignedBy', 'firstName lastName')
        .populate('respondedBy', 'firstName lastName')
        .populate('assignedTo', 'firstName lastName')
        .populate('materialRequest.statusHistory.changedBy', 'firstName lastName')
        .populate('materialRequestAttachements.statusHistory.changedBy', 'firstName lastName')
        .populate('issues.closedBy', 'firstName lastName');
        const deliveryNotesPromise = DeliveryNote.find({
            jobId: new ObjectId(jobId)
        })
        .populate('createdBy', 'firstName lastName')
        .sort({ createdDate: 1 });

        const purchaseRequests = await PurchaseRequest.find({
            jobId: new ObjectId(jobId),
            isDeleted: { $ne: true }
        })
        .populate('createdBy', 'firstName lastName')
        .populate('approvalStatus.updatedBy', 'firstName lastName')
        .populate('approvalStatus.role', 'categoryName')
        .populate('rejectedReason.rejectedBy', 'firstName lastName')
        .populate('revokedHistory.revokedBy', 'firstName lastName')
        .populate('updatedBy', 'firstName lastName')
        .sort({ createdAt: 1 });

        summary.totalPRs = purchaseRequests.length;

        // One query for every PR's orders and one for every order's GRNs, grouped in memory.
        const allPurchaseOrders = purchaseRequests.length ? await PurchaseOrder.find({
            purchaseId: { $in: purchaseRequests.map((p) => p._id) }
        })
        .populate('createdBy', 'firstName lastName')
        .populate('approvedHistory.approvedBy', 'firstName lastName')
        .populate('rejectedHistory.rejectedBy', 'firstName lastName')
        .populate('supplierId', 'supplierName')
        .sort({ createdAt: 1 }) : [];
        const allGrns = allPurchaseOrders.length ? await GRN.find({
            purchaseOrderId: { $in: allPurchaseOrders.map((p) => p._id) },
            isDeleted: { $ne: true }
        })
        .populate('createdBy', 'firstName lastName')
        .sort({ createdAt: 1 }) : [];
        const posByPr = new Map<string, any[]>();
        for (const po of allPurchaseOrders) {
            const key = String(po.purchaseId);
            if (!posByPr.has(key)) posByPr.set(key, []);
            posByPr.get(key)!.push(po);
        }
        const grnsByPo = new Map<string, any[]>();
        for (const grn of allGrns) {
            const key = String(grn.purchaseOrderId);
            if (!grnsByPo.has(key)) grnsByPo.set(key, []);
            grnsByPo.get(key)!.push(grn);
        }

        for (const pr of purchaseRequests) {
            if (pr.status === 'Approved') summary.approvedPRs++;
            if (pr.status === 'Rejected') summary.rejectedPRs++;

            const prTimestamp = new Date(pr.updatedAt || pr.createdAt);
            if (!latestPRTimestamp || prTimestamp > latestPRTimestamp) {
                latestPRTimestamp = prTimestamp;
                currentStatus.purchaseRequest = pr.status;
            }

            timeline.push({
                id: `pr-created-${pr._id}`,
                timestamp: pr.createdAt,
                pipeline: 'purchaseRequest',
                eventType: 'created',
                title: `Purchase Request ${pr.purchaseNo} Created`,
                description: `Purchase Request ${pr.purchaseNo} was created`,
                performedBy: pr.createdBy ? {
                    _id: (pr.createdBy as any)._id,
                    firstName: (pr.createdBy as any).firstName,
                    lastName: (pr.createdBy as any).lastName
                } : null,
                metadata: {
                    prNo: pr.purchaseNo,
                    status: pr.status
                },
                status: 'info'
            });

            if (pr.status !== 'New' && pr.approvalStatus && pr.approvalStatus.length > 0) {
                timeline.push({
                    id: `pr-sent-approval-${pr._id}`,
                    timestamp: pr.createdAt,
                    pipeline: 'purchaseRequest',
                    eventType: 'sent_for_approval',
                    title: `Purchase Request ${pr.purchaseNo} Sent for Approval`,
                    description: `Purchase Request ${pr.purchaseNo} was sent for approval`,
                    performedBy: pr.createdBy ? {
                        _id: (pr.createdBy as any)._id,
                        firstName: (pr.createdBy as any).firstName,
                        lastName: (pr.createdBy as any).lastName
                    } : null,
                    metadata: {
                        prNo: pr.purchaseNo
                    },
                    status: 'warning'
                });
            }

            if (pr.approvalStatus && pr.approvalStatus.length > 0) {
                for (const approval of pr.approvalStatus) {
                    if (approval.status === 'approved' && approval.updatedDate) {
                        timeline.push({
                            id: `pr-approved-${pr._id}-${approval.step}`,
                            timestamp: approval.updatedDate,
                            pipeline: 'purchaseRequest',
                            eventType: 'approved',
                            title: `Purchase Request ${pr.purchaseNo} Approved at Step ${approval.step}`,
                            description: `Purchase Request ${pr.purchaseNo} was approved${approval.role ? ` by ${(approval.role as any).categoryName}` : ''}`,
                            performedBy: approval.updatedBy ? {
                                _id: (approval.updatedBy as any)._id,
                                firstName: (approval.updatedBy as any).firstName,
                                lastName: (approval.updatedBy as any).lastName
                            } : null,
                            metadata: {
                                prNo: pr.purchaseNo,
                                step: approval.step,
                                role: approval.role ? (approval.role as any).categoryName : null,
                                comment: approval.comment
                            },
                            status: 'success'
                        });
                    } else if (approval.status === 'rejected' && approval.updatedDate) {
                        timeline.push({
                            id: `pr-rejected-${pr._id}-${approval.step}`,
                            timestamp: approval.updatedDate,
                            pipeline: 'purchaseRequest',
                            eventType: 'rejected',
                            title: `Purchase Request ${pr.purchaseNo} Rejected at Step ${approval.step}`,
                            description: `Purchase Request ${pr.purchaseNo} was rejected${approval.role ? ` by ${(approval.role as any).categoryName}` : ''}`,
                            performedBy: approval.updatedBy ? {
                                _id: (approval.updatedBy as any)._id,
                                firstName: (approval.updatedBy as any).firstName,
                                lastName: (approval.updatedBy as any).lastName
                            } : null,
                            metadata: {
                                prNo: pr.purchaseNo,
                                step: approval.step,
                                role: approval.role ? (approval.role as any).categoryName : null,
                                comment: approval.comment
                            },
                            status: 'error'
                        });
                    }
                }
            }

            if (pr.rejectedReason && pr.rejectedReason.length > 0) {
                for (const rejection of pr.rejectedReason) {
                    timeline.push({
                        id: `pr-rejected-reason-${pr._id}-${rejection.rejectedAt}`,
                        timestamp: rejection.rejectedAt,
                        pipeline: 'purchaseRequest',
                        eventType: 'rejected',
                        title: `Purchase Request ${pr.purchaseNo} Rejected`,
                        description: `Purchase Request ${pr.purchaseNo} was rejected`,
                        performedBy: rejection.rejectedBy ? {
                            _id: (rejection.rejectedBy as any)._id,
                            firstName: (rejection.rejectedBy as any).firstName,
                            lastName: (rejection.rejectedBy as any).lastName
                        } : null,
                        metadata: {
                            prNo: pr.purchaseNo,
                            comment: rejection.comment
                        },
                        status: 'error'
                    });
                }
            }

            if (pr.status === 'Rejected' && pr.updatedAt && pr.updatedAt > pr.createdAt) {
                const hasResubmission = pr.approvalStatus && pr.approvalStatus.some((a: any, idx: number) => 
                    idx > 0 && a.status === 'pending' && pr.approvalStatus[idx - 1].status === 'rejected'
                );
                if (hasResubmission) {
                    timeline.push({
                        id: `pr-resubmitted-${pr._id}`,
                        timestamp: pr.updatedAt,
                        pipeline: 'purchaseRequest',
                        eventType: 'resubmitted',
                        title: `Purchase Request ${pr.purchaseNo} Resubmitted`,
                        description: `Purchase Request ${pr.purchaseNo} was resubmitted for approval`,
                        performedBy: pr.updatedBy ? {
                            _id: (pr.updatedBy as any)._id,
                            firstName: (pr.updatedBy as any).firstName,
                            lastName: (pr.updatedBy as any).lastName
                        } : null,
                        metadata: {
                            prNo: pr.purchaseNo
                        },
                        status: 'warning'
                    });
                }
            }

            if (pr.revokedHistory && pr.revokedHistory.length > 0) {
                for (const revoked of pr.revokedHistory) {
                    timeline.push({
                        id: `pr-revoked-${pr._id}-${revoked.date}`,
                        timestamp: revoked.date,
                        pipeline: 'purchaseRequest',
                        eventType: 'revoked',
                        title: `Purchase Request ${pr.purchaseNo} Revoked`,
                        description: `Purchase Request ${pr.purchaseNo} was revoked`,
                        performedBy: revoked.revokedBy ? {
                            _id: (revoked.revokedBy as any)._id,
                            firstName: (revoked.revokedBy as any).firstName,
                            lastName: (revoked.revokedBy as any).lastName
                        } : null,
                        metadata: {
                            prNo: pr.purchaseNo,
                            reason: revoked.reason
                        },
                        status: 'error'
                    });
                }
            }

            const purchaseOrders = posByPr.get(String(pr._id)) ?? [];

            summary.totalPOs += purchaseOrders.length;

            for (const po of purchaseOrders) {
                if (po.poStatus === 'Approved' || po.poStatus === 'Placed') summary.approvedPOs++;
                if (po.poStatus === 'Closed') summary.closedPOs++;

                const poTimestamp = new Date(po.updatedAt || po.createdAt);
                if (!latestPOTimestamp || poTimestamp > latestPOTimestamp) {
                    latestPOTimestamp = poTimestamp;
                    currentStatus.purchaseOrder = po.poStatus;
                }

                timeline.push({
                    id: `po-created-${po._id}`,
                    timestamp: po.createdAt,
                    pipeline: 'purchaseOrder',
                    eventType: po.poStatus === 'Draft' ? 'drafted' : 'created',
                    title: `Purchase Order ${po.poNo} ${po.poStatus === 'Draft' ? 'Drafted' : 'Created'}`,
                    description: `Purchase Order ${po.poNo} was ${po.poStatus === 'Draft' ? 'drafted' : 'created'}${po.supplierId ? ` for ${(po.supplierId as any).supplierName}` : ''}`,
                    performedBy: po.createdBy ? {
                        _id: (po.createdBy as any)._id,
                        firstName: (po.createdBy as any).firstName,
                        lastName: (po.createdBy as any).lastName
                    } : null,
                    metadata: {
                        poNo: po.poNo,
                        status: po.poStatus,
                        supplierName: po.supplierId ? (po.supplierId as any).supplierName : null
                    },
                    status: 'info'
                });

                if (po.poStatus === 'Pending for Approval') {
                    timeline.push({
                        id: `po-sent-approval-${po._id}`,
                        timestamp: po.createdAt,
                        pipeline: 'purchaseOrder',
                        eventType: 'sent_for_approval',
                        title: `Purchase Order ${po.poNo} Sent for Approval`,
                        description: `Purchase Order ${po.poNo} was sent for approval`,
                        performedBy: po.createdBy ? {
                            _id: (po.createdBy as any)._id,
                            firstName: (po.createdBy as any).firstName,
                            lastName: (po.createdBy as any).lastName
                        } : null,
                        metadata: {
                            poNo: po.poNo
                        },
                        status: 'warning'
                    });
                }

                if (po.approvedHistory && po.approvedHistory.length > 0) {
                    for (const approval of po.approvedHistory) {
                        timeline.push({
                            id: `po-approved-${po._id}-${approval.date}`,
                            timestamp: approval.date,
                            pipeline: 'purchaseOrder',
                            eventType: 'approved',
                            title: `Purchase Order ${po.poNo} Approved`,
                            description: `Purchase Order ${po.poNo} was approved`,
                            performedBy: approval.approvedBy ? {
                                _id: (approval.approvedBy as any)._id,
                                firstName: (approval.approvedBy as any).firstName,
                                lastName: (approval.approvedBy as any).lastName
                            } : null,
                            metadata: {
                                poNo: po.poNo,
                                reason: approval.reason
                            },
                            status: 'success'
                        });
                    }
                }

                if (po.rejectedHistory && po.rejectedHistory.length > 0) {
                    for (const rejection of po.rejectedHistory) {
                        timeline.push({
                            id: `po-rejected-${po._id}-${rejection.date}`,
                            timestamp: rejection.date,
                            pipeline: 'purchaseOrder',
                            eventType: 'rejected',
                            title: `Purchase Order ${po.poNo} Rejected`,
                            description: `Purchase Order ${po.poNo} was rejected`,
                            performedBy: rejection.rejectedBy ? {
                                _id: (rejection.rejectedBy as any)._id,
                                firstName: (rejection.rejectedBy as any).firstName,
                                lastName: (rejection.rejectedBy as any).lastName
                            } : null,
                            metadata: {
                                poNo: po.poNo,
                                reason: rejection.reason
                            },
                            status: 'error'
                        });
                    }
                }

                if (po.poStatus === 'Closed') {
                    timeline.push({
                        id: `po-closed-${po._id}`,
                        timestamp: po.updatedAt || po.createdAt,
                        pipeline: 'purchaseOrder',
                        eventType: 'closed',
                        title: `Purchase Order ${po.poNo} Closed`,
                        description: `Purchase Order ${po.poNo} was closed (all items received)`,
                        performedBy: null,
                        metadata: {
                            poNo: po.poNo
                        },
                        status: 'success'
                    });
                }

                const grns = grnsByPo.get(String(po._id)) ?? [];

                summary.totalGRNs += grns.length;

                for (const grn of grns) {
                    timeline.push({
                        id: `grn-created-${grn._id}`,
                        timestamp: grn.createdAt,
                        pipeline: 'grn',
                        eventType: 'created',
                        title: `GRN ${grn.grnNo} Created for PO ${po.poNo}`,
                        description: `GRN ${grn.grnNo} was created for Purchase Order ${po.poNo}`,
                        performedBy: grn.createdBy ? {
                            _id: (grn.createdBy as any)._id,
                            firstName: (grn.createdBy as any).firstName,
                            lastName: (grn.createdBy as any).lastName
                        } : null,
                        metadata: {
                            grnNo: grn.grnNo,
                            poNo: po.poNo,
                            itemsCount: grn.items ? grn.items.length : 0
                        },
                        status: 'success'
                    });
                }
            }
        }

        const technical = await technicalPromise;

        if (technical) {
            summary.hasTechnical = true;
            currentStatus.technical = technical.status;

            timeline.push({
                id: `technical-assigned-${technical._id}`,
                timestamp: technical.assignedAt,
                pipeline: 'technical',
                eventType: 'assigned',
                title: `Technical ${technical.projectType === 'project' ? 'Project' : 'AMC'} Assigned`,
                description: `Technical ${technical.projectType === 'project' ? 'Project' : 'AMC'} was assigned`,
                performedBy: technical.assignedBy ? {
                    _id: (technical.assignedBy as any)._id,
                    firstName: (technical.assignedBy as any).firstName,
                    lastName: (technical.assignedBy as any).lastName
                } : null,
                metadata: {
                    projectType: technical.projectType,
                    assignedTo: technical.assignedTo ? {
                        _id: (technical.assignedTo as any)._id,
                        firstName: (technical.assignedTo as any).firstName,
                        lastName: (technical.assignedTo as any).lastName
                    } : null
                },
                status: 'info'
            });

            // Project / AMC process: start, complete, reject, lost (from the project's status history).
            const kind = technical.projectType === 'amc' ? 'AMC' : 'Project';
            const person = (p: any) => p && p.firstName !== undefined ? { _id: p._id, firstName: p.firstName, lastName: p.lastName } : null;
            const project: any = await projectModel.findOne({ technical: technical._id })
                .populate('statusHistory.changedBy', 'firstName lastName').lean();
            if (project) {
                currentStatus.technical = project.status;
                const verbs: Record<string, string> = { 'In Progress': 'Started', Completed: 'Completed', Rejected: 'Rejected', Lost: 'Lost', Pending: 'Moved back to Pending' };
                const tone: Record<string, string> = { 'In Progress': 'warning', Completed: 'success', Rejected: 'error', Lost: 'error', Pending: 'info' };
                (project.statusHistory ?? []).forEach((h: any, i: number) => {
                    timeline.push({
                        id: `project-${h.status}-${project._id}-${i}`,
                        timestamp: h.changedAt,
                        pipeline: 'technical',
                        eventType: `project_${String(h.status).toLowerCase().replace(' ', '_')}`,
                        title: `${kind} ${project.projectNumber} ${verbs[h.status] ?? h.status}`,
                        description: `${kind} ${project.projectNumber} moved to ${h.status}${h.remarks ? `: ${h.remarks}` : ''}`,
                        performedBy: person(h.changedBy),
                        metadata: { projectNumber: project.projectNumber, status: h.status, remarks: h.remarks || undefined },
                        status: tone[h.status] ?? 'info'
                    });
                });
            } else if (technical.status === 'Rejected') {
                // Rejected before it was started: no project record, only the assignment.
                const t: any = technical;
                timeline.push({
                    id: `technical-rejected-${technical._id}`,
                    timestamp: t.respondedAt || t.updatedAt,
                    pipeline: 'technical',
                    eventType: 'project_rejected',
                    title: `${kind} Rejected`,
                    description: `${kind} was rejected${t.rejectReason ? `: ${t.rejectReason}` : ''}`,
                    performedBy: person(t.respondedBy),
                    metadata: { remarks: t.rejectReason || undefined },
                    status: 'error'
                });
            }

            if (technical.materialRequest && technical.materialRequest.length > 0) {
                for (const mr of technical.materialRequest) {
                    if (mr.statusHistory && mr.statusHistory.length > 0) {
                        for (const history of mr.statusHistory) {
                            timeline.push({
                                id: `mr-${history.status}-${technical._id}-${mr.itemName}`,
                                timestamp: history.changedDate,
                                pipeline: 'technical',
                                eventType: history.status === 'approved' ? 'approved' : 'rejected',
                                title: `Material Request "${mr.itemName}" ${history.status === 'approved' ? 'Approved' : 'Rejected'}`,
                                description: `Material Request "${mr.itemName}" was ${history.status}`,
                                performedBy: history.changedBy ? {
                                    _id: (history.changedBy as any)._id,
                                    firstName: (history.changedBy as any).firstName,
                                    lastName: (history.changedBy as any).lastName
                                } : null,
                                metadata: {
                                    itemName: mr.itemName,
                                    comment: history.comment
                                },
                                status: history.status === 'approved' ? 'success' : 'error'
                            });
                        }
                    }
                }
            }

            if (technical.tasks && technical.tasks.length > 0) {
                for (const task of technical.tasks) {
                    if (task.status && task.status !== 'Pending') {
                        timeline.push({
                            id: `task-${task.status}-${technical._id}-${task.taskName}`,
                            timestamp: (task as any).updatedAt || (task as any).createdAt || technical.assignedAt,
                            pipeline: 'technical',
                            eventType: task.status.toLowerCase().replace(' ', '_'),
                            title: `Task "${task.taskName}" ${task.status}`,
                            description: `Task "${task.taskName}" status changed to ${task.status}`,
                            performedBy: null,
                            metadata: {
                                taskName: task.taskName,
                                status: task.status
                            },
                            status: task.status === 'Completed' ? 'success' : task.status === 'Cancelled' ? 'error' : 'warning'
                        });
                    }
                }
            }

            if (technical.issues && technical.issues.length > 0) {
                for (const issue of technical.issues) {
                    if (issue.closedOn) {
                        timeline.push({
                            id: `issue-closed-${technical._id}-${issue.subject}`,
                            timestamp: issue.closedOn,
                            pipeline: 'technical',
                            eventType: 'closed',
                            title: `Issue "${issue.subject}" Closed`,
                            description: `Issue "${issue.subject}" was closed`,
                            performedBy: issue.closedBy ? {
                                _id: (issue.closedBy as any)._id,
                                firstName: (issue.closedBy as any).firstName,
                                lastName: (issue.closedBy as any).lastName
                            } : null,
                            metadata: {
                                subject: issue.subject,
                                comments: issue.comments
                            },
                            status: 'success'
                        });
                    }
                }
            }
        }

        const deliveryNotes = await deliveryNotesPromise;

        summary.totalDNs = deliveryNotes.length;
        currentStatus.deliveryNote = deliveryNotes.length;

        for (const dn of deliveryNotes) {
            timeline.push({
                id: `dn-created-${dn._id}`,
                timestamp: dn.createdDate,
                pipeline: 'deliveryNote',
                eventType: 'created',
                title: `Delivery Note ${dn.dnNo} Created`,
                description: `Delivery Note ${dn.dnNo} was created`,
                performedBy: dn.createdBy ? {
                    _id: (dn.createdBy as any)._id,
                    firstName: (dn.createdBy as any).firstName,
                    lastName: (dn.createdBy as any).lastName
                } : null,
                metadata: {
                    dnNo: dn.dnNo,
                    itemsCount: dn.items ? dn.items.length : 0
                },
                status: 'success'
            });
        }

        const customerInvoices = await CustomerInvoice.find({ job: new ObjectId(jobId) }).populate('createdBy', 'firstName lastName').lean();
        for (const inv of customerInvoices as any[]) {
            timeline.push({
                id: `invoice-created-${inv._id}`,
                timestamp: inv.createdAt,
                pipeline: 'invoice',
                eventType: 'created',
                title: `Invoice ${inv.invoiceNo} Created`,
                description: `Customer invoice ${inv.invoiceNo} was created${inv.dnNo ? ` against ${inv.dnNo}` : ''}`,
                performedBy: inv.createdBy ? { _id: inv.createdBy._id, firstName: inv.createdBy.firstName, lastName: inv.createdBy.lastName } : null,
                metadata: { invoiceNo: inv.invoiceNo, dnNo: inv.dnNo, amount: inv.amount, paymentMethod: inv.paymentMethod, status: inv.status },
                status: 'success'
            });
        }

        timeline.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

        return res.status(200).json({
            success: true,
            data: {
                jobId: jobId,
                currentStatus: {
                    purchaseRequest: currentStatus.purchaseRequest,
                    purchaseOrder: currentStatus.purchaseOrder,
                    technical: currentStatus.technical,
                    deliveryNote: currentStatus.deliveryNote
                },
                timeline: timeline,
                summary: summary
            }
        });
    } catch (error) {
        console.error('Error fetching job history:', error);
        next(error);
    }
};

/** Per-stage line rows (PR, PO, GRN, DN) for the job sheet view's side panel. */
/**
 * Whether the caller may see one group of job-view document tabs.
 * Same rules as requireUnlessDenied: superadmin always, admin needs an explicit true, others are allowed unless set to false.
 * A flag left unset falls back to the older jobSheet.viewOtherModules switch.
 */
const canSeeJobTabs = (employee: any, flag: 'viewPurchaseTabs' | 'viewSalesTabs'): boolean => {
    const role = employee?.category?.role;
    if (/^superadmin$/i.test(role ?? '')) return true;
    const pick = (js: any) => (js?.[flag] ?? js?.viewOtherModules);
    const own = pick(employee?.category?.privileges?.jobSheet);
    if (role === 'admin') {
        const expiresAt = employee?.extraPrivilegesExpiresAt;
        const extraExpired = !!expiresAt && new Date(expiresAt).getTime() <= Date.now();
        const extra = extraExpired ? undefined : pick(employee?.extraPrivileges?.jobSheet);
        return own === true || extra === true;
    }
    return own !== false;
};

export const getJobProcurement = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const employee = (req as any).employee;
        const showPurchase = canSeeJobTabs(employee, 'viewPurchaseTabs');
        const showSales = canSeeJobTabs(employee, 'viewSalesTabs');
        if (!showPurchase && !showSales) {
            return res.status(403).json({ message: "Forbidden" });
        }
        const { jobId } = req.params;
        if (!jobId || !ObjectId.isValid(jobId)) {
            return res.status(400).json({ success: false, message: "Invalid job ID", status: 400 });
        }
        const id = new ObjectId(jobId);
        const [prs, pos, grns, dns, invs]: any[][] = await Promise.all([
            PurchaseRequest.find({ jobId: id, isDeleted: { $ne: true } }).lean(),
            PurchaseOrder.find({ jobId: id }).populate('supplierId', 'supplierName').lean(),
            GRN.find({ jobId: id, isDeleted: { $ne: true } }).lean(),
            DeliveryNote.find({ jobId: id }).lean(),
            // Only invoices raised from a delivery note; advance-payment invoices have none and are left out.
            CustomerInvoice.find({ job: id, deliveryNote: { $exists: true, $ne: null } }).lean(),
        ]);

        const key = (s: unknown) => String(s ?? '').trim().toLowerCase();
        const poById = new Map(pos.map((po) => [String(po._id), po]));
        // Accepted/rejected totals per PO line, summed over that PO's GRNs.
        const received = new Map<string, { accepted: number; rejected: number }>();
        for (const grn of grns) {
            for (const it of grn.items ?? []) {
                const k = `${grn.purchaseOrderId}|${key(it.itemDescription)}`;
                const sum = received.get(k) ?? { accepted: 0, rejected: 0 };
                sum.accepted += Number(it.acceptedQty) || 0;
                sum.rejected += Number(it.rejectedQty) || 0;
                received.set(k, sum);
            }
        }

        // A line's value uses the awarded supplier price(s); any qty not awarded yet stays at the deal unit cost.
        // Qty already on POs, per supplier and item.
        const poQty = new Map<string, number>();
        for (const po of pos) {
            for (const it of po.items ?? []) {
                for (const who of [String(po.supplierId?._id ?? ''), key(po.supplierId?.supplierName)]) {
                    if (!who) continue;
                    const k = `${who}|${key(it.detail)}`;
                    poQty.set(k, (poQty.get(k) ?? 0) + (Number(it.quantity) || 0));
                }
            }
        }
        const poQtyFor = (id: unknown, name: unknown, desc: unknown) =>
            poQty.get(`${String(id ?? '')}|${key(desc)}`) ?? poQty.get(`${key(name)}|${key(desc)}`) ?? 0;

        // One row per supplier a line is awarded to (at that supplier's price); qty not awarded yet stays on the line at the deal unit cost.
        const pr = prs.flatMap((p) => (p.items ?? []).flatMap((item: any) => (item.itemDetails ?? []).flatMap((d: any) => {
            const qty = Number(d.quantity) || 0;
            const dealCost = Number(d.unitCost) || 0;
            const base = { lineKey: `${p._id}|${d._id ?? key(d.detail)}`, docId: p._id, docNo: p.purchaseNo, description: d.detail, acceptedQty: null, rejectedQty: null, status: p.status, date: p.createdAt ?? p.createdDate };
            const awarded = (d.comparisons ?? []).filter((c: any) => c.selected && Number(c.unitPrice) > 0);
            const rows: any[] = awarded.map((c: any) => {
                const q = Number(c.awardedQty) || Number(c.quantity) || 0;
                return { ...base, totalQty: q, poQty: poQtyFor(c.supplierId, c.supplierName, d.detail), value: q * Number(c.unitPrice), party: c.supplierName ?? '' };
            });
            const left = qty - rows.reduce((s, r) => s + r.totalQty, 0);
            if (!rows.length || left > 0) {
                rows.push({ ...base, totalQty: rows.length ? left : qty, poQty: poQtyFor(d.supplierId, d.supplierName, d.detail), value: (rows.length ? left : qty) * dealCost, party: d.supplierName ?? '' });
            }
            return rows;
        })));

        const po = pos.flatMap((p) => (p.items ?? []).map((it: any) => {
            const sum = received.get(`${p._id}|${key(it.detail)}`);
            return {
                docId: p._id, docNo: p.poNo, description: it.detail,
                totalQty: Number(it.quantity) || 0,
                // A PO rejected at approval never reaches a GRN, so its whole line counts as rejected.
                acceptedQty: sum?.accepted ?? 0,
                rejectedQty: p.poStatus === 'Rejected' ? Number(it.quantity) || 0 : sum?.rejected ?? 0,
                // Qty counts as approved once the PO has cleared approval.
                approvedQty: ['Approved', 'Placed', 'Closed'].includes(p.poStatus) ? Number(it.quantity) || 0 : 0,
                value: Number(it.totalCost) || (Number(it.quantity) || 0) * (Number(it.unitCost) || 0),
                party: p.supplierId?.supplierName ?? '', status: p.poStatus, date: p.createdAt,
            };
        }));

        const grn = grns.flatMap((g) => {
            const p: any = poById.get(String(g.purchaseOrderId));
            return (g.items ?? []).map((it: any) => {
                const line = p?.items?.find((x: any) => key(x.detail) === key(it.itemDescription));
                return {
                    docId: g._id, docNo: g.grnNo, description: it.itemDescription,
                    totalQty: Number(it.receivedQty) || 0,
                    acceptedQty: Number(it.acceptedQty) || 0, rejectedQty: Number(it.rejectedQty) || 0,
                    value: (Number(it.acceptedQty) || 0) * (Number(line?.unitCost) || 0),
                    party: p?.supplierId?.supplierName ?? '', status: g.outcomeStatus ?? g.inspectionResult, date: g.grnDate ?? g.createdAt,
                };
            });
        });

        const dn = dns.flatMap((d) => (d.items ?? []).map((it: any) => {
            const qty = Number(it.currentDeliveryQty) || 0;
            const rejected = Number(it.rejectedQty) || 0;
            const delivered = ['Delivered', 'Rejected', 'Partially Rejected'].includes(d.status);
            return {
                docId: d._id, docNo: d.dnNo, description: it.description,
                totalQty: qty, acceptedQty: delivered ? Math.max(qty - rejected, 0) : null, rejectedQty: rejected,
                value: qty * (Number(it.unitSellingPrice) || 0),
                party: d.clientName ?? '', status: d.status, date: d.dnDate ?? d.createdDate,
            };
        }));

        // Customer invoices bill delivered qty; accepted/rejected don't apply, and a line without its own amount shows the invoice total.
        const invoice = invs.flatMap((inv) => {
            const lines: any[] = inv.items?.length ? inv.items : [{ description: '', quantity: 0, totalCost: inv.amount }];
            return lines.map((it: any) => ({
                docId: inv.deliveryNote ?? inv._id, docNo: inv.invoiceNo, description: it.description,
                totalQty: Number(it.quantity) || 0, acceptedQty: null, rejectedQty: null,
                value: Number(it.totalCost) || 0,
                party: inv.client?.name ?? '', status: inv.status, date: inv.createdAt,
            }));
        });

        res.status(200).json({
            success: true,
            data: showPurchase
                ? { pr, po, grn, dn: showSales ? dn : [], invoice: showSales ? invoice : [] }
                : { pr: [], po: [], grn: [], dn, invoice },
        });
    } catch (error) {
        next(error);
    }
};
