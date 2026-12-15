export const MOVEMENT_THRESHOLD_METERS = 0.5;
export const STATIONARY_AFTER_MS = 15_000;

const MAX_SAMPLE_GAP_MS = 5_000;

export function trackAnimalMovement(animals, tracking, now = performance.now()) {
  if (
    tracking.lastMovementSampleAt !== null
    && now - tracking.lastMovementSampleAt > MAX_SAMPLE_GAP_MS
  ) {
    tracking.movementById.clear();
  }
  tracking.lastMovementSampleAt = now;

  const seenIds = new Set();
  for (const animal of animals) {
    seenIds.add(animal.id);
    if (!Number.isFinite(animal.x) || !Number.isFinite(animal.z)) {
      tracking.movementById.delete(animal.id);
      animal.stationary = false;
      continue;
    }

    let movement = tracking.movementById.get(animal.id);
    if (!movement || movement.species !== animal.species) {
      movement = {
        species: animal.species,
        x: animal.x,
        z: animal.z,
        lastMovedAt: now,
        hasMoved: false,
      };
      tracking.movementById.set(animal.id, movement);
    } else if (Math.hypot(animal.x - movement.x, animal.z - movement.z) >= MOVEMENT_THRESHOLD_METERS) {
      movement.x = animal.x;
      movement.z = animal.z;
      movement.lastMovedAt = now;
      movement.hasMoved = true;
    }
    animal.stationary = movement.hasMoved && now - movement.lastMovedAt >= STATIONARY_AFTER_MS;
  }

  for (const id of tracking.movementById.keys()) {
    if (!seenIds.has(id)) tracking.movementById.delete(id);
  }
}
