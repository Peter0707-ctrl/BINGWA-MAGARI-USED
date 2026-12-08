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

export function getFriendlyGeolocationMessage(code?: number): string {
  switch (code) {
    case 1:
      return 'Location permission was declined in your browser. Please allow location access to verify you are within the 50m office boundary, or sign in via an Authorized Office PC.';
    case 2:
      return 'Your device could not lock onto a GPS signal indoors. Try moving closer to a window or use the Authorized Office PC option.';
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
