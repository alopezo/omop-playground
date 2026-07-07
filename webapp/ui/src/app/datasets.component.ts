import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { ApiService, DatasetSummary } from './api.service';
import { AppState } from './app-state.service';
import { GenderPieComponent } from './gender-pie.component';
import { TopCodesGridComponent } from './top-codes-grid.component';

@Component({
  selector: 'app-datasets',
  imports: [CommonModule, GenderPieComponent, TopCodesGridComponent],
  template: `
    <h1>Datasets</h1>
    <p class="sub">CDM data sources available in this instance. Vocabulary is shared.</p>
    <table class="ds-table">
      <thead><tr><th>Dataset</th><th>CDM schema</th><th class="num">Persons</th><th></th></tr></thead>
      <tbody>
        <tr *ngFor="let d of state.datasets" [class.sel]="d.key === state.selectedDataset">
          <td>{{ d.label }}</td>
          <td class="mono">{{ d.cdmSchema }}</td>
          <td class="num">{{ d.persons | number }}</td>
          <td class="ctr">
            <button (click)="state.selectedDataset = d.key" [disabled]="d.key === state.selectedDataset">
              {{ d.key === state.selectedDataset ? 'active' : 'select' }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>

    <div class="panel ds-summary" *ngIf="summaryLoading || summary">
      <h2>{{ activeLabel() }} — overview</h2>
      <ng-container *ngIf="summaryLoading">Loading…</ng-container>
      <ng-container *ngIf="!summaryLoading && summary">
        <div class="ds-stats">
          <div class="stat"><span class="stat-value">{{ summary.personCount | number }}</span><span class="stat-label">Persons</span></div>
          <div class="stat"><span class="stat-value">{{ summary.dateRange.minDate ?? '—' }} → {{ summary.dateRange.maxDate ?? '—' }}</span><span class="stat-label">Date range</span></div>
          <div class="stat"><span class="stat-value">{{ summary.longitudinal.multiEventPatients | number }}</span><span class="stat-label">Patients with ≥2 events (longitudinal)</span></div>
        </div>

        <h3>Events by domain</h3>
        <table class="ds-domain-table">
          <tbody>
            <tr *ngFor="let d of summary.domainCounts | keyvalue">
              <td>{{ d.key }}</td>
              <td class="num">{{ d.value | number }}</td>
            </tr>
          </tbody>
        </table>

        <p class="hint">
          {{ summary.longitudinal.zeroEventPatients | number }} patients with no events ·
          {{ summary.longitudinal.singleEventPatients | number }} with exactly one ·
          {{ summary.longitudinal.multiEventPatients | number }} with two or more
          (avg {{ summary.longitudinal.avgEventsPerActivePatient }} per patient with data, max {{ summary.longitudinal.maxEventsForOnePatient }}).
        </p>

        <h3>Gender &amp; age</h3>
        <div class="breakdowns">
          <div class="bd">
            <app-gender-pie [counts]="summary.genderCounts"></app-gender-pie>
          </div>
          <div class="bd">
            <h4>By age (decade)</h4>
            <div *ngFor="let d of summary.ageBuckets" class="bar">
              <span class="lbl">{{ d.decade }}s</span>
              <span class="track"><span class="fill" [style.width.%]="d.n / maxAgeBucketN() * 100"></span></span>
              <span class="num">{{ d.n | number }}</span>
            </div>
          </div>
        </div>
        <p class="hint">Age computed as of the dataset's latest recorded date ({{ summary.ageRefYear }}), not "today".</p>

        <app-top-codes-grid [topCodes]="summary.topCodes"></app-top-codes-grid>
      </ng-container>
    </div>
  `,
})
export class DatasetsComponent implements OnInit, OnDestroy {
  state = inject(AppState);
  private api = inject(ApiService);

  summary?: DatasetSummary;
  summaryLoading = false;
  private datasetChangeSub?: Subscription;

  ngOnInit(): void {
    this.loadSummary(this.state.selectedDataset);
    this.datasetChangeSub = this.state.datasetChange$.subscribe((key) => this.loadSummary(key));
  }

  ngOnDestroy(): void {
    this.datasetChangeSub?.unsubscribe();
  }

  activeLabel(): string {
    return this.state.datasets.find((d) => d.key === this.state.selectedDataset)?.label ?? '';
  }

  maxAgeBucketN(): number {
    return Math.max(1, ...(this.summary?.ageBuckets ?? []).map((d) => d.n));
  }

  private loadSummary(key: string | undefined): void {
    this.summary = undefined;
    if (!key) return;
    this.summaryLoading = true;
    this.api.datasetSummary(key).subscribe({
      next: (s) => { this.summary = s; this.summaryLoading = false; },
      error: () => { this.summaryLoading = false; },
    });
  }
}
