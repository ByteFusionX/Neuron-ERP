import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MODAL_DATA, ModalRef } from 'src/app/shared/components/modal';
import { SfOption, SmartFormModule } from 'src/app/shared/components/smart-form';
import { FormModalShellComponent } from 'src/app/shared/components/modal/form-modal-shell/form-modal-shell.component';

export interface LpoUploadModalData {
  /** Quote number shown as a chip in the header. */
  context?: string;
  acceptedFiles: string;
}

export interface LpoUploadModalResult {
  files: File[];
  customerPoNumber?: string;
  acceptedByName?: string;
}

/**
 * Upload-files modal for the quotation detail panel's Documents tab, mirroring
 * EventCreateModalComponent's layout so both "add" flows feel the same.
 *
 *   modal.open<LpoUploadModalResult>(LpoUploadModalComponent, { width: '520px', data: { context, acceptedFiles } })
 */
@Component({
  selector: 'app-lpo-upload-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, SmartFormModule, FormModalShellComponent],
  template: `
    <app-form-modal-shell icon="upload" tone="sky" title="Upload customer LPO" [context]="data?.context"
      contextEmptyText="Attach the customer's LPO document." formId="lpo-upload-form"
      [invalid]="submitted && !files.length" invalidText="Add at least one file"
      [submitLabel]="'Upload' + (files.length ? ' (' + files.length + ')' : '')" submitIcon="upload"
      [saving]="uploading" savingLabel="Uploading…" submitShortcutVerb="upload" (closed)="close()">
      <form id="lpo-upload-form" class="min-h-[280px]" (ngSubmit)="submit()">
        <p class="mb-4 text-xs text-gray-500">After the upload, the Convert to Deal Sheet form opens so you can continue.</p>
        <div class="mb-5 grid gap-4 sm:grid-cols-2">
          <app-sf-field label="Customer PO / LPO No." hint="Optional">
            <app-sf-input [(ngModel)]="customerPoNumber" [ngModelOptions]="{ standalone: true }" placeholder="e.g. PO-1245"></app-sf-input>
          </app-sf-field>
          <app-sf-field label="Accepted By">
            <app-sf-combobox [(ngModel)]="acceptedById" [ngModelOptions]="{ standalone: true }"
              [options]="employeeOptions" placeholder="Search employee"></app-sf-combobox>
          </app-sf-field>
        </div>
        <p class="mb-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Files <span class="text-red-500" aria-hidden="true">*</span></p>
        <app-sf-file [(ngModel)]="files" [ngModelOptions]="{ standalone: true }" [maxSizeMb]="5" [disabled]="uploading"></app-sf-file>
      </form>
    </app-form-modal-shell>
  `,
  styles: [':host{display:block}'],
})
export class LpoUploadModalComponent {
  private dialogRef = inject<ModalRef<LpoUploadModalResult>>(ModalRef);
  data = inject(MODAL_DATA, { optional: true }) as LpoUploadModalData | null;

  files: File[] = [];
  customerPoNumber = '';
  acceptedById: string | null = null;
  uploading = false;
  submitted = false;
  employeeOptions: SfOption[] = [];

  constructor() {
    // Users without employee access get a 403; the field is then just empty.
    inject(EmployeeService).getAllEmployees()
      .pipe(catchError(() => of([])), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((list) => {
        this.employeeOptions = list
          .filter((e) => e._id)
          .map((e) => ({ value: e._id as string, label: `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || e.employeeId }));
      });
  }

  close(): void {
    this.dialogRef.close();
  }

  submit(): void {
    this.submitted = true;
    if (!this.files.length || this.uploading) return;
    this.dialogRef.close({
      files: this.files,
      customerPoNumber: this.customerPoNumber.trim(),
      acceptedByName: this.employeeOptions.find((option) => option.value === this.acceptedById)?.label || '',
    });
  }
}
