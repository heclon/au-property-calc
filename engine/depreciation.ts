// DepreciationEstimator. The percentages below are PLACEHOLDER estimates, not ATO rules: replace them with the owner's formula or a quantity surveyor report.
import type { CalcRequest } from '../contracts/contracts.ts';

// Share of the purchase price that is building (the rest is land and cannot be depreciated).
export const BUILDING_SHARE = { house: 0.4, apartment: 0.6, commercial: 0.5 } as const; // commercial is a provisional guess; house_on_land uses price - landValue; land has none
export const DIV43_RATE = 0.025; // capital works, construction started after 15 September 1987
export const DIV40_NEW_PROPERTY_RATE = 0.015; // plant and equipment, brand-new property only

export interface DepreciationResult {
  div40: number;
  div43: number;
  assumptions: { code: string; message: string; field?: string }[];
}

export function estimateDepreciation(request: CalcRequest): DepreciationResult {
  const { property, depreciation } = request;
  if (property.usage === 'owner_occupier')
    return { div40: 0, div43: 0, assumptions: [{ code: 'OWNER_OCCUPIER_NO_DEPRECIATION', message: 'Owner-occupied: no rental deductions apply.' }] };

  if (property.propertyType === 'land')
    return { div40: 0, div43: 0, assumptions: [{ code: 'LAND_NO_DEPRECIATION', message: 'Vacant land: nothing to depreciate.', field: 'property.propertyType' }] };

  if (!depreciation.useAutoEstimate)
    return { div40: depreciation.manualDiv40 ?? 0, div43: depreciation.manualDiv43 ?? 0, assumptions: [{ code: 'DEPRECIATION_MANUAL', message: 'Depreciation uses the values entered by the user.', field: 'depreciation' }] };

  const assumptions: DepreciationResult['assumptions'] = [];
  const buildingValue = property.propertyType === 'house_on_land' ? property.purchasePrice - (property.landValue ?? 0) : property.purchasePrice * BUILDING_SHARE[property.propertyType];
  const buildingBasis = property.propertyType === 'house_on_land' ? 'price minus land value' : `${BUILDING_SHARE[property.propertyType] * 100}% of the price`;
  assumptions.push({
    code: 'DEPRECIATION_ESTIMATE',
    message: `Quick estimate: building assumed to be ${buildingBasis} (${property.propertyType}); Div 43 at ${DIV43_RATE * 100}% of that; Div 40 at ${DIV40_NEW_PROPERTY_RATE * 100}% of the price for brand-new property. Replace with a quantity surveyor report.`,
    field: 'depreciation',
  });

  let div43 = 0;
  if (property.constructionYear >= 1988) div43 = buildingValue * DIV43_RATE;
  else if (property.constructionYear === 1987)
    assumptions.push({ code: 'DIV43_1987_CUTOFF', message: 'Built in 1987: the cut-off is 15 September 1987, so no capital works deduction is assumed (conservative).', field: 'property.constructionYear' });

  let div40 = 0;
  if (property.isBrandNew) div40 = property.purchasePrice * DIV40_NEW_PROPERTY_RATE;
  else assumptions.push({ code: 'DIV40_SECOND_HAND', message: 'Second-hand residential property bought after 9 May 2017: previously used plant and equipment is generally not deductible.', field: 'property.isBrandNew' });

  return { div40, div43, assumptions };
}
