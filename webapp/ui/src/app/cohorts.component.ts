import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, EventCriterion, CohortResult } from './api.service';
import { AppState } from './app-state.service';
import { GenderPieComponent } from './gender-pie.component';
import { TopCodesGridComponent } from './top-codes-grid.component';

@Component({
  selector: 'app-cohorts',
  imports: [CommonModule, FormsModule, GenderPieComponent, TopCodesGridComponent],
  template: `
    <h1>Cohorts</h1>
    <p class="sub">Define a cohort by demographics and event criteria, and see its patient count and demographic breakdown.</p>
    <div class="panel">
      <div class="demo row">
        <label>Gender
          <select [(ngModel)]="cohGender">
            <option value="">Any</option>
            <option value="F">Female</option>
            <option value="M">Male</option>
          </select>
        </label>
        <label>Min age at index <input type="number" [(ngModel)]="cohMinAge" min="0" /></label>
        <label>Max age at index <input type="number" [(ngModel)]="cohMaxAge" min="0" /></label>
      </div>
      <p class="note">Age is computed <strong>at the index event</strong> — the person's first event matching the entry criterion (the first inclusion criterion), following OMOP convention. Not age “today”.</p>

      <div class="addcrit row">
        <label *ngIf="newCritDomain !== 'Death'">Concept set
          <select [(ngModel)]="newCritSetId" (ngModelChange)="onSetChange($event)">
            <option [ngValue]="undefined">— choose —</option>
            <option *ngFor="let s of state.savedSets" [ngValue]="s.id">{{ s.name }}</option>
          </select>
        </label>
        <label>Domain
          <select [(ngModel)]="newCritDomain">
            <option *ngFor="let dom of domains" [value]="dom">{{ dom }}</option>
          </select>
        </label>
        <label>Role
          <select [(ngModel)]="newCritKind">
            <option value="inclusion">include</option>
            <option value="exclusion">exclude</option>
          </select>
        </label>
        <button (click)="addCriterion()" [disabled]="newCritDomain !== 'Death' && !newCritSetId">+ criterion</button>
      </div>

      <div class="crit-lists">
        <div class="crit-col">
          <h3>Inclusion <span class="muted">(1st = entry event · must meet all)</span></h3>
          <p class="hint" *ngIf="!inclusion.length">No criteria. Add at least one.</p>
          <ul>
            <li *ngFor="let c of inclusion; let i = index">
              <span class="dom">{{ c.domain }}</span> {{ c.conceptSetName }}
              <span class="entry" *ngIf="i === 0">entry</span>
              <button class="x" (click)="removeCriterion('inclusion', i)">×</button>
            </li>
          </ul>
        </div>
        <div class="crit-col">
          <h3>Exclusion</h3>
          <p class="hint" *ngIf="!exclusion.length">—</p>
          <ul>
            <li *ngFor="let c of exclusion; let i = index">
              <span class="dom">{{ c.domain }}</span> {{ c.conceptSetName }}
              <button class="x" (click)="removeCriterion('exclusion', i)">×</button>
            </li>
          </ul>
        </div>
      </div>

      <div class="actions">
        <button class="save" (click)="generateCohort()" [disabled]="!inclusion.length || cohLoading">{{ cohLoading ? 'generating…' : 'Generate cohort' }}</button>
      </div>

      <div class="cohres" *ngIf="cohResult">
        <div class="total">{{ cohResult.total | number }} <span>patients</span></div>
        <div class="breakdowns">
          <div class="bd">
            <app-gender-pie [counts]="cohResult.byGender"></app-gender-pie>
          </div>
          <div class="bd">
            <h4>By age at index (decade)</h4>
            <div *ngFor="let d of cohResult.byDecade" class="bar">
              <span class="lbl">{{ d.decade }}s</span>
              <span class="track"><span class="fill" [style.width.%]="d.n / maxDecadeN() * 100"></span></span>
              <span class="num">{{ d.n | number }}</span>
            </div>
          </div>
        </div>

        <app-top-codes-grid [topCodes]="cohResult.topCodes"></app-top-codes-grid>
      </div>
    </div>
  `,
})
export class CohortsComponent {
  private api = inject(ApiService);
  state = inject(AppState);

  domains = ['Condition', 'Drug', 'Procedure', 'Measurement', 'Observation', 'Death'];
  cohGender: 'M' | 'F' | '' = '';
  cohMinAge: number | null = null;
  cohMaxAge: number | null = null;
  inclusion: EventCriterion[] = [];
  exclusion: EventCriterion[] = [];
  newCritSetId?: number;
  newCritDomain = 'Condition';
  newCritKind: 'inclusion' | 'exclusion' = 'inclusion';
  cohResult?: CohortResult;
  cohLoading = false;

  onSetChange(id?: number): void {
    const dom = this.state.savedSets.find((s) => s.id === id)?.domain;
    if (dom && this.domains.includes(dom)) this.newCritDomain = dom;
  }

  addCriterion(): void {
    if (this.newCritDomain === 'Death') {
      (this.newCritKind === 'inclusion' ? this.inclusion : this.exclusion).push({ domain: 'Death' });
      return;
    }
    if (!this.newCritSetId) return;
    const set = this.state.savedSets.find((s) => s.id === this.newCritSetId);
    const crit: EventCriterion = { domain: this.newCritDomain, savedConceptSetId: this.newCritSetId, conceptSetName: set?.name };
    (this.newCritKind === 'inclusion' ? this.inclusion : this.exclusion).push(crit);
  }
  removeCriterion(kind: 'inclusion' | 'exclusion', i: number): void {
    (kind === 'inclusion' ? this.inclusion : this.exclusion).splice(i, 1);
  }
  generateCohort(): void {
    if (!this.state.selectedDataset || !this.inclusion.length) return;
    this.cohLoading = true;
    this.cohResult = undefined;
    this.api
      .cohortSelect({ dataset: this.state.selectedDataset, gender: this.cohGender, minAge: this.cohMinAge, maxAge: this.cohMaxAge, inclusion: this.inclusion, exclusion: this.exclusion })
      .subscribe({ next: (r) => { this.cohResult = r; this.cohLoading = false; }, error: () => (this.cohLoading = false) });
  }
  maxDecadeN(): number { return Math.max(1, ...(this.cohResult?.byDecade ?? []).map((d) => d.n)); }
}
