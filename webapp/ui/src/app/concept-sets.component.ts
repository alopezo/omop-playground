import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, debounceTime, switchMap } from 'rxjs';
import { ApiService, Concept, CsItem, EclExpandResult, ResolveResult } from './api.service';
import { AppState } from './app-state.service';

@Component({
  selector: 'app-concept-sets',
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-head"><h1>Concept Sets</h1><button class="clear-btn" (click)="clearAll()">Clear</button></div>
    <p class="sub">Search the vocabulary and build reusable concept sets (with descendants, mapped concepts, exclusions) — saved to WebAPI, shared with Atlas.</p>
    <div class="cols">
      <div class="search panel">
        <h2>Search concepts</h2>
        <div class="row">
          <input type="text" [(ngModel)]="query" (ngModelChange)="onQueryChange()" placeholder="Name or code…" />
          <select [(ngModel)]="domain" (ngModelChange)="onQueryChange()">
            <option *ngFor="let dom of domains" [value]="dom">{{ dom || 'all domains' }}</option>
          </select>
          <label class="chk"><input type="checkbox" [(ngModel)]="standardOnly" (ngModelChange)="onQueryChange()" /> standard only</label>
        </div>
        <p class="hint" *ngIf="loading">Searching…</p>
        <table *ngIf="results.length">
          <tbody>
            <tr *ngFor="let c of results">
              <td>
                <div class="cname">{{ c.concept_name }}</div>
                <div class="cmeta mono">{{ c.concept_code }} · {{ c.vocabulary_id }} · {{ c.domain_id }}{{ c.standard_concept === 'S' ? ' · ✓std' : '' }}</div>
              </td>
              <td class="ctr"><button (click)="addToSet(c)" [disabled]="inSet(c)">{{ inSet(c) ? '✓' : '+' }}</button></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="builder panel">
        <h2>Concept set <span class="atlas">↔ Atlas</span></h2>
        <div class="sets">
          <select #setSel (change)="onLoadSet(setSel.value)">
            <option value="">— load existing —</option>
            <option *ngFor="let s of state.savedSets" [value]="s.id" [selected]="s.id === currentSetId">{{ s.name }}</option>
          </select>
          <button (click)="newSet()">new</button>
          <button (click)="openEcl()">+ from ECL</button>
        </div>
        <input class="csname" type="text" [(ngModel)]="csName" placeholder="Concept set name" />
        <p class="hint" *ngIf="!items.length">Add concepts with “+” from the search.</p>
        <table *ngIf="items.length" class="items">
          <thead><tr><th>Concept</th><th>desc</th><th>map</th><th>excl</th><th></th></tr></thead>
          <tbody>
            <tr *ngFor="let it of items; let i = index" [class.excl]="it.isExcluded">
              <td>
                <div class="cname" [class.inactive]="isWebapiInactive(it.invalidReason)">{{ it.conceptName }}</div>
                <div class="cmeta mono">{{ it.vocabularyId }} · {{ it.domainId }}</div>
              </td>
              <td class="ctr"><input type="checkbox" [(ngModel)]="it.includeDescendants" (ngModelChange)="preview()" /></td>
              <td class="ctr"><input type="checkbox" [(ngModel)]="it.includeMapped" (ngModelChange)="preview()" /></td>
              <td class="ctr"><input type="checkbox" [(ngModel)]="it.isExcluded" (ngModelChange)="preview()" /></td>
              <td class="ctr"><button class="x" (click)="removeItem(i)">×</button></td>
            </tr>
          </tbody>
        </table>
        <div class="resolved" *ngIf="items.length">
          <strong *ngIf="resolving">resolving…</strong>
          <strong *ngIf="!resolving && resolved">{{ resolved.total | number }} concepts resolved</strong>
          <span class="trunc" *ngIf="resolved?.truncated">(showing first {{ resolved!.concepts.length }})</span>
        </div>
        <div class="actions" *ngIf="items.length">
          <button class="save" (click)="save()" [disabled]="!csName.trim() || !dirty">Save</button>
          <button class="danger" *ngIf="currentSetId" (click)="deleteSet()" [disabled]="deleting">{{ deleting ? 'deleting…' : 'Delete' }}</button>
          <span class="savemsg">{{ saveMsg }}</span>
        </div>
        <button class="toggle-resolved" *ngIf="resolved?.concepts?.length" (click)="showResolved = !showResolved">
          {{ showResolved ? 'Hide resolved concepts' : 'View resolved concepts' }}
        </button>
        <div class="preview" *ngIf="showResolved && resolved?.concepts?.length">
          <table>
            <thead><tr><th>Concept</th><th>Code</th><th>Vocabulary</th><th>Domain</th></tr></thead>
            <tbody>
              <tr *ngFor="let c of resolved!.concepts | slice:0:visibleResolvedCount" [class.inactive]="!!c.invalid_reason">
                <td>{{ c.concept_name }}</td>
                <td class="mono">{{ c.concept_code }}</td>
                <td>{{ c.vocabulary_id }}</td>
                <td>{{ c.domain_id }}</td>
              </tr>
            </tbody>
          </table>
          <button class="load-more" *ngIf="visibleResolvedCount < resolved!.concepts.length" (click)="visibleResolvedCount = visibleResolvedCount + 100">
            Load more… ({{ visibleResolvedCount | number }} of {{ resolved!.concepts.length | number }})
          </button>
        </div>
      </div>
    </div>

    <div class="modal-backdrop" *ngIf="eclOpen" (click)="closeEcl()">
      <div class="modal" (click)="$event.stopPropagation()">
        <h2>New concept set from ECL</h2>
        <p class="hint">Paste an ECL expression (built elsewhere). It's expanded via SnowstormLite; each resulting SNOMED concept becomes one included item. Max {{ eclLimit | number }} members.</p>
        <textarea class="ecl-input" [(ngModel)]="eclText" (ngModelChange)="onEclTextChange()" rows="4" placeholder="< 404684003 |Clinical finding (finding)| : 246075003 |Causative agent| = << 75032006 |Klebsiella|"></textarea>
        <div class="actions">
          <button (click)="testEcl()" [disabled]="!eclText.trim() || eclTesting">{{ eclTesting ? 'testing…' : 'Test' }}</button>
          <span class="ecl-count" *ngIf="eclResult" [class.err]="eclResult.tooMany">
            <ng-container *ngIf="eclResult.tooMany">{{ eclResult.total | number }} members — over the {{ eclResult.limit | number }} limit, narrow the ECL</ng-container>
            <ng-container *ngIf="!eclResult.tooMany">{{ eclResult.total | number }} members · {{ eclResult.mappedCount | number }} in vocabulary<span *ngIf="eclResult.unmappedCount"> · {{ eclResult.unmappedCount | number }} skipped (not loaded)</span></ng-container>
          </span>
          <span class="ecl-count err" *ngIf="eclError">{{ eclError }}</span>
        </div>
        <ng-container *ngIf="eclResult && !eclResult.tooMany && eclResult.mappedCount">
          <input class="csname" type="text" [(ngModel)]="eclName" placeholder="Concept set name" />
          <div class="ecl-flags">
            <label class="chk"><input type="checkbox" [(ngModel)]="eclDescendants" /> include descendants for all members</label>
            <label class="chk"><input type="checkbox" [(ngModel)]="eclMapped" /> map to source codes for all members</label>
          </div>
        </ng-container>
        <div class="actions modal-foot">
          <button class="save" (click)="createFromEcl()" [disabled]="!canCreateEcl() || eclCreating">{{ eclCreating ? 'creating…' : 'Create in WebAPI' }}</button>
          <button (click)="closeEcl()">Cancel</button>
        </div>
      </div>
    </div>
  `,
})
export class ConceptSetsComponent implements OnInit {
  private api = inject(ApiService);
  state = inject(AppState);

  query = '';
  domain = '';
  standardOnly = true;
  results: Concept[] = [];
  loading = false;
  domains = ['', 'Condition', 'Drug', 'Procedure', 'Measurement', 'Observation'];
  private search$ = new Subject<string>();

  csName = '';
  currentSetId?: number;
  items: CsItem[] = [];
  resolved?: ResolveResult;
  resolving = false;
  showResolved = false;
  visibleResolvedCount = 100;
  saveMsg = '';
  deleting = false;
  // Cambios sin guardar: el botón Save se deshabilita si el estado actual coincide con el último
  // guardado/cargado. Se compara contra un snapshot (nombre + flags de cada ítem), así retocar
  // algo y volverlo a dejar como estaba vuelve a deshabilitar Save.
  private cleanSnapshot = this.snapshot();
  private resolve$ = new Subject<void>();

  private snapshot(): string {
    return JSON.stringify({
      n: this.csName.trim(),
      i: this.items.map((it) => [it.conceptId, it.isExcluded, it.includeDescendants, it.includeMapped]),
    });
  }
  private markClean(): void { this.cleanSnapshot = this.snapshot(); }
  get dirty(): boolean { return this.snapshot() !== this.cleanSnapshot; }

  // Diálogo "new from ECL".
  eclOpen = false;
  eclText = '';
  eclName = '';
  eclTesting = false;
  eclCreating = false;
  eclDescendants = false;
  eclMapped = false;
  eclError = '';
  eclLimit = 1000;
  eclResult?: EclExpandResult;

  // WebAPI codifica "válido" como el string "V" (nunca null) — a diferencia de
  // Concept.invalid_reason (null = válido, usado en la tabla de resueltos de abajo).
  isWebapiInactive(invalidReason: string | undefined): boolean {
    return !!invalidReason && invalidReason !== 'V';
  }

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(250), switchMap((q) => this.api.searchConcepts(q, { domain: this.domain || undefined, standardOnly: this.standardOnly, limit: 50 })))
      .subscribe((r) => { this.results = r; this.loading = false; });
    this.resolve$
      .pipe(debounceTime(250), switchMap(() => this.api.resolve(this.items)))
      .subscribe((r) => { this.resolved = r; this.resolving = false; this.visibleResolvedCount = 100; });
  }

  onQueryChange(): void {
    if (this.query.trim().length < 2) { this.results = []; this.loading = false; return; }
    this.loading = true;
    this.search$.next(this.query.trim());
  }

  inSet(c: Concept): boolean { return this.items.some((i) => i.conceptId === c.concept_id); }
  addToSet(c: Concept): void {
    if (this.inSet(c)) return;
    this.items.push({ conceptId: c.concept_id, conceptName: c.concept_name, domainId: c.domain_id, vocabularyId: c.vocabulary_id, isExcluded: false, includeDescendants: true, includeMapped: false });
    this.preview();
  }
  removeItem(i: number): void { this.items.splice(i, 1); this.preview(); }
  preview(): void {
    if (!this.items.length) { this.resolved = undefined; return; }
    this.resolving = true;
    this.resolve$.next();
  }
  onLoadSet(val: string): void { const id = Number(val); if (id) this.loadSet(id); }
  loadSet(id: number): void {
    this.api.getConceptSet(id).subscribe((cs) => { this.currentSetId = cs.id; this.csName = cs.name; this.items = cs.items; this.markClean(); this.preview(); });
  }
  newSet(): void { this.currentSetId = undefined; this.csName = ''; this.items = []; this.resolved = undefined; this.saveMsg = ''; this.markClean(); }
  // Clear del tab: además del builder (newSet) resetea la búsqueda de conceptos.
  clearAll(): void { this.query = ''; this.results = []; this.loading = false; this.newSet(); }
  save(): void {
    if (!this.csName.trim() || !this.items.length) return;
    this.saveMsg = 'saving…';
    if (this.currentSetId) {
      this.api.updateConceptSet(this.currentSetId, this.csName.trim(), this.items).subscribe({
        next: () => { this.saveMsg = 'saved ✓ (visible in Atlas)'; this.markClean(); this.state.refreshSets(); },
        error: (e) => (this.saveMsg = 'error: ' + (e?.error?.error ?? e.message)),
      });
    } else {
      this.api.createConceptSet(this.csName.trim(), this.items).subscribe({
        next: (r) => { this.currentSetId = r.id; this.saveMsg = 'created ✓ (visible in Atlas)'; this.markClean(); this.state.refreshSets(); },
        error: (e) => (this.saveMsg = 'error: ' + (e?.error?.error ?? e.message)),
      });
    }
  }
  deleteSet(): void {
    if (!this.currentSetId) return;
    if (!confirm(`Delete concept set "${this.csName}"? This also removes it from Atlas — anything using it (saved cohorts, examples) will break.`)) return;
    this.deleting = true;
    this.api.deleteConceptSet(this.currentSetId).subscribe({
      next: () => { this.deleting = false; this.newSet(); this.state.refreshSets(); },
      error: (e) => { this.deleting = false; this.saveMsg = 'error: ' + (e?.error?.error ?? e.message); },
    });
  }

  openEcl(): void {
    this.eclOpen = true;
    this.eclText = '';
    this.eclName = '';
    this.eclResult = undefined;
    this.eclError = '';
    this.eclDescendants = false;
    this.eclMapped = false;
  }
  closeEcl(): void { this.eclOpen = false; }
  onEclTextChange(): void { this.eclResult = undefined; this.eclError = ''; }
  testEcl(): void {
    if (!this.eclText.trim()) return;
    this.eclTesting = true;
    this.eclResult = undefined;
    this.eclError = '';
    this.api.expandEcl(this.eclText.trim()).subscribe({
      next: (r) => { this.eclResult = r; this.eclTesting = false; },
      error: (e) => { this.eclTesting = false; this.eclError = e?.error?.error ?? e.message ?? 'ECL error'; },
    });
  }
  canCreateEcl(): boolean {
    return !!this.eclResult && !this.eclResult.tooMany && this.eclResult.mappedCount > 0 && !!this.eclName.trim();
  }
  createFromEcl(): void {
    if (!this.canCreateEcl() || !this.eclResult) return;
    const items: CsItem[] = this.eclResult.concepts.map((c) => ({
      conceptId: c.conceptId,
      isExcluded: false,
      includeDescendants: this.eclDescendants,
      includeMapped: this.eclMapped,
    }));
    this.eclCreating = true;
    this.api.createConceptSet(this.eclName.trim(), items).subscribe({
      next: (r) => {
        this.eclCreating = false;
        this.eclOpen = false;
        this.state.refreshSets();
        this.loadSet(r.id);
      },
      error: (e) => { this.eclCreating = false; this.eclError = 'error: ' + (e?.error?.error ?? e.message); },
    });
  }
}
