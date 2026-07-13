import { CsItem } from './api.service';

// Central examples catalog: each example points to a destination module and carries the payload
// that module knows how to apply.
export interface Example {
  module: string;
  moduleLabel: string;
  title: string;
  description: string;
  data: ExampleData;
}

export interface ExampleConceptSet {
  name: string;
  domain: string;
  items: CsItem[];
}

export interface ExampleData {
  dataset?: string;
  conceptSets?: ExampleConceptSet[];
  // Treatment Effect only: whether this example's design matches the HADES demo cohorts
  // (celecoxib/diclofenac/GI-bleed, cohort_definition_id 9001/9002/9003), so Table 3 /
  // the HADES panel are allowed to show whatever result is currently on disk.
  hadesEligible?: boolean;
  [key: string]: any;
}

export const EXAMPLES: Example[] = [
  {
    module: 'longitudinal',
    moduleLabel: 'Longitudinal',
    title: 'Chronic conditions, 2000–2020',
    description: 'Yearly incidence of three common chronic conditions (Asthma, Dementia, COPD) across the whole base cohort.',
    data: {
      dataset: 'cdm_danish',
      gender: '',
      baseInclusion: [],
      startDate: '2000-01-01',
      endDate: '2020-01-01',
      granularity: 'year',
      measure: 'incidence',
      eventNames: ['Asthma', 'Dementia', 'COPD'],
      conceptSets: [
        {
          name: 'Asthma',
          domain: 'Condition',
          items: [{ conceptId: 317009, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Dementia',
          domain: 'Condition',
          items: [{ conceptId: 4182210, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'COPD',
          domain: 'Condition',
          items: [{ conceptId: 255573, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
      ],
    },
  },
  {
    module: 'treatment-effect',
    moduleLabel: 'Treatment Effect',
    title: 'GI bleeding after celecoxib vs diclofenac',
    description: 'Reproduce the OHDSI training example: compare gastrointestinal bleeding after celecoxib initiation versus diclofenac initiation in the Eunomia GiBleed dataset.',
    data: {
      dataset: 'cdm',
      gender: '',
      baseInclusionNames: ['Celecoxib or diclofenac'],
      treatmentNames: ['Celecoxib', 'Diclofenac'],
      outcomeNames: ['GI bleed'],
      includeOthers: false,
      design: {
        type: 'new-user-active-comparator',
        enabled: true,
        washoutDays: 365,
        priorObservationDays: 365,
        riskWindowStartDays: 0,
        riskWindowEndDays: 1095,
        excludePriorOutcome: true,
      },
      hadesEligible: true,
      conceptSets: [
        {
          name: 'Celecoxib or diclofenac',
          domain: 'Drug',
          items: [
            { conceptId: 1118084, isExcluded: false, includeDescendants: true, includeMapped: true },
            { conceptId: 1124300, isExcluded: false, includeDescendants: true, includeMapped: true },
          ],
        },
        {
          name: 'Celecoxib',
          domain: 'Drug',
          items: [{ conceptId: 1118084, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Diclofenac',
          domain: 'Drug',
          items: [{ conceptId: 1124300, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'GI bleed',
          domain: 'Condition',
          items: [{ conceptId: 192671, isExcluded: false, includeDescendants: true, includeMapped: false }],
        },
      ],
    },
  },
  {
    module: 'treatment-effect',
    moduleLabel: 'Treatment Effect',
    title: 'Breast cancer prevention after BRCA1 mutation',
    description: 'Among patients with a detected BRCA1 mutation, compare subsequent breast cancer rates for patients receiving prevention medication vs all other patients.',
    data: {
      dataset: 'cdm_hospital',
      gender: '',
      baseInclusionNames: ['BRCA1 mutation'],
      treatmentNames: ['Breast cancer prevention medication'],
      outcomeNames: ['breast cancer'],
      includeOthers: true,
      design: { type: 'base-index', enabled: false },
      conceptSets: [
        {
          name: 'BRCA1 mutation',
          domain: 'Measurement',
          items: [{ conceptId: 4135410, isExcluded: false, includeDescendants: true, includeMapped: false }],
        },
        {
          name: 'Breast cancer prevention medication',
          domain: 'Drug',
          items: [
            { conceptId: 1348265, isExcluded: false, includeDescendants: true, includeMapped: true },
            { conceptId: 1436678, isExcluded: false, includeDescendants: true, includeMapped: true },
            { conceptId: 1513103, isExcluded: false, includeDescendants: true, includeMapped: true },
          ],
        },
        {
          name: 'breast cancer',
          domain: 'Condition',
          items: [{ conceptId: 4112853, isExcluded: false, includeDescendants: true, includeMapped: false }],
        },
      ],
    },
  },
  {
    module: 'group-comparison',
    moduleLabel: 'Group Comparison',
    title: 'Antibiotic choice in acute bacterial sinusitis',
    description:
      'Among patients with acute bacterial sinusitis, compare later chronic sinusitis between those treated with amoxicillin (± clavulanate) vs penicillin V. Timeless prevalence comparison — groups are not mutually exclusive and no ordering between antibiotic and outcome is enforced (contrast with Treatment Effect).',
    data: {
      dataset: 'cdm',
      gender: '',
      baseInclusionNames: ['Acute bacterial sinusitis'],
      groupNames: ['Amoxicillin (± clavulanate)', 'Penicillin V'],
      outcomeNames: ['Chronic sinusitis'],
      includeOthers: false,
      conceptSets: [
        {
          name: 'Acute bacterial sinusitis',
          domain: 'Condition',
          items: [{ conceptId: 4294548, isExcluded: false, includeDescendants: true, includeMapped: false }],
        },
        {
          name: 'Amoxicillin (± clavulanate)',
          domain: 'Drug',
          items: [{ conceptId: 1713332, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Penicillin V',
          domain: 'Drug',
          items: [{ conceptId: 1729720, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Chronic sinusitis',
          domain: 'Condition',
          items: [{ conceptId: 257012, isExcluded: false, includeDescendants: true, includeMapped: false }],
        },
      ],
    },
  },
  {
    module: 'group-comparison',
    moduleLabel: 'Group Comparison',
    title: 'Mortality after COVID-19 by comorbidity',
    description:
      'Among patients diagnosed with COVID-19, compare death rates for those who also have diabetes, hypertension, or obesity against everyone else. "Death" is the special Death-domain outcome, backed directly by the OMOP death table.',
    data: {
      dataset: 'cdm_hospital',
      gender: '',
      baseInclusionNames: ['COVID Diagnosis'],
      groupNames: ['Diabetes Mellitus', 'Hypertension', 'Obesity SCT'],
      outcomeNames: ['Death'],
      includeOthers: true,
      conceptSets: [
        {
          name: 'COVID Diagnosis',
          domain: 'Condition',
          items: [{ conceptId: 320651, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Diabetes Mellitus',
          domain: 'Condition',
          items: [{ conceptId: 201820, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Hypertension',
          domain: 'Condition',
          items: [{ conceptId: 316866, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
        {
          name: 'Obesity SCT',
          domain: 'Condition',
          items: [{ conceptId: 433736, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
      ],
    },
  },
  {
    module: 'cohorts',
    moduleLabel: 'Cohorts',
    title: 'Historical code resolution (humerus X-ray)',
    description:
      'Build a cohort from the current standard concept for a humerus X-ray. Its concept set has "map to source codes" enabled, which pulls in an old, now-retired SNOMED code ("Radiography of humerus") that patients are still coded with — see "Inactive codes in your criteria" for how many.',
    data: {
      dataset: 'cdm',
      gender: '',
      inclusionNames: ['Humerus X-ray'],
      conceptSets: [
        {
          name: 'Humerus X-ray',
          domain: 'Procedure',
          items: [{ conceptId: 37016879, isExcluded: false, includeDescendants: true, includeMapped: true }],
        },
      ],
    },
  },
];
