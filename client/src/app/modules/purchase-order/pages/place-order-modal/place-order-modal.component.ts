import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FormModalShellComponent, MODAL_DATA, ModalRef } from 'src/app/shared/components/modal';
import { SfOption, SmartFormModule } from 'src/app/shared/components/smart-form';

export interface PlaceOrderModalData {
  /** PO number shown as a chip in the header. */
  context?: string;
  supplierName?: string;
  amount?: string;
  contactOptions?: SfOption[];
}

export interface PlaceOrderModalResult {
  expectedDeliveryDate: string;
  contactId?: string;
  note?: string;
}

/**
 * Place-order modal for purchase orders, on the shared form-modal shell (Ctrl/Cmd + Enter submits).
 *
 *   modal.open<PlaceOrderModalResult>(PlaceOrderModalComponent, { width: '520px', data: { context, supplierName, amount } })
 */
@Component({
  selector: 'app-place-order-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, SmartFormModule, FormModalShellComponent],
  template: `
    <app-form-modal-shell icon="check" tone="sky" title="Place order" contextLabel="Placing" [context]="data?.context"
      contextEmptyText="Confirm the order has been sent to the supplier." formId="place-order-form"
      submitLabel="Place order" submitIcon="check" submitShortcutVerb="place the order"
      [invalid]="submitted && !valid" invalidText="Pick an expected delivery date from today onwards"
      (closed)="close()">
      <form id="place-order-form" (ngSubmit)="submit()" novalidate>
        <p class="mb-4 text-xs text-gray-500">
          Confirm this LPO has been sent to <span class="font-medium text-gray-700 dark:text-gray-300">{{ data?.supplierName || 'the supplier' }}</span>
          <ng-container *ngIf="data?.amount"> ({{ data?.amount }})</ng-container>.
          The receiving team is notified and the LPO shows in GRN &gt; Arriving, ordered by expected delivery date.
        </p>
        <div class="grid gap-4 sm:grid-cols-2">
          <app-sf-field label="Expected delivery date" hint="The receiving team gets a reminder on this day.">
            <app-sf-date [(ngModel)]="expectedDeliveryDate" [ngModelOptions]="{ standalone: true }" [min]="today" typeable></app-sf-date>
          </app-sf-field>
          <app-sf-field *ngIf="contactOptions.length" label="Supplier contact person" hint="Optional">
            <app-sf-select [(ngModel)]="contactId" [ngModelOptions]="{ standalone: true }"
              [options]="contactOptions" placeholder="Select contact"></app-sf-select>
          </app-sf-field>
          <app-sf-field class="sm:col-span-2" label="Note" hint="Optional">
            <app-sf-textarea [(ngModel)]="note" [ngModelOptions]="{ standalone: true }" placeholder="Anything the receiving team should know"></app-sf-textarea>
          </app-sf-field>
        </div>
      </form>
    </app-form-modal-shell>
  `,
  styles: [':host{display:block}'],
})
export class PlaceOrderModalComponent {
  private dialogRef = inject<ModalRef<PlaceOrderModalResult>>(ModalRef);
  data = inject(MODAL_DATA, { optional: true }) as PlaceOrderModalData | null;

  today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  expectedDeliveryDate = '';
  contactId: string | null = null;
  note = '';
  submitted = false;

  get valid(): boolean {
    return !!this.expectedDeliveryDate && this.expectedDeliveryDate >= this.today;
  }

  get contactOptions(): SfOption[] {
    return this.data?.contactOptions || [];
  }

  close(): void {
    this.dialogRef.close();
  }

  submit(): void {
    this.submitted = true;
    if (!this.valid) return;
    this.dialogRef.close({
      expectedDeliveryDate: this.expectedDeliveryDate,
      contactId: this.contactId || undefined,
      note: this.note.trim() || undefined,
    });
  }
}
