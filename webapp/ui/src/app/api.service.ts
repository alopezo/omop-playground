import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface Dataset {
  key: string;
  label: string;
  cdmSchema: string;
  persons: number;
}

export interface TopCode {
  conceptId: number;
  conceptName: string;
  vocabularyId: string;
  conceptCode: string;
  count: number;
}

export interface GenderCount {
  gender: string;
  n: number;
}

export interface InactiveCode {
  criterionName: string;
  domain: string;
  conceptId: number;
  conceptName: string;
  vocabularyId: string;
  conceptCode: string;
  invalidReason: string;
  count: number;
  replacementConceptId: number | null;
  replacementConceptName: string | null;
}

export interface DatasetSummary {
  personCount: number;
  dateRange: { minDate: string | null; maxDate: string | null };
  domainCounts: Record<string, number>;
  genderCounts: GenderCount[];
  ageBuckets: { decade: number; n: number }[];
  ageRefYear: number;
  topCodes: Record<string, TopCode[]>;
  longitudinal: {
    zeroEventPatients: number;
    singleEventPatients: number;
    multiEventPatients: number;
    avgEventsPerActivePatient: number;
    maxEventsForOnePatient: number;
  };
}

export interface Concept {
  concept_id: number;
  concept_name: string;
  concept_code: string;
  domain_id: string;
  vocabulary_id: string;
  concept_class_id: string;
  standard_concept: string | null;
  invalid_reason: string | null;
}

export interface ConceptSearchOpts {
  domain?: string;
  vocabulary?: string;
  standardOnly?: boolean;
  limit?: number;
}

// Ítem de concept set alineado al modelo OMOP/Atlas.
export interface CsItem {
  conceptId: number;
  conceptName?: string;
  domainId?: string;
  vocabularyId?: string;
  // Solo viene poblado al cargar un set existente (getConceptSet) — WebAPI codifica "válido"
  // como el string "V" (nunca null), a diferencia de Concept.invalid_reason (null = válido).
  invalidReason?: string;
  isExcluded: boolean;
  includeDescendants: boolean;
  includeMapped: boolean;
}

export interface ConceptSetSummary {
  id: number;
  name: string;
  modifiedDate?: number;
  domain?: string | null;
}

export interface ResolveResult {
  total: number;
  concepts: Concept[];
  truncated: boolean;
}

export interface EclExpandResult {
  total: number;
  tooMany: boolean;
  limit: number;
  concepts: { conceptId: number; conceptName: string; conceptCode: string }[];
  mappedCount: number;
  unmappedCount: number;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  getDatasets(): Observable<Dataset[]> {
    return this.http.get<Dataset[]>('/api/datasets');
  }

  datasetDateRange(key: string): Observable<{ minDate: string | null; maxDate: string | null }> {
    return this.http.get<{ minDate: string | null; maxDate: string | null }>(`/api/datasets/${key}/date-range`);
  }

  datasetSummary(key: string): Observable<DatasetSummary> {
    return this.http.get<DatasetSummary>(`/api/datasets/${key}/summary`);
  }

  searchConcepts(q: string, opts: ConceptSearchOpts = {}): Observable<Concept[]> {
    let params = new HttpParams().set('q', q);
    if (opts.domain) params = params.set('domain', opts.domain);
    if (opts.vocabulary) params = params.set('vocabulary', opts.vocabulary);
    if (opts.standardOnly) params = params.set('standardOnly', 'true');
    if (opts.limit) params = params.set('limit', String(opts.limit));
    return this.http.get<Concept[]>('/api/concepts', { params });
  }

  resolve(items: CsItem[]): Observable<ResolveResult> {
    return this.http.post<ResolveResult>('/api/conceptsets/resolve', { items });
  }

  listConceptSets(): Observable<ConceptSetSummary[]> {
    return this.http.get<ConceptSetSummary[]>('/api/conceptsets');
  }

  ensureConceptSets(sets: { name: string; domain?: string; items: CsItem[] }[]): Observable<ConceptSetSummary[]> {
    return this.http.post<ConceptSetSummary[]>('/api/conceptsets/ensure', { sets });
  }

  getConceptSet(id: number): Observable<{ id: number; name: string; items: CsItem[] }> {
    return this.http.get<{ id: number; name: string; items: CsItem[] }>(`/api/conceptsets/${id}`);
  }

  createConceptSet(name: string, items: CsItem[]): Observable<{ id: number; name: string }> {
    return this.http.post<{ id: number; name: string }>('/api/conceptsets', { name, items });
  }

  updateConceptSet(id: number, name: string, items: CsItem[]): Observable<{ ok: boolean }> {
    return this.http.put<{ ok: boolean }>(`/api/conceptsets/${id}`, { name, items });
  }

  deleteConceptSet(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`/api/conceptsets/${id}`);
  }

  expandEcl(ecl: string): Observable<EclExpandResult> {
    return this.http.post<EclExpandResult>('/api/ecl/expand', { ecl });
  }

  cohortSelect(criteria: CohortCriteria): Observable<CohortResult> {
    return this.http.post<CohortResult>('/api/cohorts/select', criteria);
  }

  groupComparison(req: GroupComparisonReq): Observable<GroupComparisonResult> {
    return this.http.post<GroupComparisonResult>('/api/report/group-comparison', req);
  }

  longitudinal(req: LongitudinalReq): Observable<LongitudinalResult> {
    return this.http.post<LongitudinalResult>('/api/report/longitudinal', req);
  }

  treatmentEffect(req: TreatmentEffectReq): Observable<GroupComparisonResult> {
    return this.http.post<GroupComparisonResult>('/api/report/treatment-effect', req);
  }

  prepareHadesCohorts(): Observable<HadesPrepareResult> {
    return this.http.post<HadesPrepareResult>('/api/hades/prepare-cohorts', {});
  }

  getHadesResult(): Observable<HadesResultResponse> {
    return this.http.get<HadesResultResponse>('/api/hades/result');
  }
}

export interface GcCriterion {
  name?: string;
  domain: string;
  savedConceptSetId?: number;
  conceptSetName?: string;
}

export interface GroupComparisonReq {
  dataset: string;
  gender?: 'M' | 'F' | '';
  baseInclusion: GcCriterion[];
  groups: GcCriterion[];
  includeOthers: boolean;
  outcomes: GcCriterion[];
}

export interface TreatmentEffectReq {
  dataset: string;
  gender?: 'M' | 'F' | '';
  baseInclusion: GcCriterion[];
  treatments: GcCriterion[];
  includeOthers: boolean;
  outcomes: GcCriterion[];
  design?: TreatmentEffectDesign;
}

export interface TreatmentEffectDesign {
  type: 'base-index' | 'new-user-active-comparator';
  enabled: boolean;
  washoutDays?: number;
  priorObservationDays?: number;
  riskWindowStartDays?: number;
  riskWindowEndDays?: number;
  excludePriorOutcome?: boolean;
}

export interface HadesPrepareResult {
  cohorts: { cohortDefinitionId: number; name: string; count: number }[];
}

export interface HadesResult {
  targetId: number;
  comparatorId: number;
  outcomeId: number;
  cdmSchema: string;
  resultsSchema: string;
  studyPopulationCount: number;
  matchedCount: number;
  psAuc: number;
  hazardRatio: number;
  ci95Low: number;
  ci95High: number;
}

export interface HadesResultResponse {
  available: boolean;
  result?: HadesResult;
  path: string;
}

export interface GroupComparisonResult {
  basePatientCount: number;
  outcomes: string[];
  groups: { name: string; patientCount: number; outcomeCounts: { name: string; count: number; pct: number }[] }[];
}

export interface EventCriterion {
  domain: string;
  savedConceptSetId?: number;
  conceptSetName?: string; // solo display
}

export interface CohortCriteria {
  dataset: string;
  gender?: 'M' | 'F' | '';
  minAge?: number | null;
  maxAge?: number | null;
  inclusion: EventCriterion[];
  exclusion: EventCriterion[];
}

export interface CohortResult {
  total: number;
  byGender: GenderCount[];
  byDecade: { decade: number; n: number }[];
  topCodes: Record<string, TopCode[]>;
  inactiveCodes: InactiveCode[];
  inactivePatientCount: number;
}

export type Granularity = 'year' | 'month' | 'day';

export interface LongitudinalReq {
  dataset: string;
  gender?: 'M' | 'F' | '';
  baseInclusion: EventCriterion[];
  startDate: string;
  endDate: string;
  granularity: Granularity;
  measure: 'incidence' | 'prevalence';
  events: GcCriterion[];
}

export interface LongitudinalResult {
  basePatientCount: number;
  granularity: Granularity;
  buckets: string[];
  series: { name: string; counts: number[]; pct: number[] }[];
}
