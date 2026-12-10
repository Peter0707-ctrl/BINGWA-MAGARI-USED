// Bingwa Magari Used — Exact yard location: 6°48'02.5"S 39°15'06.8"E (80m length & width boundary)
export const BINGWA_YARD_LOCATION = {
  name: 'Bingwa Magari Used',
  address: 'Bingwa Magari Used, Magomeni, Dar es Salaam',
  dmsLabel: `6°48'02.5"S 39°15'06.8"E`,
  lat: -6.800694,
  lng: 39.251889,
  boundaryMeters: 80,
} as const;

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * Evaluates whether coordinates fall inside the yard's length & width boundary (default 80m x 80m
 * around Bingwa Magari Used) AND circular radius.
 */
export function evaluateYardBounds(
  userLat: number,
  userLng: number,
  yardLat: number,
  yardLng: number,
  limitMeters: number = BINGWA_YARD_LOCATION.boundaryMeters
): {
  inside: boolean;
  distanceMeters: number;
  northSouthMeters: number;
  eastWestMeters: number;
  limitMeters: number;
} {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(userLat - yardLat);
  const dLng = toRad(userLng - yardLng);
  const avgLat = toRad((userLat + yardLat) / 2);

  const northSouthMeters = Math.round(Math.abs(dLat * R) * 10) / 10;
  const eastWestMeters = Math.round(Math.abs(dLng * Math.cos(avgLat) * R) * 10) / 10;
  const distanceMeters = calculateDistanceMeters(userLat, userLng, yardLat, yardLng);
  const maxLimit = Math.max(15, Math.min(500, Number(limitMeters) || BINGWA_YARD_LOCATION.boundaryMeters));

  return {
    inside:
      northSouthMeters <= maxLimit &&
      eastWestMeters <= maxLimit &&
      distanceMeters <= maxLimit,
    distanceMeters,
    northSouthMeters,
    eastWestMeters,
    limitMeters: maxLimit,
  };
}

export function getFriendlyGeolocationMessage(code?: number): string {
  switch (code) {
    case 1:
      return 'Location permission was declined in your browser. Please allow location access to verify you are within the 80m Bingwa Magari Used yard boundary, or sign in via an Authorized Office PC.';
    case 2:
      return 'Your device could not lock onto a GPS signal indoors. Try stepping into the open yard or use the Authorized Office PC option.';
    case 3:
      return 'Location check timed out before finding a signal. Please try again or use an Authorized Office PC.';
    default:
      return 'Location check is unavailable on this browser right now. Please enable GPS or use an Authorized Office PC.';
  }
}

export function requestCurrentCoordinates(): Promise<{
  lat: number;
  lng: number;
  accuracyMeters: number;
}> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Location services are not supported on this device.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
          accuracyMeters: Math.round(position.coords.accuracy || 0),
        });
      },
      (err) => {
        reject(new Error(getFriendlyGeolocationMessage(err.code)));
      },
      {
        enableHighAccuracy: true,
        timeout: 9000,
        maximumAge: 0,
      }
    );
  });
}
