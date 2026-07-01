import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { EXAMPLES } from './examples-data';
import { ExamplesRegistry } from './examples-registry.service';
import { ApiService, ConceptSetSummary } from './api.service';
import { AppState } from './app-state.service';

@Component({
  selector: 'app-examples-page',
  imports: [CommonModule],
  template: `
    <h1>Examples</h1>
    <p class="sub">Ready-made scenarios — click one to jump to its module with everything preconfigured.</p>

    <ul class="examples-list">
      <li *ngFor="let ex of examples" (click)="open(ex)" [class.disabled]="loading">
        <span class="dom">{{ ex.moduleLabel }}</span>
        <strong>{{ ex.title }}</strong>
        <p>{{ ex.description }}</p>
      </li>
    </ul>
    <p class="hint" *ngIf="loading">Preparing example…</p>
    <p class="hint err" *ngIf="error">{{ error }}</p>
  `,
})
export class ExamplesPageComponent {
  private router = inject(Router);
  private registry = inject(ExamplesRegistry);
  private api = inject(ApiService);
  private state = inject(AppState);

  examples = EXAMPLES;
  loading = false;
  error = '';

  open(ex: (typeof EXAMPLES)[number]): void {
    if (this.loading) return;
    this.error = '';

    const finish = (sets: ConceptSetSummary[] = []) => {
      if (ex.data.dataset) this.state.selectedDataset = ex.data.dataset;
      this.registry.setPending(ex.module, { ...ex.data, ensuredConceptSets: sets });
      this.loading = false;
      this.router.navigateByUrl('/' + ex.module);
    };

    if (!ex.data.conceptSets?.length) {
      finish();
      return;
    }

    this.loading = true;
    this.api.ensureConceptSets(ex.data.conceptSets).subscribe({
      next: (sets) => {
        this.state.refreshSets();
        finish(sets);
      },
      error: (e) => {
        this.loading = false;
        this.error = e?.error?.error ?? e.message ?? 'Could not prepare the example.';
      },
    });
  }
}
