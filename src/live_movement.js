export const MOVEMENT_THRESHOLD_METERS = 0.5;
export const STATIONARY_AFTER_MS = 15_000;

const MAX_SAMPLE_GAP_MS = 5_000;
const FALL_DETECTION_WINDOW_MS = 4_000;
const FALL_DROP_METERS = 1;
const FALL_HORIZONTAL_DRIFT_METERS = 1.5;
const FALL_ESCAPE_METERS = 1.5;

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
    if (
      !Number.isFinite(animal.x)
      || !Number.isFinite(animal.y)
      || !Number.isFinite(animal.z)
    ) {
      tracking.movementById.delete(animal.id);
      animal.fallen = false;
      continue;
    }

    let movement = tracking.movementById.get(animal.id);
    if (!movement || movement.species !== animal.species) {
      movement = {
        species: animal.species,
        x: animal.x,
        y: animal.y,
        z: animal.z,
        lastSampleAt: now,
        fallWindow: { x: animal.x, y: animal.y, z: animal.z, startedAt: now },
        fallDetected: false,
        fallX: null,
        fallY: null,
        fallZ: null,
        lastMovedAt: now,
      };
      tracking.movementById.set(animal.id, movement);
    } else {
      if (now - movement.lastSampleAt > MAX_SAMPLE_GAP_MS) {
        movement.fallWindow = { x: animal.x, y: animal.y, z: animal.z, startedAt: now };
        movement.fallDetected = false;
        movement.fallX = null;
        movement.fallY = null;
        movement.fallZ = null;
        movement.x = animal.x;
        movement.y = animal.y;
        movement.z = animal.z;
        movement.lastMovedAt = now;
      }

      const { fallWindow } = movement;
      const horizontalFallDrift = Math.hypot(animal.x - fallWindow.x, animal.z - fallWindow.z);
      const fallWindowExpired = now - fallWindow.startedAt > FALL_DETECTION_WINDOW_MS;
      const fallWindowReversed = animal.y > fallWindow.y;
      if (fallWindowExpired || fallWindowReversed || horizontalFallDrift > FALL_HORIZONTAL_DRIFT_METERS) {
        movement.fallWindow = { x: animal.x, y: animal.y, z: animal.z, startedAt: now };
      }

      const activeFallWindow = movement.fallWindow;
      const fellThisSample = now - activeFallWindow.startedAt <= FALL_DETECTION_WINDOW_MS
        && activeFallWindow.y - animal.y >= FALL_DROP_METERS
        && Math.hypot(animal.x - activeFallWindow.x, animal.z - activeFallWindow.z) <= FALL_HORIZONTAL_DRIFT_METERS;
      if (fellThisSample) {
        movement.fallDetected = true;
        movement.fallX = animal.x;
        movement.fallY = animal.y;
        movement.fallZ = animal.z;
      }

      const moved = Math.hypot(
        animal.x - movement.x,
        animal.y - movement.y,
        animal.z - movement.z,
      ) >= MOVEMENT_THRESHOLD_METERS;
      if (moved || fellThisSample) {
        movement.x = animal.x;
        movement.y = animal.y;
        movement.z = animal.z;
        movement.lastMovedAt = now;
      }

      if (
        movement.fallDetected
        && !fellThisSample
        && (
          Math.hypot(animal.x - movement.fallX, animal.z - movement.fallZ) >= FALL_ESCAPE_METERS
          || animal.y - movement.fallY >= FALL_DROP_METERS
        )
      ) {
        movement.fallDetected = false;
        movement.fallWindow = { x: animal.x, y: animal.y, z: animal.z, startedAt: now };
      } else if (
        !movement.fallDetected
        && Math.hypot(animal.x - activeFallWindow.x, animal.z - activeFallWindow.z) > FALL_HORIZONTAL_DRIFT_METERS
      ) {
        movement.fallWindow = { x: animal.x, y: animal.y, z: animal.z, startedAt: now };
      }

      movement.lastSampleAt = now;
    }

    animal.fallen = movement.fallDetected && now - movement.lastMovedAt >= STATIONARY_AFTER_MS;
  }

  for (const id of tracking.movementById.keys()) {
    if (!seenIds.has(id)) tracking.movementById.delete(id);
  }
}
