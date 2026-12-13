import { Component, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject } from '@angular/core';
import { DatePipe, NgClass, NgFor, NgIf } from '@angular/common';
import { ConfirmDialogService } from 'src/app/shared/components/confirm-dialog';
import { AbstractControl, FormArray, FormBuilder, FormsModule, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { NgIcon } from '@ng-icons/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, filter, shareReplay, switchMap, take } from 'rxjs';
import { QuotationService } from 'src/app/core/services/quotation/quotation.service';
import { EmployeeService } from 'src/app/core/services/employee/employee.service';
import { CustomerService } from 'src/app/core/services/customer/customer.service';
import { ProfileService } from 'src/app/core/services/profile/profile.service';
import { JobService } from 'src/app/core/services/job/job.service';
import { ContactDetail, getCustomer } from 'src/app/shared/interfaces/customer.interface';
import { getDepartment } from 'src/app/shared/interfaces/department.interface';
import { getEnquiry } from 'src/app/shared/interfaces/enquiry.interface';
import { Notes } from 'src/app/shared/interfaces/notes.interface';
import { PreviousJobItems } from 'src/app/shared/interfaces/job.interface';
import { QuoteStatus } from 'src/app/shared/interfaces/quotation.interface';
import { getEmployee } from 'src/app/shared/interfaces/employee.interface';
import { SfDraftDirective, SfOption, SmartFormModule } from 'src/app/shared/components/smart-form';
import { ActionButtonComponent } from 'src/app/shared/components/action-button/action-button.component';
import { ActionConfirmationDialogComponent } from 'src/app/shared/components/action-confirmation-dialog/action-confirmation-dialog.component';
import { PreviousJobsModalComponent } from 'src/app/shared/components/previous-jobs-modal/previous-jobs-modal.component';
import { CatalogueSuggestionSource, CreateProductRequest, ITEM_SUGGESTION_SOURCE, ItemEntryComponent, ItemEntryTotals } from 'src/app/shared/components/item-entry';
import { toCatalogueSuggestion } from 'src/app/shared/components/item-entry/catalogue-suggestion.source';
import { ProductService } from 'src/app/core/services/product/product.service';
import { SupplierFormDrawerComponent } from 'src/app/modules/suppliers/pages/supplier-form-drawer/supplier-form-drawer.component';
import { ProductFormDrawerComponent } from 'src/app/modules/products/pages/product-form-drawer/product-form-drawer.component';
import { normalizeApiError } from 'src/app/core/errors/api-error';

import { CURRENCY_OPTIONS, DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '../../../../shared/constants/currency';
/** Statuses before the quote has gone to the customer. Mirrors the server, which only revises past these. */
const UNSENT_STATUSES: string[] = [QuoteStatus.Draft, QuoteStatus.WorkInProgress, QuoteStatus.ReadyForSubmission];

/**
 * The three-step quotation form in a slide-over, used to create a quote and to edit one.
 * The host binds `open`, `mode` and (for edit) `quote`, and reacts to `saved` / `closed`.
 * Create mode can also be seeded from an enquiry through `enquiry`.
 */
@Component({
  selector: 'app-quote-form-drawer',
  standalone: true,
  templateUrl: './quote-form-drawer.component.html',
  providers: [DatePipe, CatalogueSuggestionSource, { provide: ITEM_SUGGESTION_SOURCE, useExisting: CatalogueSuggestionSource }],
  imports: [ProductFormDrawerComponent, SupplierFormDrawerComponent,NgIf, NgFor, NgClass, NgIcon, DatePipe, FormsModule, ReactiveFormsModule, SmartFormModule, ActionButtonComponent, ItemEntryComponent],
})
export class QuoteFormDrawerComponent implements OnChanges, OnDestroy {
  @Input() open = false;
  @Input() mode: 'create' | 'edit' = 'create';
  /** The quote being edited (populated as the list and view APIs return it). */
  @Input() quote: any | null = null;
  /** Create mode only: the enquiry this quote is being raised from. */
  @Input() enquiry: getEnquiry | null = null;
  /** Fires after the server accepted the create or edit. */
  @Output() saved = new EventEmitter<void>();
  @Output() closed = new EventEmitter<void>();

  @ViewChild(ItemEntryComponent) itemEntry?: ItemEntryComponent;
  @ViewChild(SfDraftDirective) draft?: SfDraftDirective;

  saving = false;
  step: 1 | 2 | 3 = 1;
  /** Step 2 only: stretches the drawer to the full viewport width. */
  fullView = false;
  readonly steps = [
    { n: 1 as const, label: 'Details', hint: 'Customer and quote details' },
    { n: 2 as const, label: 'Items', hint: 'Line items and pricing' },
    { n: 3 as const, label: 'Notes & Terms', hint: 'What the customer reads' },
  ];
  readonly stepLabels = this.steps.map(s => s.label);
  readonly stepDone = (n: number): boolean => this.isStepValid(n as 1 | 2 | 3);
  /** Set when the wizard was opened from an enquiry; kept so the banner and the payload agree. */
  sourceEnquiry: getEnquiry | null = null;
  seedOptionalItems: any[] | null = null;
  itemTotals: ItemEntryTotals = { totalCost: 0, sellingPrice: 0, totalProfit: 0, discount: 0 };
  previousJobItems: PreviousJobItems[] = [];
  private lastFetchedClientId: string | null = null;
  /** True while the form is being patched from an enquiry or a quote, so client-change side effects stand down. */
  private seeding = false;
  private optionsLoaded = false;

  customerOptions: SfOption[] = [];
  contactOptions: SfOption[] = [];
  customersLoading = false;
  contactsLoading = false;
  departmentOptions: SfOption[] = [];
  currencyOptions: SfOption[] = CURRENCY_OPTIONS;
  readonly defaultCurrency = DEFAULT_CURRENCY;
  readonly currencyCodes: string[] = [...SUPPORTED_CURRENCIES];
  quoteCompanyOptions: SfOption[] = [
    { label: 'Neuron Technologies', value: 'Neuron Technologies' },
    { label: 'Neuron Security System', value: 'Neuron Security System' },
  ];
  customerNoteOptions: SfOption[] = [];
  termsOptions: SfOption[] = [];
  accountingManagerOptions: SfOption[] = [];
  currentUserName = '';

  /** Shown read-only: the chosen accounting manager, else (when editing) the quote's current owner, else the signed-in user. */
  get quotationOwnerName(): string {
    const selectedId = this.quoteForm.controls.accountingManager.value;
    const selected = selectedId ? this.accountingManagerOptions.find((o) => o.value === selectedId)?.label : '';
    if (selected) return selected;
    const owner = this.isEdit ? this.quote?.createdBy : null;
    const ownerName = owner ? `${owner.firstName ?? ''} ${owner.lastName ?? ''}`.trim() : '';
    return ownerName || this.currentUserName;
  }

  private fb = inject(FormBuilder);
  private catalogue = inject(CatalogueSuggestionSource);
  private _catalogueInit = (this.catalogue.includePending = true);
  private dialog = inject(MatDialog);
  private toaster = inject(ToastrService);
  private datePipe = inject(DatePipe);
  private quoteService = inject(QuotationService);
  private employeeService = inject(EmployeeService);
  private customerService = inject(CustomerService);
  private profileService = inject(ProfileService);
  private confirmDialog = inject(ConfirmDialogService);
  private jobService = inject(JobService);
  private productService = inject(ProductService);
  private customers$!: Observable<getCustomer[]>;
  private subscriptions = new Subscription();

  /** yyyy-MM-dd strings compare correctly as text. */
  private static notBeforeQuoteDate(control: AbstractControl): ValidationErrors | null {
    const quoteDate = control.parent?.get('quotedDate')?.value;
    return control.value && quoteDate && control.value < quoteDate ? { beforeQuoteDate: true } : null;
  }

  /** Mirrors the shape the old full-page form posted, so the payload cannot drift. */
  quoteForm = this.fb.group({
    client: [null as string | null, Validators.required],
    attention: [null as string | null, Validators.required],
    // Created date: set once when the quote is created, never shown or edited.
    date: [this.todayIso(), Validators.required],
    // Quoted date: the date printed on the PDF.
    quotedDate: [this.todayIso(), Validators.required],
    department: [null as string | null],
    departments: [[] as string[], Validators.required],
    subject: ['', Validators.required],
    currency: [DEFAULT_CURRENCY, Validators.required],
    quoteCompany: [null as string | null, Validators.required],
    accountingManager: [null as string | null],
    closingDate: ['', [Validators.required, QuoteFormDrawerComponent.notBeforeQuoteDate]],
    // Optional: an empty value falls back to the closing date when the payload is built.
    optionalItems: this.fb.array([] as any[]),
    customerNote: ['', Validators.required],
    termsAndCondition: ['', Validators.required],
    paymentTerms: [''],
    deliveryTerms: [''],
    deliveryLocation: [''],
    enqId: [null as string | null],
  });
  /** Step 1 and step 3 own these; step 2 owns `optionalItems`. */
  private readonly stepControls: Record<1 | 2 | 3, string[]> = {
    1: ['client', 'attention', 'departments', 'subject', 'quotedDate', 'closingDate', 'currency', 'quoteCompany'],
    2: ['optionalItems'],
    3: ['customerNote', 'termsAndCondition'],
  };

  constructor() {
    this.subscriptions.add(
      this.quoteForm.controls['client'].valueChanges.subscribe((clientId) => {
        this.onClientChange(clientId);
        this.maybeFetchPreviousJobs(clientId);
      })
    );
    this.subscriptions.add(
      this.quoteForm.controls['departments'].valueChanges.subscribe(() => this.onDepartmentsChange())
    );
  }

  get optionalItems(): FormArray {
    return this.quoteForm.get('optionalItems') as FormArray;
  }

  get isEdit(): boolean { return this.mode === 'edit'; }

  get title(): string { return this.isEdit ? 'Edit Quote' : 'Create Quote'; }

  get subtitle(): string {
    const hint = this.steps[this.step - 1].hint;
    if (!this.isEdit || !this.quote) return hint;
    const rev = this.currentRevision;
    return `${this.quote.quoteId}${rev ? ` · Revision ${rev}` : ''} · ${hint}`;
  }

  get currentRevision(): number { return this.quote?.revision ?? 0; }

  /** A quote past the unsent statuses is versioned when its commercial content changes. */
  get revisesOnChange(): boolean {
    return this.isEdit && !!this.quote?.status && !UNSENT_STATUSES.includes(this.quote.status);
  }

  @HostListener('window:beforeunload', ['$event'])
  warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.open && this.quoteForm.dirty) event.preventDefault();
  }

  ngOnChanges(changes: SimpleChanges): void {
    const opened = changes['open'] && this.open;
    // A different quote or enquiry handed over while open (or on the same tick as opening) re-seeds too.
    if (!this.open || !(opened || changes['quote'] || changes['enquiry'])) return;

    this.ensureOptions();
    this.step = 1;
    this.fullView = false;
    if (this.isEdit) {
      if (this.quote) this.seedFromQuote(this.quote);
    } else if (this.enquiry && changes['enquiry']) {
      this.seedFromEnquiry(this.enquiry);
    }
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  // --- options ---------------------------------------------------------------

  /** Customers, departments and note templates are only fetched once the drawer is first opened. */
  private ensureOptions(): void {
    if (this.optionsLoaded) return;
    this.optionsLoaded = true;

    this.customers$ = this.employeeService.employeeData$.pipe(
      filter((e) => !!e?._id),
      take(1),
      switchMap((e) => this.customerService.getAllCustomers(e!._id as string)),
      shareReplay(1),
    );
    this.customersLoading = true;
    this.subscriptions.add(
      this.customers$.subscribe((customers) => {
        this.customersLoading = false;
        // The server blocks new quotes for these customers, so they can't be picked (an existing quote keeps its own customer).
        const keep = this.quoteForm.controls['client'].value;
        this.customerOptions = customers.map((c) => {
          const reason = c._id !== keep ? this.customerBlockReason(c) : '';
          return { label: c.companyName, value: c._id, disabled: !!reason, description: reason || undefined };
        });
        // The quote's contacts can only be listed once the customers are known.
        const clientId = this.quoteForm.controls['client'].value;
        if (clientId) this.loadContacts(clientId);
      })
    );
    this.subscriptions.add(
      this.profileService.getDepartments().subscribe((departments) => {
        this.departmentOptions = departments.map((d) => ({ label: d.departmentName, value: d._id }));
      })
    );
    this.subscriptions.add(
      this.profileService.getNotes().subscribe((res: Notes) => {
        this.customerNoteOptions = res.customerNotes.map((n) => ({ label: n.note, value: n.note }));
        this.termsOptions = res.termsAndConditions.map((n) => ({ label: n.note, value: n.note }));
        this.applyDefaultNotes();
      })
    );
    this.subscriptions.add(
      this.employeeService.employeeData$.subscribe((e) => {
        this.currentUserName = `${e?.firstName ?? ''} ${e?.lastName ?? ''}`.trim();
      })
    );
    this.subscriptions.add(
      this.employeeService.getAllEmployees().subscribe({
        next: (employees: getEmployee[]) => {
          this.accountingManagerOptions = employees.map((employee) => ({
            label: `${employee.firstName} ${employee.lastName}`.trim(),
            value: employee._id,
          })).filter((option): option is SfOption => !!option.value);
        },
        // Users without employee access (403) just get an empty accounting-manager list.
        error: () => { this.accountingManagerOptions = []; },
      })
    );
  }

  /** Why new quotes are blocked for this customer; mirrors the server's commercial guard. Empty when allowed. */
  private customerBlockReason(c: getCustomer): string {
    if (['On Hold', 'Blacklisted', 'Inactive'].includes(c.status as string)) return `${c.status} - new quotes are blocked`;
    if (['Hold', 'Exceeded'].includes(c.creditStatus as string)) return `Credit ${c.creditStatus} - new quotes are blocked`;
    return '';
  }

  /**
   * Refresh the "attention" contact list when the selected client changes. While seeding, the
   * quote's or enquiry's own contact and department win, so this only loads the option list.
   */
  private onClientChange(clientId: string | null): void {
    if (!this.seeding) this.quoteForm.controls['attention'].reset(null);
    this.contactOptions = [];
    this.contactsLoading = !!clientId;
    if (!clientId || !this.optionsLoaded) return;
    this.loadContacts(clientId);
  }

  private loadContacts(clientId: string): void {
    this.subscriptions.add(
      this.customers$.pipe(take(1)).subscribe((customers) => {
        this.contactsLoading = false;
        const customer = customers.find((c) => c._id === clientId);
        if (!customer) return;
        this.contactOptions = (customer.contactDetails || []).map((c: ContactDetail) => ({
          label: `${c.firstName || ''} ${c.lastName || ''}`.trim(),
          value: c._id,
        }));
        if (this.seeding) return;
        // A customer with a single contact needs no choice.
        const attention = this.quoteForm.controls['attention'];
        if (this.contactOptions.length === 1 && !attention.value) attention.setValue(this.contactOptions[0].value as string);
      })
    );
  }

  /** `departments` drives the quote id and the list filters; `department` stays the primary one. */
  private setDepartments(ids: (string | null | undefined)[]): void {
    const selected = ids.filter((id): id is string => !!id);
    this.quoteForm.controls['departments'].setValue(selected);
    this.quoteForm.controls['department'].setValue(selected[0] ?? null);
  }

  private onDepartmentsChange(): void {
    const selected = this.quoteForm.controls['departments'].value || [];
    this.quoteForm.controls['department'].setValue(selected[0] ?? null);
  }

  // --- seeding ---------------------------------------------------------------

  private seedFromEnquiry(enquiry: getEnquiry): void {
    this.sourceEnquiry = enquiry;
    const client = enquiry.client as any;
    const contact = enquiry.contact as any;
    this.seeding = true;
    this.quoteForm.patchValue({
      client: (enquiry.client as any)?._id ?? null,
      attention: (enquiry.contact as any)?._id ?? null,
      subject: enquiry.title ?? '',
      currency: enquiry.preSale?.estimations?.currency ?? DEFAULT_CURRENCY,
      enqId: enquiry._id ?? null,
    });
    if (client?._id) this.customerOptions = [{ label: client.companyName || 'Selected customer', value: client._id }];
    if (contact?._id) this.contactOptions = [{ label: `${contact.firstName || ''} ${contact.lastName || ''}`.trim() || 'Selected contact', value: contact._id }];
    this.setDepartments([
      (enquiry.department as unknown as getDepartment)?._id ?? (enquiry.department as unknown as string),
    ]);
    this.seedOptionalItems = enquiry.preSale?.estimations?.optionalItems?.length
      ? enquiry.preSale.estimations.optionalItems
      : null;
    this.quoteForm.markAsDirty();
    this.seeding = false;
  }

  /** Fills the whole form from a saved quote, leaving it pristine so only real edits count as dirty. */
  private seedFromQuote(q: any): void {
    const id = (v: any): string | null => v?._id ?? (typeof v === 'string' ? v : null);
    const text = (v: any): string => (typeof v === 'string' ? v : v?.text ?? '');
    const day = (v: any): string => (v ? this.datePipe.transform(v, 'yyyy-MM-dd') ?? '' : '');
    const departments = (q.departments?.length ? q.departments : [q.department]).map(id).filter((d: string | null): d is string => !!d);

    this.resetWizard();
    this.seeding = true;
    this.quoteForm.patchValue({
      client: id(q.client),
      attention: id(q.attention),
      date: day(q.date),
      quotedDate: day(q.quotedDate || q.date),
      closingDate: day(q.closingDate || q.validityDate),
      subject: q.subject ?? '',
      currency: q.currency ?? DEFAULT_CURRENCY,
      quoteCompany: q.quoteCompany ?? null,
      customerNote: text(q.customerNote),
      termsAndCondition: text(q.termsAndCondition),
      paymentTerms: q.paymentTerms ?? '',
      deliveryTerms: q.deliveryTerms ?? '',
      deliveryLocation: q.deliveryLocation ?? '',
    });
    const client = q.client as any;
    const attention = q.attention as any;
    if (client?._id) this.customerOptions = [{ label: client.companyName || 'Selected customer', value: client._id }];
    if (attention?._id) this.contactOptions = [{ label: `${attention.firstName || ''} ${attention.lastName || ''}`.trim() || 'Selected contact', value: attention._id }];
    this.setDepartments(departments);
    this.seeding = false;
    // A fresh array each time, so item-entry sees the change even when the same quote is reopened.
    this.seedOptionalItems = JSON.parse(JSON.stringify(q.optionalItems ?? []));
    this.quoteForm.markAsPristine();
    this.quoteForm.markAsUntouched();
  }

  /** Keys left out of the Create-mode draft. Lines are dropped once a sheet is imported: serializing hundreds of them on every typing pause made the grid lag. */
  draftExclude: string[] = [];

  onExcelImported(): void {
    if (!this.draftExclude.includes('optionalItems')) this.draftExclude = ['optionalItems'];
  }

  /** `patchValue` can't create the item controls, so the restored lines are fed to item-entry as a seed. */
  onDraftRestored(value: Record<string, any>): void {
    const items = value['optionalItems'];
    if (Array.isArray(items) && items.length) this.seedOptionalItems = JSON.parse(JSON.stringify(items));
    const scalarValue = { ...value };
    delete scalarValue['optionalItems'];
    // Re-apply scalar controls after item-entry rebuilds its FormArray. Some CVAs (notably
    // dates and selects) finish initializing on that rebuild and otherwise lose restored values.
    queueMicrotask(() => {
      this.seeding = true;
      this.quoteForm.patchValue(scalarValue, { emitEvent: false });
      const departments = Array.isArray(value['departments']) ? value['departments'] : [];
      this.setDepartments(departments);
      this.seeding = false;
      this.quoteForm.markAsDirty();
    });
  }

  /** A new quotation starts from the first saved templates, so the required notes are not blank. */
  private applyDefaultNotes(): void {
    if (this.isEdit) return;
    const c = this.quoteForm.controls;
    if (!c.customerNote.value && this.customerNoteOptions.length) c.customerNote.setValue(String(this.customerNoteOptions[0].value), { emitEvent: false });
    if (!c.termsAndCondition.value && this.termsOptions.length) c.termsAndCondition.setValue(String(this.termsOptions[0].value), { emitEvent: false });
  }

  private resetWizard(): void {
    this.draft?.clear();
    this.contactOptions = [];
    this.sourceEnquiry = null;
    this.seedOptionalItems = null;
    this.previousJobItems = [];
    this.lastFetchedClientId = null;
    // The items component owns the array's shape, so let it rebuild the blank option.
    this.itemEntry ? this.itemEntry.reset() : this.optionalItems.clear();
    this.draftExclude = [];
    this.quoteForm.reset({
      client: null, attention: null, date: this.todayIso(), quotedDate: this.todayIso(), department: null, departments: [], subject: '',
      currency: DEFAULT_CURRENCY, quoteCompany: null, closingDate: '', customerNote: '', termsAndCondition: '',
      paymentTerms: '', deliveryTerms: '', deliveryLocation: '', enqId: null, accountingManager: null,
    });
    this.applyDefaultNotes();
    this.step = 1;
    this.fullView = false;
    this.stepAttempted = false;
  }

  get today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Local calendar date as yyyy-MM-dd (toISOString would shift it by the UTC offset). */
  private todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // --- closing ---------------------------------------------------------------

  /** `discarded` is true when the user confirmed throwing away unsaved changes. */
  onDrawerClosed(discarded: boolean): void {
    // An edit always starts over from the saved quote, so there is nothing worth keeping.
    if (discarded || this.isEdit) this.resetWizard();
    this.closed.emit();
  }

  cancel(): void {
    this.onDrawerClosed(false);
  }

  // --- stepping --------------------------------------------------------------

  /** A step is complete when every control it owns is valid. */
  isStepValid(step: 1 | 2 | 3): boolean {
    return this.stepControls[step].every((name) => this.quoteForm.get(name)?.valid);
  }

  /** True after a failed attempt to leave or submit the current step; reset once the step changes. */
  stepAttempted = false;

  private markStepTouched(step: 1 | 2 | 3): void {
    this.stepControls[step].forEach((name) => this.quoteForm.get(name)?.markAllAsTouched());
    this.stepAttempted = true;
  }

  goToStep(step: 1 | 2 | 3): void {
    // Forward moves must pass every step in between; going back is always allowed.
    if (step > this.step) {
      for (let s = this.step; s < step; s++) {
        if (!this.isStepValid(s as 1 | 2 | 3)) {
          this.markStepTouched(s as 1 | 2 | 3);
          this.step = s as 1 | 2 | 3;
          if (s === 2) setTimeout(() => this.itemEntry?.revealInvalid());
          return;
        }
      }
    }
    this.step = step;
    this.stepAttempted = false;
  }

  nextStep(): void {
    if (this.step < 3) this.goToStep((this.step + 1) as 2 | 3);
  }

  previousStep(): void {
    if (this.step > 1) this.step = (this.step - 1) as 1 | 2;
    this.stepAttempted = false;
  }

  createProductOpen = false;
  createSupplierOpen = false;
  createProductPrefill: { productSegment?: string; productCategoryName?: string; productDescription?: string } | null = null;

  openCreateProduct({ itemName, detail, scopeIds }: CreateProductRequest): void {
    this.editingProduct = null;
    this.createProductPrefill = { productSegment: scopeIds[0] || '', productCategoryName: itemName, productDescription: detail };
    this.createProductOpen = true;
  }

  editingProduct: any = null;

  /** Pencil on a suggestion row: load the product and open the drawer in edit mode. */
  openEditProduct(productId: string): void {
    this.subscriptions.add(
      this.productService.getProductById(productId).subscribe({
        next: (p) => {
          this.editingProduct = p;
          this.createProductPrefill = null;
          this.createProductOpen = true;
        },
        error: () => this.toaster.error('Could not load the product'),
      }),
    );
  }

  onProductCreated(product: any): void {
    if (!product?._id) return;
    if (this.editingProduct) {
      this.itemEntry?.applyEditedProduct(toCatalogueSuggestion(product));
      return;
    }
    this.itemEntry?.applyCreatedProduct({
      _id: product._id,
      categoryName: product.productCategory?.categoryName || '',
      description: product.productDescription || '',
      source: 'catalogue',
      itemCode: product.itemCode || '',
      partNo: product.partNo || '',
      uom: product.unitOfMeasure || '',
    });
  }

  onSupplierCreated(_supplier: any): void {
    this.createSupplierOpen = false;
    this.itemEntry?.refreshSuppliers();
  }

  onItemTotals(totals: ItemEntryTotals): void {
    this.itemTotals = totals;
  }

  /** Fills a note field from the picker, leaving it editable afterwards. */
  applyNoteTemplate(control: 'customerNote' | 'termsAndCondition', note: string | null): void {
    if (!note) return;
    this.quoteForm.controls[control].setValue(note);
    this.quoteForm.controls[control].markAsDirty();
  }

  // --- previous jobs (step 2) --------------------------------------------------

  private maybeFetchPreviousJobs(clientId: string | null): void {
    if (!clientId) {
      this.previousJobItems = [];
      this.lastFetchedClientId = null;
      return;
    }
    if (this.lastFetchedClientId === clientId) return;
    this.lastFetchedClientId = clientId;
    this.subscriptions.add(
      this.jobService.getPreviousJobItemsByClient(clientId).subscribe({
        next: (res: { jobs?: PreviousJobItems[] }) => (this.previousJobItems = res?.jobs || []),
        error: () => (this.previousJobItems = []),
      })
    );
  }

  get previousJobItemsCount(): number {
    return this.previousJobItems.reduce((sum, job) => sum + (job.items?.length || 0), 0);
  }

  openPreviousJobsModal(): void {
    const items = this.previousJobItems.flatMap((job) =>
      (job.items || []).map((item) => ({ jobId: job.jobId, jobStatus: job.status, createdDate: job.createdDate, item }))
    );
    this.dialog
      .open(PreviousJobsModalComponent, { data: { items }, width: '900px', maxWidth: '95vw' })
      .afterClosed()
      .subscribe((result) => {
        if (result?.items?.length) this.itemEntry?.addItems(result.items);
      });
  }

  // --- saving ----------------------------------------------------------------

  /** One builder for Save as Draft, Create and Edit, so the three can never diverge. `status` is left out on edit. */
  private buildPayload(status?: QuoteStatus, note?: string): any {
    const v = this.quoteForm.getRawValue();
    const payload: any = {
      client: v.client,
      attention: v.attention,
      date: v.date,
      quotedDate: v.quotedDate,
      department: v.departments?.[0] ?? null,
      departments: v.departments,
      subject: v.subject,
      currency: v.currency,
      quoteCompany: v.quoteCompany,
      accountingManager: v.accountingManager || undefined,
      closingDate: v.closingDate,
      customerNote: v.customerNote,
      termsAndCondition: v.termsAndCondition,
      paymentTerms: v.paymentTerms,
      deliveryTerms: v.deliveryTerms,
      deliveryLocation: v.deliveryLocation,
      optionalItems: JSON.parse(JSON.stringify(v.optionalItems ?? [])),
    };
    if (status) payload.status = status;

    payload.optionalItems.forEach((option: any) => {
      option.totalDiscount = Number(option.totalDiscount) || 0;
      (option.items || []).forEach((item: any) => {
        (item.itemDetails || []).forEach((detail: any) => {
          // `unitPrice` is a display-only column on the old page; the server rejects it.
          delete detail.unitPrice;
          // An unset supplier must be absent, not '' — the server casts it to an ObjectId.
          if (!detail.supplierId) delete detail.supplierId;
          // Presale estimates may carry an empty image shell. Mongoose treats that shell as
          // an embedded image and then requires fileName/originalname, so omit it entirely.
          if (!detail.image?.fileName || !detail.image?.originalname) delete detail.image;
        });
      });
    });

    if (v.enqId) payload.enqId = v.enqId;
    if (note) {
      payload.saveNote = note;
      if (this.isEdit) payload.editReason = note;
    }
    return payload;
  }

  /** Final action: creates as Work In Progress, or saves the edit; the edit note is optional. */
  submit(): void {
    if (this.quoteForm.invalid) {
      this.quoteForm.markAllAsTouched();
      const firstIncomplete = ([1, 2, 3] as const).find((s) => !this.isStepValid(s));
      if (firstIncomplete) {
        this.step = firstIncomplete;
        const label = ({ 1: 'Details', 2: 'Items', 3: 'Notes & Terms' } as const)[firstIncomplete];
        this.toaster.warning(`Step ${firstIncomplete} (${label}) has fields that still need filling. They are highlighted.`, 'Incomplete');
        if (firstIncomplete === 2) setTimeout(() => this.itemEntry?.revealInvalid());
      }
      this.stepAttempted = true;
      return;
    }

    const edit = this.isEdit;
    if (!edit) {
      this.saveQuotation();
      return;
    }
    const description = edit
      ? this.revisesOnChange
        ? 'This quotation is past the draft stage. If the items, notes, terms or currency changed, the current version is kept as a revision. You can add a note on what changed.'
        : 'You can add a note on what you changed. It is recorded in the quotation history.'
      : '';
    this.confirmDialog
      .open({
        tone: 'approve',
        title: edit ? 'Save changes' : 'Create quotation',
        message: description,
        confirmLabel: edit ? 'Save' : 'Create',
        reason: 'optional',
        reasonLabel: edit ? 'What changed (optional)' : 'Note (optional)',
      })
      .then((result) => {
        if (!result.confirmed) return;

        this.saving = true;
        const comment = result.reason ?? '';
        const request$ = this.quoteService.updateQuotation(this.buildPayload(undefined, comment), this.quote._id);
        request$.subscribe({
          next: () => {
            this.saving = false;
            this.finish();
            this.toaster.success(edit ? 'Quotation updated.' : 'Quotation created.', edit ? 'Updated' : 'Created');
          },
          error: () => (this.saving = false),
        });
      });
  }

  private saveQuotation(): void {
    this.saving = true;
    this.quoteService.saveQuotation(this.buildPayload(QuoteStatus.WorkInProgress)).subscribe({
      next: () => {
        this.saving = false;
        this.finish();
        this.toaster.success('Quotation created.', 'Created');
      },
      error: (error) => {
        this.saving = false;
        const apiError = normalizeApiError(error);
        const fieldMessage = Object.entries(apiError.fieldErrors)
          .flatMap(([field, messages]) => messages.map((message) => `${field}: ${message}`))
          .join('\n');
        this.toaster.error(fieldMessage || apiError.message, 'Unable to create quotation');
      },
    });
  }

  /** Clears the form, closes the drawer and tells the host the data changed. */
  private finish(): void {
    this.resetWizard();
    this.closed.emit();
    this.saved.emit();
  }
}
