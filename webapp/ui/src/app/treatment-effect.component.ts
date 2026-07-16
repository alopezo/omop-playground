import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type * as Plotly from 'plotly.js-dist-min';
import { ApiService, ConceptSetSummary, GcCriterion, GroupComparisonResult, HadesPrepareResult, HadesResult, TreatmentEffectDesign } from './api.service';
import { AppState } from './app-state.service';
import { ExamplesRegistry } from './examples-registry.service';
import { RelativeRiskResult, relativeRisk } from './stats';

const JOURNAL_PALETTE = ['#2c3e50', '#7f8c8d', '#2980b9', '#c0392b', '#27ae60', '#8e44ad'];

type PlotlyModule = typeof Plotly & { default?: typeof Plotly };

async function loadPlotly(): Promise<typeof Plotly> {
  const module = (await import('plotly.js-dist-min')) as PlotlyModule;
  return module.default ?? module;
}

interface TreatmentEffectExampleData {
  dataset?: string;
  gender?: 'M' | 'F' | '';
  baseInclusionNames: string[];
  treatmentNames: string[];
  outcomeNames: string[];
  includeOthers?: boolean;
  design?: TreatmentEffectDesign;
  ensuredConceptSets?: ConceptSetSummary[];
  hadesEligible?: boolean;
}

@Component({
  selector: 'app-treatment-effect',
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-head"><h1>Treatment Effect</h1><button class="clear-btn" (click)="clear()">Clear</button></div>
    <p class="sub">Measure outcomes occurring after a treatment (or other exposure), relative to a base cohort's index date — unlike Group Comparison, order in time matters here.</p>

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
          <li *ngIf="!baseInclusion.length" class="hint">Add at least one requirement — its first occurrence defines the index date.</li>
          <li *ngFor="let c of baseInclusion; let i = index"><span class="dom">{{ c.domain }}</span> {{ c.conceptSetName }}<span *ngIf="i === 0" class="nsub">(index date)</span> <button class="x" (click)="removeBase(i)">×</button></li>
        </ul>
        <p class="basecount-live" *ngIf="baseCountLoading || baseCount !== undefined">
          <ng-container *ngIf="baseCountLoading">Counting patients…</ng-container>
          <ng-container *ngIf="!baseCountLoading">{{ baseCount | number }} patients match this base cohort</ng-container>
        </p>
      </div>

      <!-- Treatments -->
      <div class="panel">
        <h2>Treatments</h2>
        <div class="addrow">
          <input type="text" [(ngModel)]="treatmentName" placeholder="Treatment name (optional)" />
          <select *ngIf="treatmentDomain !== 'Death'" [(ngModel)]="treatmentSetId" (ngModelChange)="treatmentDomain = domainOf($event, treatmentDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="treatmentDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addTreatment()" [disabled]="treatmentDomain !== 'Death' && !treatmentSetId">+ treatment</button>
        </div>
        <ul class="clist">
          <li *ngIf="!treatments.length" class="hint">Add at least one treatment.</li>
          <li *ngFor="let t of treatments; let i = index"><span class="dom">{{ t.domain }}</span> <strong>{{ t.name }}</strong> <button class="x" (click)="removeTreatment(i)">×</button></li>
        </ul>
        <label class="chk"><input type="checkbox" [(ngModel)]="includeOthers" (ngModelChange)="onCriteriaChange()" /> Include group for all other patients</label>
        <label class="chk design-toggle"><input type="checkbox" [(ngModel)]="newUserDesign" (ngModelChange)="onCriteriaChange()" /> New-user active-comparator design</label>
        <div class="design-grid" *ngIf="newUserDesign">
          <label>Washout <input type="number" [(ngModel)]="washoutDays" (ngModelChange)="onCriteriaChange()" /></label>
          <label>Prior observation <input type="number" [(ngModel)]="priorObservationDays" (ngModelChange)="onCriteriaChange()" /></label>
          <label>Risk start <input type="number" [(ngModel)]="riskWindowStartDays" (ngModelChange)="onCriteriaChange()" /></label>
          <label>Risk end <input type="number" [(ngModel)]="riskWindowEndDays" (ngModelChange)="onCriteriaChange()" /></label>
          <label class="chk"><input type="checkbox" [(ngModel)]="excludePriorOutcome" (ngModelChange)="onCriteriaChange()" /> Exclude prior outcome</label>
        </div>
      </div>

      <!-- Subsequent outcomes -->
      <div class="panel">
        <h2>Subsequent outcomes</h2>
        <div class="addrow">
          <input type="text" [(ngModel)]="outName" placeholder="Outcome name (optional)" />
          <select *ngIf="outDomain !== 'Death'" [(ngModel)]="outSetId" (ngModelChange)="outDomain = domainOf($event, outDomain)"><option [ngValue]="undefined">— concept set —</option><option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option></select>
          <select [(ngModel)]="outDomain"><option *ngFor="let d of domains" [value]="d">{{ d }}</option></select>
          <button (click)="addOutcome()" [disabled]="outDomain !== 'Death' && !outSetId">+ outcome</button>
        </div>
        <ul class="clist">
          <li *ngIf="!outcomes.length" class="hint">Add at least one outcome. Only occurrences after the index date count.</li>
          <li *ngFor="let o of outcomes; let i = index"><span class="dom">{{ o.domain }}</span> <strong>{{ o.name }}</strong> <button class="x" (click)="removeOutcome(i)">×</button></li>
        </ul>
      </div>
    </div>

    <div class="actions">
      <button class="save" (click)="run()" [disabled]="!baseInclusion.length || !treatments.length || !outcomes.length || loading">{{ loading ? 'running…' : 'Run report' }}</button>
    </div>

    <p class="gc-figcaption" *ngIf="chartCaption"><strong>Figure 1.</strong> {{ chartCaption }}</p>
    <div #chart class="gc-chart" [style.display]="result ? 'block' : 'none'"></div>

    <div class="gc-result" *ngIf="result">
      <p class="gc-tablecaption"><strong>Table 1.</strong> Subsequent outcome frequency among the base cohort (N&nbsp;=&nbsp;{{ result.basePatientCount | number }}), by patient group.</p>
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
      <p class="gc-tablefoot">Data are No. (%). Outcomes counted only if they occur after {{ newUserDesign ? 'the treatment index date within the risk window' : "the base cohort's index date" }}.</p>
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

    <div class="gc-result" *ngIf="result && hadesResult && hadesEligible">
      <p class="gc-tablecaption"><strong>Table 3.</strong> Relative risk after adjusted analysis of {{ result.groups[0].name }} vs. {{ result.groups[1].name }}.</p>
      <p class="hint">Unlike Tables 1–2, which this app computes live from the raw cohort counts, Table 3 comes from an actual run of the OHDSI <strong>HADES CohortMethod</strong> R package: it matched {{ hadesResult.studyPopulationCount | number }} eligible patients on propensity score down to {{ hadesResult.matchedCount | number }}, and estimated the hazard ratio below. That run happens outside this app (<code>Rscript hades/run_cohortmethod.R</code>) and its result is simply read from disk here.</p>
      <table class="matrix">
        <thead>
          <tr>
            <th>Outcome</th>
            <th class="num">Adjusted RR (95% CI)</th>
            <th class="num">Matched patients</th>
            <th class="num">PS AUC</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{{ result.outcomes.join(', ') }}</td>
            <td class="num">{{ hadesResult.hazardRatio | number:'1.2-2' }} ({{ hadesResult.ci95Low | number:'1.2-2' }}–{{ hadesResult.ci95High | number:'1.2-2' }})</td>
            <td class="num">{{ hadesResult.matchedCount | number }}</td>
            <td class="num">{{ hadesResult.psAuc | number:'1.3-3' }}</td>
          </tr>
        </tbody>
      </table>
      <p class="gc-tablefoot">Adjusted estimate from CohortMethod propensity score matching (target/comparator/outcome cohort IDs {{ hadesResult.targetId }}/{{ hadesResult.comparatorId }}/{{ hadesResult.outcomeId }} in schema {{ hadesResult.resultsSchema }}). CohortMethod reports a hazard ratio; shown here as the adjusted relative effect for the demo comparison.</p>
    </div>

    <div class="panel hades-panel" *ngIf="showHadesPanel && result && newUserDesign">
      <h2>HADES adjusted analysis</h2>
      <p class="hint">CohortMethod propensity score matching on cohorts prepared from this demo design.</p>
      <div class="actions">
        <button (click)="prepareHades()" [disabled]="hadesPreparing">{{ hadesPreparing ? 'preparing…' : 'Prepare HADES cohorts' }}</button>
        <button (click)="refreshHadesResult()" [disabled]="hadesLoading">{{ hadesLoading ? 'checking…' : 'Refresh result' }}</button>
      </div>
      <p class="savemsg" *ngIf="hadesPrepareMsg">{{ hadesPrepareMsg }}</p>

      <ng-container *ngIf="hadesResult; else noHadesResult">
        <table class="matrix hades-table">
          <tbody>
            <tr><th>Hazard ratio</th><td class="num">{{ hadesResult.hazardRatio | number:'1.3-3' }}</td></tr>
            <tr><th>95% CI</th><td class="num">{{ hadesResult.ci95Low | number:'1.3-3' }}–{{ hadesResult.ci95High | number:'1.3-3' }}</td></tr>
            <tr><th>Matched patients</th><td class="num">{{ hadesResult.matchedCount | number }}</td></tr>
            <tr><th>PS AUC</th><td class="num">{{ hadesResult.psAuc | number:'1.3-3' }}</td></tr>
          </tbody>
        </table>
      </ng-container>
      <ng-template #noHadesResult>
        <p class="hint">No HADES result found yet. After preparing cohorts, run:</p>
        <code class="cmd">docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R</code>
      </ng-template>
    </div>
  `,
})
export class TreatmentEffectComponent implements OnInit {
  private api = inject(ApiService);
  private examplesRegistry = inject(ExamplesRegistry);
  state = inject(AppState);
  domains = ['Condition', 'Drug', 'Procedure', 'Measurement', 'Observation', 'Death'];

  @ViewChild('chart', { static: true }) chartRef!: ElementRef<HTMLDivElement>;

  gender: 'M' | 'F' | '' = '';
  baseInclusion: GcCriterion[] = [];
  treatments: GcCriterion[] = [];
  outcomes: GcCriterion[] = [];
  includeOthers = false;
  newUserDesign = false;
  washoutDays = 365;
  priorObservationDays = 365;
  riskWindowStartDays = 0;
  riskWindowEndDays = 1095;
  excludePriorOutcome = true;

  baseSetId?: number; baseDomain = 'Condition';
  treatmentName = ''; treatmentSetId?: number; treatmentDomain = 'Drug';
  outName = ''; outSetId?: number; outDomain = 'Condition';

  result?: GroupComparisonResult;
  chartCaption?: string;
  relativeRisks?: RelativeRiskResult[];
  loading = false;
  hadesResult?: HadesResult;
  hadesEligible = false;
  hadesLoading = false;
  hadesPreparing = false;
  hadesPrepareMsg = '';
  // Manual "Prepare/Refresh HADES cohorts" panel hidden for now — keep the code for later, only Table 3 shows.
  showHadesPanel = false;

  baseCount?: number;
  baseCountLoading = false;
  private baseCountReqId = 0;

  private setName(id?: number) { return this.state.savedSets.find((s) => s.id === id)?.name; }

  clear(): void {
    this.gender = '';
    this.baseInclusion = [];
    this.treatments = [];
    this.outcomes = [];
    this.includeOthers = false;
    this.newUserDesign = false;
    this.washoutDays = 365;
    this.priorObservationDays = 365;
    this.riskWindowStartDays = 0;
    this.riskWindowEndDays = 1095;
    this.excludePriorOutcome = true;
    this.baseSetId = undefined; this.baseDomain = 'Condition';
    this.treatmentName = ''; this.treatmentSetId = undefined; this.treatmentDomain = 'Drug';
    this.outName = ''; this.outSetId = undefined; this.outDomain = 'Condition';
    this.result = undefined;
    this.chartCaption = undefined;
    this.relativeRisks = undefined;
    this.hadesResult = undefined;
    this.hadesEligible = false;
    this.baseCount = undefined;
  }

  ngOnInit(): void {
    const pending = this.examplesRegistry.consumePending('treatment-effect');
    if (pending) this.applyExample(pending);
  }

  private applyExample(data: TreatmentEffectExampleData): void {
    if (data.dataset) this.state.selectedDataset = data.dataset;
    this.gender = data.gender ?? '';
    this.includeOthers = data.includeOthers ?? false;
    this.applyDesign(data.design);
    const sets = data.ensuredConceptSets?.length ? data.ensuredConceptSets : this.state.savedSets;
    const findSet = (name: string) => sets.find((s) => s.name === name) ?? this.state.savedSets.find((s) => s.name === name);
    const toCriterion = (name: string): GcCriterion | undefined => {
      const set = findSet(name);
      if (!set) return undefined;
      return { name: set.name, domain: set.domain ?? 'Condition', savedConceptSetId: set.id, conceptSetName: set.name };
    };

    this.baseInclusion = data.baseInclusionNames.map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.treatments = data.treatmentNames.map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.outcomes = data.outcomeNames.map(toCriterion).filter((c): c is GcCriterion => !!c);
    this.onBaseCriteriaChange();

    // Only the example that matches the hardcoded HADES demo cohorts (celecoxib/diclofenac/
    // GI-bleed) is allowed to surface whatever result currently sits on disk — otherwise it's
    // a stale/mismatched number from a different scenario.
    this.hadesEligible = !!data.hadesEligible;
    if (this.hadesEligible) this.refreshHadesResult();
    else this.hadesResult = undefined;
  }

  private applyDesign(design: TreatmentEffectDesign | undefined): void {
    this.newUserDesign = design?.type === 'new-user-active-comparator' && design.enabled;
    this.washoutDays = design?.washoutDays ?? 365;
    this.priorObservationDays = design?.priorObservationDays ?? 365;
    this.riskWindowStartDays = design?.riskWindowStartDays ?? 0;
    this.riskWindowEndDays = design?.riskWindowEndDays ?? 1095;
    this.excludePriorOutcome = design?.excludePriorOutcome ?? true;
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

  cellFor(g: GroupComparisonResult['groups'][number], outcomeName: string): { count: number; pct: number } {
    return g.outcomeCounts.find((oc) => oc.name === outcomeName) ?? { count: 0, pct: 0 };
  }

  domainOf(id: number | undefined, fallback: string): string {
    const dom = this.state.savedSets.find((s) => s.id === id)?.domain;
    return dom && this.domains.includes(dom) ? dom : fallback;
  }

  onCriteriaChange() {
    this.result = undefined;
    this.chartCaption = undefined;
    this.relativeRisks = undefined;
    this.hadesEligible = false;
    this.hadesResult = undefined;
    if (this.baseInclusion.length && this.treatments.length && this.outcomes.length) this.run();
  }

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
  addTreatment() {
    if (this.treatmentDomain === 'Death') {
      this.treatments.push({ name: this.treatmentName.trim() || 'Death', domain: 'Death' });
      this.treatmentName = '';
      this.onCriteriaChange();
      return;
    }
    if (!this.treatmentSetId) return;
    const nm = this.treatmentName.trim() || this.setName(this.treatmentSetId) || 'treatment';
    this.treatments.push({ name: nm, domain: this.treatmentDomain, savedConceptSetId: this.treatmentSetId });
    this.treatmentName = ''; this.treatmentSetId = undefined;
    this.onCriteriaChange();
  }
  removeTreatment(i: number) {
    this.treatments.splice(i, 1);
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

  prepareHades(): void {
    this.hadesPreparing = true;
    this.hadesPrepareMsg = '';
    this.api.prepareHadesCohorts().subscribe({
      next: (r: HadesPrepareResult) => {
        this.hadesPreparing = false;
        this.hadesPrepareMsg = r.cohorts.map((c) => `${c.cohortDefinitionId}: ${c.count.toLocaleString()}`).join(' · ');
        this.refreshHadesResult();
      },
      error: (e) => {
        this.hadesPreparing = false;
        this.hadesPrepareMsg = 'error: ' + (e?.error?.error ?? e.message);
      },
    });
  }

  refreshHadesResult(): void {
    this.hadesLoading = true;
    this.api.getHadesResult().subscribe({
      next: (r) => {
        this.hadesResult = r.available ? r.result : undefined;
        this.hadesLoading = false;
      },
      error: () => {
        this.hadesResult = undefined;
        this.hadesLoading = false;
      },
    });
  }

  run() {
    if (!this.state.selectedDataset || !this.baseInclusion.length || !this.treatments.length || !this.outcomes.length) return;
    this.loading = true;
    this.result = undefined;
    this.api
      .treatmentEffect({
        dataset: this.state.selectedDataset,
        gender: this.gender,
        baseInclusion: this.baseInclusion,
        treatments: this.treatments,
        includeOthers: this.includeOthers,
        outcomes: this.outcomes,
        design: this.designPayload(),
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

  private designPayload(): TreatmentEffectDesign {
    return {
      type: this.newUserDesign ? 'new-user-active-comparator' : 'base-index',
      enabled: this.newUserDesign,
      washoutDays: this.washoutDays,
      priorObservationDays: this.priorObservationDays,
      riskWindowStartDays: this.riskWindowStartDays,
      riskWindowEndDays: this.riskWindowEndDays,
      excludePriorOutcome: this.excludePriorOutcome,
    };
  }

  private computeRelativeRisks(r: GroupComparisonResult): RelativeRiskResult[] | undefined {
    if (r.groups.length !== 2) return undefined;
    const [exposed, reference] = r.groups;
    return r.outcomes.map((name) => {
      const a = exposed.outcomeCounts.find((oc) => oc.name === name)?.count ?? 0;
      const c = reference.outcomeCounts.find((oc) => oc.name === name)?.count ?? 0;
      return { outcome: name, ...relativeRisk(a, exposed.patientCount, c, reference.patientCount) };
    });
  }

  private chartTitle(result: GroupComparisonResult): string {
    const groupsJoined = result.groups.map((g) => g.name).join(' vs. ');
    const outcomeLabel = result.outcomes.length === 1 ? this.capitalize(result.outcomes[0]) : 'Outcome';
    return `${outcomeLabel} rate after treatment, by patient group: ${groupsJoined} (n = ${result.basePatientCount.toLocaleString()})`;
  }

  private capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  private async renderChart(result: GroupComparisonResult): Promise<void> {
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
