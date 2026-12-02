import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';

import { DEFAULT_CURRENCY } from '../../shared/constants/currency';
export type ProformaStatus = 'Pending' | 'Sent' | 'Accepted' | 'Received' | 'Rejected' | 'Completed';
export const PI_STATUS_LIST: ProformaStatus[] = ['Pending', 'Sent', 'Accepted', 'Received', 'Rejected'];
export const PAYMENT_METHODS = ['PDC', 'Bank Transfer', 'Cash', 'Open Credit', 'Other'] as const;

export interface ProformaPayment {
  method: string;
  otherMethod?: string;
  referenceNo: string;
  document?: { fileName: string; originalname: string };
  receivedAt?: string;
}

export interface ProformaStatusPayload {
  status: ProformaStatus;
  note?: string;
  paymentMethod?: string;
  otherMethod?: string;
  referenceNo?: string;
  /** yyyy-MM-dd, the day the payment arrived. */
  receivedDate?: string;
  document?: File | null;
}

export interface ProformaItem {
  itemCode?: string;
  partNo?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount?: number;
}

/** Deal cost snapshot saved with the PI. */
export interface ProformaSummary {
  itemsCost: number;
  itemsPrice: number;
  supplierDiscount: number;
  customerDiscount: number;
  additionalCost: number;
  totalCost: number;
  totalPrice: number;
}

export interface ProformaInvoice {
  _id: string;
  piNo: string;
  job: string;
  jobId: string;
  client: { customerId?: string; name: string };
  attention: string;
  paymentTerms: string;
  shipTo: string;
  lpoNo: string;
  subject: string;
  currency: string;
  quoteCompany?: string;
  items: ProformaItem[];
  amount: number;
  summary?: ProformaSummary;
  /** Short term printed on the claim line, e.g. "50% Advance" (not the full payment terms). */
  claimTerm?: string;
  expectedAmount?: number;
  expectedDate?: string;
  status: ProformaStatus;
  payment?: ProformaPayment;
  createdBy?: { _id: string; firstName?: string; lastName?: string };
  statusUpdatedBy?: { _id: string; firstName?: string; lastName?: string };
  statusUpdatedAt?: string;
  paymentConfirmedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** What the drawer sends; the server issues the PI number and recomputes every amount. */
export type ProformaInvoicePayload = Pick<ProformaInvoice, 'attention' | 'paymentTerms' | 'shipTo' | 'lpoNo' | 'subject' | 'currency'> & {
  quoteCompany?: string;
  job?: string;
  client: { customerId?: string; name: string };
  items: ProformaItem[];
  summary: ProformaSummary;
  claimTerm?: string;
  expectedAmount: number;
  expectedDate: string;
};

export interface ProformaInvoiceList {
  success: boolean;
  data: ProformaInvoice[];
  total: number;
  viewCounts: Record<string, number>;
}

/** A stored PI shaped like an invoice so the invoice PDF can print it in the proforma layout. */
export function proformaToInvoice(pi: ProformaInvoice): any {
  return {
    invoiceNo: pi.piNo,
    isProforma: true,
    documentTitle: 'PROFORMA INVOICE',
    attention: pi.attention,
    date: pi.createdAt,
    customer: { companyName: pi.client?.name },
    jobId: { jobId: pi.jobId },
    items: pi.items.map((i) => ({ description: i.description, quantity: i.quantity, amount: i.amount ?? i.quantity * i.unitPrice })),
    amount: pi.amount,
    discount: pi.summary?.customerDiscount || 0,
    claimAmount: pi.expectedAmount || Math.max(0, pi.amount - (pi.summary?.customerDiscount || 0)),
    subTotal: pi.amount,
    taxAmount: 0,
    paymentTerms: pi.paymentTerms,
    claimTerm: pi.claimTerm || '',
    shipTo: pi.shipTo,
    dnNumbers: '',
    lpoRef: pi.lpoNo,
    subject: pi.subject,
    currency: pi.currency || DEFAULT_CURRENCY,
    quoteCompany: pi.quoteCompany || '',
    isPreview: true,
  };
}

@Injectable({ providedIn: 'root' })
export class ProformaInvoiceService {
  private readonly api = `${environment.api}/proforma-invoice`;

  constructor(private http: HttpClient) {}

  list(params: { page: number; limit: number; status?: string; search?: string; job?: string; jobs?: string[] }): Observable<ProformaInvoiceList> {
    const query: Record<string, string> = { page: String(params.page), limit: String(params.limit) };
    if (params.jobs?.length) query['jobs'] = params.jobs.join(',');
    if (params.status) query['status'] = params.status;
    if (params.search) query['search'] = params.search;
    if (params.job) query['job'] = params.job;
    return this.http.get<ProformaInvoiceList>(this.api, { params: query });
  }

  /** Preview of the number the next PI will get; nothing is reserved. */
  nextNumber(): Observable<{ success: boolean; data: { piNo: string } }> {
    return this.http.get<{ success: boolean; data: { piNo: string } }>(`${this.api}/next-number`);
  }

  create(payload: ProformaInvoicePayload): Observable<{ success: boolean; data: ProformaInvoice }> {
    return this.http.post<{ success: boolean; data: ProformaInvoice }>(this.api, payload);
  }

  update(id: string, payload: ProformaInvoicePayload): Observable<{ success: boolean; data: ProformaInvoice }> {
    return this.http.put<{ success: boolean; data: ProformaInvoice }>(`${this.api}/${id}`, payload);
  }

  updateStatus(id: string, payload: ProformaStatusPayload): Observable<{ success: boolean; data: ProformaInvoice }> {
    const form = new FormData();
    form.append('status', payload.status);
    form.append('note', payload.note ?? '');
    if (payload.status === 'Received') {
      form.append('paymentMethod', payload.paymentMethod ?? '');
      form.append('otherMethod', payload.otherMethod ?? '');
      form.append('referenceNo', payload.referenceNo ?? '');
      if (payload.receivedDate) form.append('receivedDate', payload.receivedDate);
      if (payload.document) form.append('document', payload.document);
    }
    return this.http.patch<{ success: boolean; data: ProformaInvoice }>(`${this.api}/${id}/status`, form);
  }

  confirmPayment(id: string): Observable<{ success: boolean; data: ProformaInvoice }> {
    return this.http.patch<{ success: boolean; data: ProformaInvoice }>(`${this.api}/${id}/confirm-payment`, {});
  }
}
