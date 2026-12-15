export const DIAMOND_TROPHY_SCORES = Object.freeze({
  scimitar_horned_oryx: 153.49,
  plains_bison: 183.5,
  blackbuck: 132.26,
  prong_horn: 108,
  axis_deer: 217.29,
  fallow_deer: 249.99,
  barasingha: 226.05,
  pere_davids_deer: 425.21,
  rio_grande_turkey: 4.62,
  desert_bighorn_sheep: 196.93,
  nilgai: 94.89,
  rockymountain_elk: 481.41,
  whitetail_deer: 255.09,
  wild_hog: 144.25,
  sambar: 166.43,
  ankole_watusi: 467.8,
});

export function isDiamondPotential(animal) {
  const threshold = DIAMOND_TROPHY_SCORES[animal.species];
  return Number.isFinite(threshold) && Number.isFinite(animal.score) && animal.score >= threshold;
}
