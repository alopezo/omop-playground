import { Component, ElementRef, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import type * as Plotly from 'plotly.js-dist-min';
import { ApiService, ConceptSetSummary, GcCriterion, Granularity, LongitudinalResult } from './api.service';
import { AppState } from './app-state.service';
import { ExamplesRegistry } from './examples-registry.service';

const JOURNAL_PALETTE = ['#2c3e50', '#7f8c8d', '#2980b9', '#c0392b', '#27ae60', '#8e44ad'];

type PlotlyModule = typeof Plotly & { default?: typeof Plotly };

async function loadPlotly(): Promise<typeof Plotly> {
  const module = (await import('plotly.js-dist-min')) as PlotlyModule;
  return module.default ?? module;
}

interface LongitudinalExampleData {
  dataset?: string;
  gender?: 'M' | 'F' | '';
  baseInclusion?: GcCriterion[];
  startDate?: string;
  endDate?: string;
  granularity?: Granularity;
  measure?: 'incidence' | 'prevalence';
  eventNames: string[];
  ensuredConceptSets?: ConceptSetSummary[];
}

@Component({
  selector: 'app-longitudinal',
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="page-head"><h1>Longitudinal</h1><button class="clear-btn" (click)="clear()">Clear</button></div>
    <p class="sub">Track incidence or prevalence of events over time in a base cohort, comparing curves side by side. See <a routerLink="/examples">Examples</a> for ready-made scenarios.</p>

    <div class="gc-grid">
      <!-- Base cohort -->
      <div class="panel">
        <h2>Base cohort</h2>
        <label>Gender
          <select [(ngModel)]="gender" (ngModelChange)="onBaseCriteriaChange()">
            <option value="">Any</option>
            <option value="F">Female</option>
            <option value="M">Male</option>
          </select>
        </label>
        <div class="addrow">
          <select *ngIf="baseDomain !== 'Death'" [(ngModel)]="baseSetId" (ngModelChange)="baseDomain = domainOf($event, baseDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="baseDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addBase()" [disabled]="baseDomain !== 'Death' && !baseSetId">+ requirement</button>
        </div>
        <ul class="clist">
          <li *ngIf="!baseInclusion.length" class="hint">No requirements — base = all patients.</li>
          <li *ngFor="let c of baseInclusion; let i = index"><span class="dom">{{ c.domain }}</span> {{ c.conceptSetName }} <button class="x" (click)="removeBase(i)">×</button></li>
        </ul>
        <p class="basecount-live" *ngIf="baseCountLoading || baseCount !== undefined">
          <ng-container *ngIf="baseCountLoading">Counting patients…</ng-container>
          <ng-container *ngIf="!baseCountLoading">{{ baseCount | number }} patients match this base cohort</ng-container>
        </p>
      </div>

      <!-- Time period -->
      <div class="panel">
        <h2>Time period</h2>
        <div class="addrow">
          <label>Start <input type="date" [(ngModel)]="startDate" (change)="onCriteriaChange()" /></label>
          <label>End <input type="date" [(ngModel)]="endDate" (change)="onCriteriaChange()" /></label>
        </div>
        <label>Granularity
          <select [(ngModel)]="granularity" (ngModelChange)="onCriteriaChange()">
            <option value="year">Year</option>
            <option value="month">Month</option>
            <option value="day">Day</option>
          </select>
        </label>
      </div>

      <!-- Events to track -->
      <div class="panel">
        <h2>Events to track</h2>
        <label>Measure
          <select [(ngModel)]="measure" (ngModelChange)="onCriteriaChange()">
            <option value="incidence">Incidence (new cases per period)</option>
            <option value="prevalence">Prevalence (any case per period)</option>
          </select>
        </label>
        <div class="addrow">
          <input type="text" [(ngModel)]="eventName" placeholder="Event name (optional)" />
          <select *ngIf="eventDomain !== 'Death'" [(ngModel)]="eventSetId" (ngModelChange)="eventDomain = domainOf($event, eventDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="eventDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addEvent()" [disabled]="eventDomain !== 'Death' && !eventSetId">+ event</button>
        </div>
        <ul class="clist">
          <li *ngIf="!events.length" class="hint">Add at least one event.</li>
          <li *ngFor="let e of events; let i = index"><span class="dom">{{ e.domain }}</span> <strong>{{ e.name }}</strong> <button class="x" (click)="removeEvent(i)">×</button></li>
        </ul>
      </div>
    </div>

    <div class="actions">
      <button class="save" (click)="run()" [disabled]="!events.length || loading">{{ loading ? 'running…' : 'Run report' }}</button>
    </div>

    <p class="gc-figcaption" *ngIf="chartCaption"><strong>Figure 1.</strong> {{ chartCaption }}</p>
    <div #chart class="gc-chart" [style.display]="result ? 'block' : 'none'"></div>

    <div class="gc-result" *ngIf="result">
      <p class="gc-tablecaption"><strong>Table 1.</strong> {{ measure === 'incidence' ? 'Incidence' : 'Prevalence' }} by {{ result.granularity }}, among the base cohort (N&nbsp;=&nbsp;{{ result.basePatientCount | number }}).</p>
      <table class="matrix">
        <thead>
          <tr>
            <th>{{ result.granularity | titlecase }}</th>
            <th class="num" *ngFor="let s of result.series">{{ s.name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let b of result.buckets | slice:0:visibleBucketCount; let i = index">
            <td>{{ b }}</td>
            <td class="num" *ngFor="let s of result.series">{{ s.counts[i] | number }} ({{ s.pct[i] | number:'1.0-3' }}%)</td>
          </tr>
        </tbody>
      </table>
      <button class="load-more" *ngIf="visibleBucketCount < result.buckets.length" (click)="visibleBucketCount = visibleBucketCount + 100">
        Load more… ({{ visibleBucketCount | number }} of {{ result.buckets.length | number }})
      </button>
      <p class="gc-tablefoot">Data are No. (%) of the base cohort.</p>
    </div>
  `,
})
export class LongitudinalComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private examplesRegistry = inject(ExamplesRegistry);
  state = inject(AppState);
  domains = ['Condition', 'Drug', 'Procedure', 'Measurement', 'Observation', 'Death'];
  private datasetChangeSub?: Subscription;

  @ViewChild('chart', { static: true }) chartRef!: ElementRef<HTMLDivElement>;

  gender: 'M' | 'F' | '' = '';
  baseInclusion: GcCriterion[] = [];
  baseSetId?: number; baseDomain = 'Condition';

  startDate = '2022-01-01';
  endDate = '2023-12-31';
  granularity: Granularity = 'month';

  measure: 'incidence' | 'prevalence' = 'incidence';
  events: GcCriterion[] = [];
  eventName = ''; eventSetId?: number; eventDomain = 'Condition';

  result?: LongitudinalResult;
  chartCaption?: string;
  loading = false;
  visibleBucketCount = 100;

  baseCount?: number;
  baseCountLoading = false;
  private baseCountReqId = 0;

  clear(): void {
    this.gender = '';
    this.baseInclusion = [];
    this.baseSetId = undefined; this.baseDomain = 'Condition';
    this.granularity = 'month';
    this.measure = 'incidence';
    this.events = [];
    this.eventName = ''; this.eventSetId = undefined; this.eventDomain = 'Condition';
    this.result = undefined;
    this.chartCaption = undefined;
    this.baseCount = undefined;
    // Vuelve las fechas al rango real del dataset activo (mismo criterio que al entrar sin ejemplo).
    this.applyDatasetDateRange(this.state.selectedDataset);
  }

  // Examples resolve events by name so they keep working if a concept set is deleted and
  // recreated with a different id.
  private applyExample(data: LongitudinalExampleData): void {
    if (data.dataset) this.state.selectedDataset = data.dataset;
    this.gender = data.gender ?? '';
    this.baseInclusion = [...(data.baseInclusion ?? [])];
    if (data.startDate) this.startDate = data.startDate;
    if (data.endDate) this.endDate = data.endDate;
    if (data.granularity) this.granularity = data.granularity;
    if (data.measure) this.measure = data.measure;
    const sets = data.ensuredConceptSets?.length ? data.ensuredConceptSets : this.state.savedSets;
    this.events = data.eventNames
      .map((name) => sets.find((s) => s.name === name) ?? this.state.savedSets.find((s) => s.name === name))
      .filter((s): s is NonNullable<typeof s> => !!s)
      .map((s) => ({ name: s.name, domain: s.domain ?? 'Condition', savedConceptSetId: s.id }));
    this.onBaseCriteriaChange();
  }

  ngOnInit(): void {
    // Si venimos de /examples, el preset ya trae su propio rango de fechas — no lo pisamos con el
    // auto-detectado del dataset.
    const pending = this.examplesRegistry.consumePending('longitudinal');
    if (pending) {
      this.applyExample(pending);
    } else {
      this.applyDatasetDateRange(this.state.selectedDataset);
    }
    // También reacciona si el dataset cambia mientras el usuario está en esta vista (o llega ya
    // seleccionado por otra vista antes de que este componente exista, vía el valor inicial de arriba).
    this.datasetChangeSub = this.state.datasetChange$.subscribe((key) => this.applyDatasetDateRange(key));
  }

  ngOnDestroy(): void {
    this.datasetChangeSub?.unsubscribe();
  }

  private applyDatasetDateRange(key: string | undefined): void {
    if (!key) return;
    this.api.datasetDateRange(key).subscribe((r) => {
      if (r.minDate) this.startDate = r.minDate;
      if (r.maxDate) this.endDate = r.maxDate;
      this.onCriteriaChange();
    });
  }

  private setName(id?: number) { return this.state.savedSets.find((s) => s.id === id)?.name; }

  domainOf(id: number | undefined, fallback: string): string {
    const dom = this.state.savedSets.find((s) => s.id === id)?.domain;
    return dom && this.domains.includes(dom) ? dom : fallback;
  }

  onCriteriaChange() {
    this.result = undefined;
    this.chartCaption = undefined;
    if (this.events.length) this.run();
  }

  onBaseCriteriaChange() {
    this.onCriteriaChange();
    this.refreshBaseCount();
  }

  private refreshBaseCount(): void {
    if (!this.state.selectedDataset) return;
    const reqId = ++this.baseCountReqId;
    this.baseCountLoading = true;
    this.api
      .cohortSelect({ dataset: this.state.selectedDataset, gender: this.gender, inclusion: this.baseInclusion, exclusion: [] })
      .subscribe({
        next: (r) => {
          if (reqId !== this.baseCountReqId) return;
          this.baseCount = r.total;
          this.baseCountLoading = false;
        },
        error: () => {
          if (reqId !== this.baseCountReqId) return;
          this.baseCountLoading = false;
        },
      });
  }

  addBase() {
    if (this.baseDomain === 'Death') {
      this.baseInclusion.push({ domain: 'Death' });
      this.onBaseCriteriaChange();
      return;
    }
    if (!this.baseSetId) return;
    this.baseInclusion.push({ domain: this.baseDomain, savedConceptSetId: this.baseSetId, conceptSetName: this.setName(this.baseSetId) });
    this.baseSetId = undefined;
    this.onBaseCriteriaChange();
  }
  removeBase(i: number) {
    this.baseInclusion.splice(i, 1);
    this.onBaseCriteriaChange();
  }

  addEvent() {
    if (this.eventDomain === 'Death') {
      this.events.push({ name: this.eventName.trim() || 'Death', domain: 'Death' });
      this.eventName = '';
      this.onCriteriaChange();
      return;
    }
    if (!this.eventSetId) return;
    const nm = this.eventName.trim() || this.setName(this.eventSetId) || 'event';
    this.events.push({ name: nm, domain: this.eventDomain, savedConceptSetId: this.eventSetId });
    this.eventName = ''; this.eventSetId = undefined;
    this.onCriteriaChange();
  }
  removeEvent(i: number) {
    this.events.splice(i, 1);
    this.onCriteriaChange();
  }

  run() {
    if (!this.state.selectedDataset || !this.events.length) return;
    this.loading = true;
    this.result = undefined;
    this.api
      .longitudinal({
        dataset: this.state.selectedDataset,
        gender: this.gender,
        baseInclusion: this.baseInclusion,
        startDate: this.startDate,
        endDate: this.endDate,
        granularity: this.granularity,
        measure: this.measure,
        events: this.events,
      })
      .subscribe({
        next: (r) => {
          this.result = r;
          this.chartCaption = this.chartTitle(r);
          this.visibleBucketCount = 100;
          this.loading = false;
          this.renderChart(r);
        },
        error: () => (this.loading = false),
      });
  }

  private chartTitle(r: LongitudinalResult): string {
    const label = this.measure === 'incidence' ? 'Incidence' : 'Prevalence';
    const names = r.series.map((s) => s.name).join(', ');
    return `${label} of ${names} by ${r.granularity}, among the base cohort (N = ${r.basePatientCount.toLocaleString()}).`;
  }

  private async renderChart(result: LongitudinalResult): Promise<void> {
    this.chartRef.nativeElement.style.display = 'block';
    const PlotlyLib = await loadPlotly();

    const maxPct = Math.max(0, ...result.series.flatMap((s) => s.pct));

    const traces: Partial<Plotly.Data>[] = result.series.map((s, i) => ({
      type: 'scatter',
      mode: 'lines+markers',
      name: s.name,
      x: result.buckets,
      y: s.pct,
      hovertemplate: '%{x}<br>%{y:.3f}%<extra>' + s.name + '</extra>',
      line: { color: JOURNAL_PALETTE[i % JOURNAL_PALETTE.length], width: 2 },
      marker: { color: JOURNAL_PALETTE[i % JOURNAL_PALETTE.length], size: 5 },
    }));

    const layout: Partial<Plotly.Layout> = {
      font: { family: 'Arial, Helvetica, sans-serif', size: 12, color: '#111827' },
      margin: { l: 55, r: 15, t: result.series.length > 1 ? 40 : 15, b: 45 },
      height: 340,
      plot_bgcolor: '#fff',
      paper_bgcolor: '#fff',
      showlegend: result.series.length > 1,
      legend: { orientation: 'h', x: 0, y: 1.18, font: { size: 11 } },
      xaxis: { showgrid: false, zeroline: false, linecolor: '#111827', linewidth: 1, ticks: 'outside', tickcolor: '#111827' },
      yaxis: {
        title: { text: 'Patients (%)' },
        // Scale to the real data maximum with padding. Large cohorts can have fractional incidence
        // values, and Plotly's autorange can otherwise collapse to an unhelpful range.
        range: [0, maxPct > 0 ? maxPct * 1.15 : 1],
        showgrid: true,
        gridcolor: '#e5e7eb',
        zeroline: false,
        linecolor: '#111827',
        linewidth: 1,
        ticks: 'outside',
        tickcolor: '#111827',
      },
    };

    PlotlyLib.newPlot(this.chartRef.nativeElement, traces, layout, { displayModeBar: false, responsive: true });
  }
}
