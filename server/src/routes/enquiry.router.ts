import { Router } from "express";
const upload = require("../common/multer.storage")
import {
    createEnquiry,
    getEnquiries,
    getPreSaleJobs,
    getPresaleReport,
    updateEnquiryStatus,
    monthlyEnquiries,
    sendFeedbackRequest,
    getFeedbackRequestsById,
    giveFeedback,
    assignPresale,
    sendToPresale,
    convertToQuote,
    presaleTabCounts,
    giveRevision,
    reviseQuoteEstimation,
    requestQuotePresale,
    acceptQuotePresale,
    sendBackQuotePresale,
    cancelQuotePresale,
    presalesCount,
    markAsSeenJob,
    markAsSeenFeedback,
    markFeedbackResponseAsViewed,
    uploadEstimations,
    markAsSeenEstimation,
    deleteEnquiry,
    RejectPresaleJob,
    reAssignJob,
    returnPresaleJob,
    restartPresaleAssignment,
    resolveHeldPresaleAssignment,
    rejectNewPresaleJob,
    selfAssignPresaleJob,
    markAsSeenReAssingedJob,
    updateEnquiryAttachments,
    updateEnquiryDetails,
    changeEnquiryAccountingManager,
    removeEnquiryAttachment,
    findSimilarEnquiries,
    getEnquiryReport,
    scheduleFollowUp,
    schedulePresaleFollowUp,
    completePresaleFollowUp,
    cancelPresaleFollowUp,
    completeFollowUp,
    cancelFollowUp
} from "../controllers/enquiry.controller";
import { requireEither, requirePrivilege, requireUnlessDenied } from "../common/middlewares/privilege.middleware";
import { requireEnquiryCreator } from "../common/middlewares/enquiry-creator.middleware";
const equiRouter = Router()

const chain = (...handlers: any[]) => (req: any, res: any, next: any) => {
    let index = 0;
    const step = (err?: any): any => (err || index >= handlers.length ? next(err) : handlers[index++](req, res, step));
    step();
};

// Editing an enquiry is for the person who created it, so every edit route also checks ownership.
// Admin is a read-only oversight tier here: only superAdmin skips the privilege flags on enquiry and presale actions.
const STRICT = { strictAdmin: true };

// Saving or sending an estimate: the estimator, or an assigner editing an estimate that came back for approval.
const estimateOrAssign = requireEither(
    requirePrivilege("assignedJob", "assign", undefined, STRICT),
    requireUnlessDenied("assignedJob", "estimate", STRICT)
);

const editOwnEnquiry = [requireUnlessDenied("enquiry", "edit"), requireEnquiryCreator()];

// /update serves both sides: presales sending an estimated job back, and the enquiry owner closing or moving it on.
const updateStatusGate = (req: any, res: any, next: any) => {
    const status = String(req.body?.status || "").toLowerCase();
    return status === "work in progress" || status === "estimated"
        ? estimateOrAssign(req, res, next)
        : chain(...editOwnEnquiry)(req, res, next);
};

equiRouter.use(requirePrivilege("enquiry"));

equiRouter.post('/create', requirePrivilege("enquiry", "create", undefined, STRICT), upload.fields([{ name: 'attachments' }, { name: 'presaleFiles' }]), createEnquiry);
equiRouter.post('/get', getEnquiries);
equiRouter.get('/similar', findSimilarEnquiries);
equiRouter.post('/report', getEnquiryReport);
equiRouter.get('/presales', getPreSaleJobs);
equiRouter.post('/presales/report', getPresaleReport);
equiRouter.get('/presales/tab-counts', presaleTabCounts);
equiRouter.patch('/:enquiryId/send-to-presale', requireUnlessDenied("enquiry", "reassign", STRICT), sendToPresale);
equiRouter.patch('/:enquiryId/convert-to-quote', ...editOwnEnquiry, convertToQuote);
equiRouter.patch('/presales/:enquiryId/follow-up/schedule', requirePrivilege("assignedJob"), schedulePresaleFollowUp);
equiRouter.patch('/presales/:enquiryId/follow-up/complete', requirePrivilege("assignedJob"), completePresaleFollowUp);
equiRouter.patch('/presales/:enquiryId/follow-up/cancel', requirePrivilege("assignedJob"), cancelPresaleFollowUp);
equiRouter.patch('/presales/:enquiryId', requirePrivilege("assignedJob", "assign", undefined, STRICT), upload.fields([{ name: 'newPresaleFile' }]), assignPresale);
equiRouter.patch('/:enquiryId/accounting-manager', requireUnlessDenied("enquiry", "edit"), requireEnquiryCreator(), changeEnquiryAccountingManager);
equiRouter.patch('/:enquiryId/details', requireUnlessDenied("enquiry", "edit"), requireEnquiryCreator({ editableStatusOnly: true }), updateEnquiryDetails);
equiRouter.patch('/:enquiryId/attachments', requireUnlessDenied("enquiry", "edit"), requireEnquiryCreator({ editableStatusOnly: true }), upload.array('files'), updateEnquiryAttachments);
equiRouter.delete('/:enquiryId/attachments/:fileName', requireUnlessDenied("enquiry", "edit"), requireEnquiryCreator({ editableStatusOnly: true }), removeEnquiryAttachment);
equiRouter.patch('/:enquiryId/follow-up/schedule', ...editOwnEnquiry, scheduleFollowUp);
equiRouter.patch('/:enquiryId/follow-up/complete', ...editOwnEnquiry, completeFollowUp);
equiRouter.patch('/:enquiryId/follow-up/cancel', ...editOwnEnquiry, cancelFollowUp);
equiRouter.put('/update', updateStatusGate, updateEnquiryStatus);
equiRouter.get('/monthly', monthlyEnquiries);
equiRouter.patch('/feedback-request', requireUnlessDenied("assignedJob", "estimate", STRICT), sendFeedbackRequest);
equiRouter.patch('/give-feedback', requireUnlessDenied("assignedJob", "assign", STRICT), giveFeedback);
equiRouter.patch('/revision/:enquiryId', requireUnlessDenied("enquiry", "reassign", STRICT), giveRevision);
equiRouter.patch('/quoteRevision/:enquiryId', requireUnlessDenied("enquiry", "reassign", STRICT), reviseQuoteEstimation);
// Quote owner asks presales to rework the estimate; the result comes back to the quote (accept / send back).
equiRouter.post('/quote-presale/:quoteId', requireUnlessDenied("quotation", "edit"), requestQuotePresale);
equiRouter.post('/quote-presale/:quoteId/accept', requireUnlessDenied("quotation", "edit"), acceptQuotePresale);
equiRouter.post('/quote-presale/:quoteId/send-back', requireUnlessDenied("quotation", "edit"), sendBackQuotePresale);
equiRouter.post('/quote-presale/:quoteId/cancel', requireUnlessDenied("quotation", "edit"), cancelQuotePresale);
equiRouter.get('/feedback-request/:employeeId', getFeedbackRequestsById);
equiRouter.post('/upload-estimation', estimateOrAssign, upload.fields([{ name: 'presaleFiles' }]), uploadEstimations)
equiRouter.post('/markAsSeenEstimation', markAsSeenEstimation);
equiRouter.post('/markAsSeenedJob', markAsSeenJob);
equiRouter.post('/markAsSeenedReassingedJob', markAsSeenReAssingedJob);
equiRouter.post('/markAsSeenFeeback', markAsSeenFeedback);
equiRouter.patch('/markAsSeenFeebackResponse', markFeedbackResponseAsViewed);
equiRouter.get('/presales/count', presalesCount)
equiRouter.post('/delete', requireUnlessDenied("enquiry", "delete"), deleteEnquiry);
equiRouter.put('/presales/reject', requireUnlessDenied("assignedJob", "reject", STRICT), RejectPresaleJob)
equiRouter.put('/presales/return', requirePrivilege("assignedJob", "assign", undefined, STRICT), returnPresaleJob)
equiRouter.put('/presales/self-assign', requirePrivilege("assignedJob", "assign", undefined, STRICT), selfAssignPresaleJob)
equiRouter.put('/reassignjob', requirePrivilege("assignedJob", "assign", undefined, STRICT), reAssignJob)
equiRouter.put('/presales/reject-new', requirePrivilege("assignedJob", "assign", undefined, STRICT), rejectNewPresaleJob)
equiRouter.put('/presales/resolve-assignment', requirePrivilege("assignedJob", "assign", undefined, STRICT), resolveHeldPresaleAssignment)
equiRouter.put('/presales/restart-assignment', requirePrivilege("assignedJob", "assign", undefined, STRICT), restartPresaleAssignment)


export default equiRouter;
