import { Router } from "express";
import { getJobSalesPerson, jobList, totalJob, updateJobStatus, deleteJob, jobSheets, oneJobSheet, updateAllocateType, markJobLost, markJobDuplicate, getDropdownListForTechnical, getUnassignedProjectAndAMCJobs, transferProcurementPerson, getJobHistory, jobSheetsWithCompletedPO, jobSheetsWithApprovedPR, jobSheetsWithApprovedPOAndNoGRN, getPreviousJobItemsByClient, getJobProcurement } from "../controllers/job.controller";
import { requirePrivilege, requireUnlessDenied } from "../common/middlewares/privilege.middleware";
const jobRouter = Router()

// Lightweight Job ID lookups are used as reference-data dropdowns by other
// modules (e.g. Inventory Stock Entries filters), so they're exempt from the
// jobSheet privilege gate below - they don't expose job sheet data itself.
jobRouter.get('/jobIds', jobSheets)
jobRouter.get('/jobIdsWithCompletedPO', jobSheetsWithCompletedPO)
jobRouter.get('/jobIdsWithApprovedPR', jobSheetsWithApprovedPR)
jobRouter.get('/jobIdsWithApprovedPOAndNoGRN', jobSheetsWithApprovedPOAndNoGRN)
jobRouter.get('/previousJobItems/:clientId', getPreviousJobItemsByClient)

jobRouter.use(requirePrivilege("jobSheet"));

jobRouter.post('/getJobs', jobList)
jobRouter.patch('/status/:jobId', requireUnlessDenied("jobSheet", "statusUpdate"), updateJobStatus)
jobRouter.patch('/duplicate/:jobId', requireUnlessDenied("jobSheet", "statusUpdate"), markJobDuplicate)
jobRouter.get('/total', totalJob)
jobRouter.get('/sales', getJobSalesPerson)
jobRouter.post('/delete', requireUnlessDenied("jobSheet", "delete"), deleteJob)
jobRouter.get('/jobIdDatas/:id', oneJobSheet)
jobRouter.post('/updateAllocateType', requirePrivilege("jobSheet", "allocateJobs"), updateAllocateType)
jobRouter.post('/markLost', requirePrivilege("jobSheet", "allocateJobs"), markJobLost)
jobRouter.get('/technical', getDropdownListForTechnical)
jobRouter.post('/unassignedToTechnical', getUnassignedProjectAndAMCJobs)
jobRouter.post('/transferProcurementPerson', requirePrivilege("jobSheet", "transferProcurementPerson"), transferProcurementPerson)
jobRouter.get('/history/:jobId', getJobHistory)
// Tab access (PR/PO/GRN vs DN/Invoice) is checked inside getJobProcurement.
jobRouter.get('/procurement/:jobId', getJobProcurement)

export default jobRouter