import { AuditLogEntry } from 'src/app/core/services/audit-log.service';
import { DetailTimelineEntry } from 'src/app/shared/components/detail-panel/detail-panel.model';

const ACTION_TONES: Record<string, DetailTimelineEntry['tone']> = {
  created: 'good', quoted: 'good', 'status-changed': 'info', 'presale-rejected': 'bad', deleted: 'bad',
  'attachment-removed': 'warn', 'estimation-deleted': 'warn', 'revision-requested': 'warn',
  'presale-returned': 'warn', 'resent-to-presale': 'info', 'sent-to-presale': 'info', 'estimation-uploaded': 'good',
  'presale-sent-for-approval': 'info', 'quote-presale-requested': 'info', 'quote-presale-returned': 'good', 'quote-presale-merged': 'good',
  approved: 'good', rejected: 'bad', blocked: 'bad', unblocked: 'good',
  transferred: 'info', 'role-changed': 'info', 'approval-limit-changed': 'info', 'privilege-granted': 'good', 'privilege-revoked': 'warn',
  renamed: 'info', hidden: 'warn', unhidden: 'good',
  submitted: 'info', resubmitted: 'info', placed: 'info', reissued: 'info', 'workflow-reset': 'warn',
  cancelled: 'bad', 'partly-cancelled': 'warn', revoked: 'bad',
  allocated: 'info', 'procurement-transferred': 'info', completed: 'good', lost: 'bad',
  'lpo-closed': 'good', 'return-sent': 'warn', 'return-resolved': 'good',
  invoiced: 'good', dispatched: 'info', delivered: 'good', 'pod-files': 'info', 'items-rejected': 'bad',
  'logged-in': 'info',
};

/** Friendly module names for the entity types recorded in the audit log. */
const AUDIT_MODULE_LABELS: Record<string, string> = {
  enquiry: 'Enquiry', presale: 'Presale', dealSheet: 'Deal Sheet', quotation: 'Quotation', job: 'Job Sheet', customer: 'Customer', employee: 'Employee',
  supplier: 'Supplier', product: 'Product', masterList: 'Master List', announcement: 'Announcement',
  purchaseRequest: 'Purchase Request', generalPurchaseRequest: 'General Purchase Request',
  purchaseOrder: 'Purchase Order (LPO)', grn: 'GRN', deliveryNote: 'Delivery Note', proformaInvoice: 'Proforma Invoice',
  customerInvoice: 'Customer Invoice', stock: 'Stock Balance', project: 'Project', login: 'Login',
};

export function auditModuleLabel(type: string): string {
  return AUDIT_MODULE_LABELS[type] ?? (type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Unknown');
}

export const formatAuditDate = (at: string): string =>
  new Date(at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Turns audit-log rows into <app-detail-timeline> entries, so every module's history tab looks the same. */
export const toTimelineEntries = (entries: AuditLogEntry[] | null | undefined): DetailTimelineEntry[] =>
  (entries || []).map((entry) => ({
    text: entry.summary,
    meta: [entry.actorName, formatAuditDate(entry.at)].filter(Boolean).join(' · '),
    tone: ACTION_TONES[entry.action] ?? 'neutral',
    changes: entry.changes?.map((c) => ({ label: c.label, from: c.from ?? '—', to: c.to ?? '—' })),
  }));

const fieldLabel = (field: string): string => {
  const spaced = field.replace(/([A-Z])/g, ' $1').replace(/[._]/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};

const pickName = (v: any): string =>
  v?.companyName || v?.name || v?.contactName || [v?.firstName, v?.lastName].filter(Boolean).join(' ') || '';

/**
 * Edit history stores raw values (JSON, ISO dates, ids). Turn one into something a person can read,
 * or null when it can't be shown without dumping stored data.
 */
const readableValue = (raw: unknown): string | null => {
  if (raw === undefined || raw === null || raw === '') return 'Empty';
  const str = String(raw);
  let v: any = str;
  try { v = JSON.parse(str); } catch { /* plain or cut-off value */ }
  if (Array.isArray(v)) return v.length ? `${v.length} ${v.length === 1 ? 'item' : 'items'}` : 'Empty';
  if (v && typeof v === 'object') return pickName(v) || null;
  if (typeof v === 'string') {
    if (/^\s*[{[]/.test(v)) {
      // Long values are stored cut off, so they no longer parse: keep only a name, never the raw text.
      const grab = (k: string) => new RegExp('"' + k + '"\\s*:\\s*"([^"]+)"').exec(v)?.[1] || '';
      return pickName({ companyName: grab('companyName'), name: grab('name'), contactName: grab('contactName'), firstName: grab('firstName'), lastName: grab('lastName') }) || null;
    }
    if (/^[a-f0-9]{24}$/i.test(v)) return null;
    if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) {
      const d = new Date(v);
      return isNaN(d.getTime()) ? v : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    return v.length > 120 ? v.slice(0, 120) + '…' : v;
  }
  return String(v);
};

/** Edit-history changes as label/from/to a person can read; raw objects, ids and no-op changes are dropped. */
export function readableEditChanges(list: any[] | null | undefined): { label: string; from: string; to: string }[] {
  const out: { label: string; from: string; to: string }[] = [];
  for (const c of list || []) {
    const from = readableValue(c.oldValue ?? c.from);
    const to = readableValue(c.newValue ?? c.to);
    if (from === null && to === null) continue;
    if (from === to) continue;
    out.push({ label: fieldLabel(String(c.field ?? c.label ?? '')), from: from ?? 'Updated', to: to ?? 'Updated' });
  }
  return out;
}

const QUOTE_EDIT_LABELS: Record<string, string> = {
  Created: 'Quotation created', Updated: 'Quotation edited', StatusChanged: 'Status changed', QuoteSent: 'Quote sent',
  FollowUpUpdated: 'Follow-up updated', CustomerAccepted: 'Customer accepted', CustomerRejected: 'Customer rejected',
  CustomerNoResponse: 'No response', OptionalItemsDecided: 'Optional items decided',
  DealApproved: 'Deal approved', DealRejected: 'Deal rejected', DealRevoked: 'Approval revoked',
};

/**
 * Full quotation + deal sheet history: the quote's own edit log (editHistory) merged with the
 * audit log, newest first. Deal approve/reject/revoke are in both, so the audit copies are dropped.
 */
export function quoteHistoryTimeline(editHistory: any[] | null | undefined, audit: AuditLogEntry[] | null | undefined): DetailTimelineEntry[] {
  const stamped: { at: number; entry: DetailTimelineEntry }[] = [];
  for (const e of editHistory || []) {
    const who = [e.editedBy?.firstName, e.editedBy?.lastName].filter(Boolean).join(' ');
    const at = e.editedAt ? new Date(e.editedAt) : null;
    const label = QUOTE_EDIT_LABELS[e.action] || 'Updated';
    const move = e.fromStatus || e.toStatus ? ` (${e.fromStatus || '—'} → ${e.toStatus || '—'})` : '';
    stamped.push({
      at: at?.getTime() || 0,
      entry: {
        text: `${label}${move}${e.reason ? ` — ${e.reason}` : ''}`,
        meta: [who, at ? formatAuditDate(at.toISOString()) : ''].filter(Boolean).join(' · '),
        tone: e.action === 'DealRejected' || e.action === 'CustomerRejected' ? 'bad'
          : e.action === 'DealApproved' || e.action === 'CustomerAccepted' || e.action === 'Created' ? 'good'
          : e.action === 'DealRevoked' ? 'warn' : 'info',
        changes: readableEditChanges(e.changes),
      },
    });
  }
  (audit || [])
    .filter((r) => !['deal-approved', 'deal-rejected', 'deal-revoked'].includes(r.action))
    .forEach((r) => stamped.push({ at: Date.parse(r.at) || 0, entry: toTimelineEntries([r])[0] }));
  return stamped.sort((a, b) => b.at - a.at).map((s) => s.entry);
}
