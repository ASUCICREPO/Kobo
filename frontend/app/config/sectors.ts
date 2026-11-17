/**
 * Single source of truth for sector options. The upload page stores `value`,
 * the search page filters on `value`, and the backend matches it exactly, so
 * both pages must use this list. Values are lowercase kebab-case.
 */
export interface SectorOption {
  value: string;
  label: string;
}

export const SECTORS: SectorOption[] = [
  { value: 'wash',          label: 'WASH' },
  { value: 'nutrition',     label: 'Nutrition' },
  { value: 'shelter',       label: 'Shelter' },
  { value: 'health',        label: 'Health' },
  { value: 'education',     label: 'Education' },
  { value: 'food-security', label: 'Food Security' },
];
