import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type * as Plotly from 'plotly.js-dist-min';
import { ApiService, ConceptSetSummary, GcCriterion, GroupComparisonResult } from './api.service';
import { AppState } from './app-state.service';
import { ExamplesRegistry } from './examples-registry.service';
import { RelativeRiskResult, relativeRisk } from './stats';

// Payload que la página de Examples deja para este módulo. Las listas se resuelven por
// NOMBRE de concept set (igual que Treatment Effect): cada nombre debe existir en data.conceptSets.
interface GroupComparisonExampleData {
  dataset?: string;
  gender?: 'M' | 'F' | '';
  baseInclusionNames?: string[];
  groupNames?: string[];
  outcomeNames?: string[];
  includeOthers?: boolean;
  ensuredConceptSets?: ConceptSetSummary[];
}

// Restrained journal-style figure palette and typography: sans-serif, thin black axes,
// no vertical grid, and values printed above each bar.
const JOURNAL_PALETTE = ['#2c3e50', '#7f8c8d', '#2980b9', '#c0392b', '#27ae60', '#8e44ad'];

type PlotlyModule = typeof Plotly & { default?: typeof Plotly };

async function loadPlotly(): Promise<typeof Plotly> {
  const module = (await import('plotly.js-dist-min')) as PlotlyModule;
  return module.default ?? module;
}

@Component({
  selector: 'app-group-comparison',
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-head"><h1>Group Comparison</h1><button class="clear-btn" (click)="clear()">Clear</button></div>
    <p class="sub">Split a base cohort into groups and measure outcome frequencies across them — timeless, no ordering between group and outcome. For exposure→outcome analysis where timing matters, use Treatment Effect.</p>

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

      <!-- Groups -->
      <div class="panel">
        <h2>Groups</h2>
        <div class="addrow">
          <input type="text" [(ngModel)]="groupName" placeholder="Group name (optional)" />
          <select *ngIf="groupDomain !== 'Death'" [(ngModel)]="groupSetId" (ngModelChange)="groupDomain = domainOf($event, groupDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="groupDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addGroup()" [disabled]="groupDomain !== 'Death' && !groupSetId">+ group</button>
        </div>
        <ul class="clist">
          <li *ngIf="!groups.length" class="hint">Add at least one group.</li>
          <li *ngFor="let g of groups; let i = index"><span class="dom">{{ g.domain }}</span> <strong>{{ g.name }}</strong> <button class="x" (click)="removeGroup(i)">×</button></li>
        </ul>
        <label class="chk"><input type="checkbox" [(ngModel)]="includeOthers" (ngModelChange)="onCriteriaChange()" /> Include group for all other patients</label>
      </div>

      <!-- Outcomes -->
      <div class="panel">
        <h2>Outcomes to measure</h2>
        <div class="addrow">
          <input type="text" [(ngModel)]="outName" placeholder="Outcome name (optional)" />
          <select *ngIf="outDomain !== 'Death'" [(ngModel)]="outSetId" (ngModelChange)="outDomain = domainOf($event, outDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="outDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addOutcome()" [disabled]="outDomain !== 'Death' && !outSetId">+ outcome</button>
        </div>
        <ul class="clist">
          <li *ngIf="!outcomes.length" class="hint">Add at least one outcome.</li>
          <li *ngFor="let o of outcomes; let i = index"><span class="dom">{{ o.domain }}</span> <strong>{{ o.name }}</strong> <button class="x" (click)="removeOutcome(i)">×</button></li>
        </ul>
      </div>
    </div>

    <div class="actions">
      <button class="save" (click)="run()" [disabled]="!groups.length || !outcomes.length || loading">{{ loading ? 'running…' : 'Run report' }}</button>
    </div>

    <p class="gc-figcaption" *ngIf="chartCaption"><strong>Figure 1.</strong> {{ chartCaption }}</p>
    <div #chart class="gc-chart" [style.display]="result ? 'block' : 'none'"></div>

    <div class="gc-result" *ngIf="result">
      <p class="gc-tablecaption"><strong>Table 1.</strong> Outcome frequency among the base cohort (N&nbsp;=&nbsp;{{ result.basePatientCount | number }}), by patient group.</p>
      <table class="matrix">
        <thead>
          <tr>
            <th>Outcome</th>
            <th class="num" *ngFor="let g of result.groups">{{ g.name }}<span class="nsub">(n&nbsp;=&nbsp;{{ g.patientCount | number }})</span></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let o of result.outcomes">
            <td>{{ o }}</td>
            <td class="num" *ngFor="let g of result.groups">{{ cellFor(g, o).count | number }} ({{ cellFor(g, o).pct }}%)</td>
          </tr>
        </tbody>
      </table>
      <p class="gc-tablefoot">Data are No. (%).</p>
    </div>

    <div class="gc-result" *ngIf="relativeRisks?.length">
      <p class="gc-tablecaption"><strong>Table 2.</strong> Relative risk of {{ result!.groups[0].name }} vs. {{ result!.groups[1].name }}.</p>
      <table class="matrix">
        <thead>
          <tr><th>Outcome</th><th class="num">RR (95% CI)</th><th class="num">P</th></tr>
        </thead>
        <tbody>
          <tr *ngFor="let s of relativeRisks">
            <td>{{ s.outcome }}</td>
            <td class="num">{{ s.rr | number:'1.2-2' }} ({{ s.ciLow | number:'1.2-2' }}–{{ s.ciHigh | number:'1.2-2' }})</td>
            <td class="num">{{ s.p < 0.001 ? '<0.001' : (s.p | number:'1.3-3') }}</td>
          </tr>
        </tbody>
      </table>
      <p class="gc-tablefoot">RR &lt; 1 favors {{ result!.groups[0].name }}; RR &gt; 1 favors {{ result!.groups[1].name }}. CI = confidence interval.</p>
    </div>
  `,
})
export class GroupComparisonComponent implements OnInit {
  private api = inject(ApiService);
  private examplesRegistry = inject(ExamplesRegistry);
  state = inject(AppState);
  domains = ['Condition', 'Drug', 'Procedure', 'Measurement', 'Observation', 'Death'];

  // static: true porque el div ya no está detrás de un *ngIf — evita la carrera de esperar el próximo tick.
  @ViewChild('chart', { static: true }) chartRef!: ElementRef<HTMLDivElement>;

  gender: 'M' | 'F' | '' = '';
  baseInclusion: GcCriterion[] = [];
  groups: GcCriterion[] = [];
  outcomes: GcCriterion[] = [];
  includeOthers = false;

  baseSetId?: number; baseDomain = 'Condition';
  groupName = ''; groupSetId?: number; groupDomain = 'Drug';
  outName = ''; outSetId?: number; outDomain = 'Condition';

  result?: GroupComparisonResult;
  chartCaption?: string;
  relativeRisks?: RelativeRiskResult[];
  loading = false;

  baseCount?: number;
  baseCountLoading = false;
  private baseCountReqId = 0;

  private setName(id?: number) { return this.state.savedSets.find((s) => s.id === id)?.name; }

  clear(): void {
    this.gender = '';
    this.baseInclusion = [];
    this.groups = [];
    this.outcomes = [];
    this.includeOthers = false;
    this.baseSetId = undefined; this.baseDomain = 'Condition';
    this.groupName = ''; this.groupSetId = undefined; this.groupDomain = 'Drug';
    this.outName = ''; this.outSetId = undefined; this.outDomain = 'Condition';
    this.result = undefined;
    this.chartCaption = undefined;
    this.relativeRisks = undefined;
    this.baseCount = undefined;
  }

  ngOnInit(): void {
    const pending = this.examplesRegistry.consumePending('group-comparison');
    if (pending) this.applyExample(pending);
  }

  // Aplica un ejemplo: fija dataset/género y resuelve base/grupos/outcomes por nombre de concept set
  // (ensuredConceptSets primero, luego los ya guardados). Al final dispara el reporte vía onBaseCriteriaChange.
  private applyExample(data: GroupComparisonExampleData): void {
    if (data.dataset) this.state.selectedDataset = data.dataset;
    this.gender = data.gender ?? '';
    this.includeOthers = data.includeOthers ?? false;
    const sets = data.ensuredConceptSets?.length ? data.ensuredConceptSets : this.state.savedSets;
    const findSet = (name: string) => sets.find((s) => s.name === name) ?? this.state.savedSets.find((s) => s.name === name);
    const toCriterion = (name: string): GcCriterion | undefined => {
      // "Death" es un criterio especial de dominio Death (tabla death real, sin concept set) —
      // no lo resolvemos contra el viejo concept set "Death" (dominio Observation, sin datos ahí).
      if (name === 'Death') return { name: 'Death', domain: 'Death' };
      const set = findSet(name);
      if (!set) return undefined;
      return { name: set.name, domain: set.domain ?? 'Condition', savedConceptSetId: set.id, conceptSetName: set.name };
    };

    this.baseInclusion = (data.baseInclusionNames ?? []).map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.groups = (data.groupNames ?? []).map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.outcomes = (data.outcomeNames ?? []).map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.onBaseCriteriaChange();
  }

  // Cuenta cuántos pacientes matchean solo los criterios de la cohorte base (género + requirements),
  // independiente de correr el reporte completo — se dispara al tocar esos criterios.
  private refreshBaseCount(): void {
    if (!this.state.selectedDataset) return;
    const reqId = ++this.baseCountReqId;
    this.baseCountLoading = true;
    this.api
      .cohortSelect({ dataset: this.state.selectedDataset, gender: this.gender, inclusion: this.baseInclusion, exclusion: [] })
      .subscribe({
        next: (r) => {
          if (reqId !== this.baseCountReqId) return; // respuesta vieja, una más reciente ya está en vuelo
          this.baseCount = r.total;
          this.baseCountLoading = false;
        },
        error: () => {
          if (reqId !== this.baseCountReqId) return;
          this.baseCountLoading = false;
        },
      });
  }

  // La tabla se pivotea a filas=outcome / columnas=grupo (estilo "Table 1" de tableone/gtsummary);
  // busca la celda de un grupo para un outcome dado, con fallback si el backend no la trajo.
  cellFor(g: GroupComparisonResult['groups'][number], outcomeName: string): { count: number; pct: number } {
    return g.outcomeCounts.find((oc) => oc.name === outcomeName) ?? { count: 0, pct: 0 };
  }

  // Auto-completa el dominio desde el concept set elegido (si es uno soportado).
  domainOf(id: number | undefined, fallback: string): string {
    const dom = this.state.savedSets.find((s) => s.id === id)?.domain;
    return dom && this.domains.includes(dom) ? dom : fallback;
  }

  // Cualquier cambio a los criterios invalida el resultado corrido y, si ya hay suficiente
  // para correr (grupos + outcomes), dispara el reporte de nuevo — el query es rápido.
  onCriteriaChange() {
    this.result = undefined;
    this.chartCaption = undefined;
    this.relativeRisks = undefined;
    if (this.groups.length && this.outcomes.length) this.run();
  }

  // Además de invalidar el reporte, estos dos también cambian de qué "cohorte base" se trata,
  // así que recalculan el conteo en vivo del panel.
  onBaseCriteriaChange() {
    this.onCriteriaChange();
    this.refreshBaseCount();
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
  addGroup() {
    if (this.groupDomain === 'Death') {
      this.groups.push({ name: this.groupName.trim() || 'Death', domain: 'Death' });
      this.groupName = '';
      this.onCriteriaChange();
      return;
    }
    if (!this.groupSetId) return;
    const nm = this.groupName.trim() || this.setName(this.groupSetId) || 'group';
    this.groups.push({ name: nm, domain: this.groupDomain, savedConceptSetId: this.groupSetId });
    this.groupName = ''; this.groupSetId = undefined;
    this.onCriteriaChange();
  }
  removeGroup(i: number) {
    this.groups.splice(i, 1);
    this.onCriteriaChange();
  }
  addOutcome() {
    if (this.outDomain === 'Death') {
      this.outcomes.push({ name: this.outName.trim() || 'Death', domain: 'Death' });
      this.outName = '';
      this.onCriteriaChange();
      return;
    }
    if (!this.outSetId) return;
    const nm = this.outName.trim() || this.setName(this.outSetId) || 'outcome';
    this.outcomes.push({ name: nm, domain: this.outDomain, savedConceptSetId: this.outSetId });
    this.outName = ''; this.outSetId = undefined;
    this.onCriteriaChange();
  }
  removeOutcome(i: number) {
    this.outcomes.splice(i, 1);
    this.onCriteriaChange();
  }

  run() {
    if (!this.state.selectedDataset || !this.groups.length || !this.outcomes.length) return;
    this.loading = true;
    this.result = undefined;
    this.api
      .groupComparison({
        dataset: this.state.selectedDataset,
        gender: this.gender,
        baseInclusion: this.baseInclusion,
        groups: this.groups,
        includeOthers: this.includeOthers,
        outcomes: this.outcomes,
      })
      .subscribe({
        next: (r) => {
          this.result = r;
          this.chartCaption = this.chartTitle(r);
          this.relativeRisks = this.computeRelativeRisks(r);
          this.loading = false;
          this.renderChart(r);
        },
        error: () => (this.loading = false),
      });
  }

  // Riesgo relativo grupo[0] (expuesto) vs. grupo[1] (referencia), uno por outcome — solo tiene
  // sentido con exactamente 2 grupos (el 2x2 A/B/C/D clásico de exposición→outcome).
  private computeRelativeRisks(r: GroupComparisonResult): RelativeRiskResult[] | undefined {
    if (r.groups.length !== 2) return undefined;
    const [exposed, reference] = r.groups;
    return r.outcomes.map((name) => {
      const a = exposed.outcomeCounts.find((oc) => oc.name === name)?.count ?? 0;
      const c = reference.outcomeCounts.find((oc) => oc.name === name)?.count ?? 0;
      return { outcome: name, ...relativeRisk(a, exposed.patientCount, c, reference.patientCount) };
    });
  }

  // Pie de figura estilo paper: nombra el/los outcome(s), los grupos comparados y el tamaño de la cohorte base.
  private chartTitle(result: GroupComparisonResult): string {
    const groupsJoined = result.groups.map((g) => g.name).join(' vs. ');
    const outcomeLabel = result.outcomes.length === 1 ? this.capitalize(result.outcomes[0]) : 'Outcome';
    return `${outcomeLabel} rate by patient group: ${groupsJoined} (n = ${result.basePatientCount.toLocaleString()})`;
  }

  private capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  private async renderChart(result: GroupComparisonResult): Promise<void> {
    // Force display synchronously here because Angular applies the template binding during change
    // detection. If Plotly is cached, the import can resolve before the container is visible.
    this.chartRef.nativeElement.style.display = 'block';
    const PlotlyLib = await loadPlotly();
    const groupNames = result.groups.map((g) => g.name);
    const maxPct = Math.max(0, ...result.groups.flatMap((g) => g.outcomeCounts.map((oc) => oc.pct)));

    const traces: Partial<Plotly.Data>[] = result.outcomes.map((name, i) => ({
      type: 'bar',
      name,
      x: groupNames,
      y: result.groups.map((g) => g.outcomeCounts.find((oc) => oc.name === name)?.pct ?? 0),
      text: result.groups.map((g) => `${g.outcomeCounts.find((oc) => oc.name === name)?.pct ?? 0}%`),
      textposition: 'outside',
      textfont: { size: 10, family: 'Arial, Helvetica, sans-serif', color: '#111827' },
      cliponaxis: false,
      marker: { color: JOURNAL_PALETTE[i % JOURNAL_PALETTE.length], line: { color: '#111827', width: 0.75 } },
    }));

    const layout: Partial<Plotly.Layout> = {
      barmode: 'group',
      bargap: 0.3,
      bargroupgap: 0.1,
      font: { family: 'Arial, Helvetica, sans-serif', size: 12, color: '#111827' },
      margin: { l: 55, r: 15, t: result.outcomes.length > 1 ? 40 : 15, b: 45 },
      height: 340,
      plot_bgcolor: '#fff',
      paper_bgcolor: '#fff',
      showlegend: result.outcomes.length > 1,
      legend: { orientation: 'h', x: 0, y: 1.18, font: { size: 11 } },
      xaxis: { showgrid: false, zeroline: false, linecolor: '#111827', linewidth: 1, ticks: 'outside', tickcolor: '#111827' },
      yaxis: {
        title: { text: 'Patients (%)' },
        range: [0, Math.max(10, maxPct * 1.15)],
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
