import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, filter } from 'rxjs';
import { getCreators } from 'src/app/shared/interfaces/employee.interface';
import { JobStatus, JobTable, allocateType, filterJob, getJob, PreviousJobItems } from 'src/app/shared/interfaces/job.interface';
import { QuoteStatus } from 'src/app/shared/interfaces/quotation.interface';
import { environment } from 'src/environments/environment';
import { SKIP_ERROR_TOAST } from 'src/app/core/interceptors/error-interceptor/error.interceptor';

// Methods below flagged with context() are called only from components that already
// show their own error toast on failure, so requests opt out of the interceptor's global toast.
const context = () => new HttpContext().set(SKIP_ERROR_TOAST, true);

@Injectable({
  providedIn: 'root'
})
export class JobService {

  constructor(private http: HttpClient) { }
  apiUrl = environment.api

  getJobs(filterData: filterJob): Observable<JobTable> {
    return this.http.post<JobTable>(`${this.apiUrl}/job/getJobs`, filterData)
  }

  getUnassignedToTechnical(filterData: any): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/job/unassignedToTechnical`, filterData)
  }

  downloadFile(fileName: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/file/download?file=${encodeURIComponent(fileName)}`,
      { responseType: 'blob', observe: 'events', reportProgress: true })
  }

  updateJobStatus(jobId: string, status: JobStatus, reason?: string, hold?: { holdType: string; note?: string }): Observable<{ success: boolean; status: JobStatus; allocateStatus: string }> {
    return this.http.patch<{ success: boolean; status: JobStatus; allocateStatus: string }>(`${this.apiUrl}/job/status/${jobId}`, { status, reason, ...hold })
  }

  totalJobs(access?: string, userId?: string): Observable<{ total: number }> {
    return this.http.get<{ total: number }>(`${this.apiUrl}/job/total?access=${access}&userId=${userId}`)
  }

  getJobSalesPerson(): Observable<getCreators[]> {
    return this.http.get<getCreators[]>(`${this.apiUrl}/job/sales`)
  }

  deleteJob(data: { dataId: string, employeeId: string }): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/job/delete`, data, { context: context() });
  }

  getJobids(): Observable<getJob[]> {
    return this.http.get<getJob[]>(`${this.apiUrl}/job/jobIds`)
  }

  getJobidsWithCompletedPo(): Observable<getJob[]> {
    return this.http.get<getJob[]>(`${this.apiUrl}/job/jobIdsWithCompletedPO`)
  }

  getJobIdsWithApprovedPR(): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/job/jobIdsWithApprovedPR`)
  }

  getJobIdsWithApprovedPOAndNoGRN(): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/job/jobIdsWithApprovedPOAndNoGRN`)
  }

  getOneJob(jobId: string): Observable<getJob[]> {
    return this.http.get<getJob[]>(`${this.apiUrl}/job/jobIdDatas/${jobId}`)
  }

  updateAllocateType(data: { id: string, jobId: string, productDistribution: boolean, projectInstallation: boolean, amc: boolean, procurementPersonId?: string, deadline?: string }): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/job/updateAllocateType`, data)
  }

  markJobDuplicate(jobId: string, reason: string): Observable<{ success: boolean; message: string }> {
    return this.http.patch<{ success: boolean; message: string }>(`${this.apiUrl}/job/duplicate/${jobId}`, { reason })
  }

  markJobLost(data: { id: string, reason: string }): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/job/markLost`, data)
  }

  getTechnicalDropdownList(): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/job/technical`)
  }

  transferProcurementPerson(jobId: string, procurementPersonId?: string, scope?: { productDistribution: boolean; projectInstallation: boolean; amc: boolean }, deadline?: string): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/job/transferProcurementPerson`, {
      jobId,
      ...(procurementPersonId ? { procurementPersonId } : {}),
      ...(deadline ? { deadline } : {}),
      ...(scope ?? {})
    }, { context: context() })
  }

  getConvertibleJobs(): Observable<{ success: boolean; jobs: getJob[] }> {
    return this.http.get<{ success: boolean; jobs: getJob[] }>(`${this.apiUrl}/purchase/purchase-request/convertible-jobs`)
  }

  getPreviousJobItemsByClient(clientId: string): Observable<{ jobs: PreviousJobItems[] }> {
    return this.http.get<{ jobs: PreviousJobItems[] }>(`${this.apiUrl}/job/previousJobItems/${clientId}`)
  }
}
